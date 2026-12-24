// Browser half of the engine: renderer, keyboard/mouse/touch, HUD, sound and the
// postMessage bridge to the app. The simulation lives in runtime.js.
import * as THREE from 'three';
import { graphicsDriver, rendererDevice, syncKitShadows, validQuality } from './graphics.js';
import { contactOcclusionPass, attachContactDepth } from './contact-occlusion.js';
import { spatialUpscalePass,directSpatialUpscaler } from './spatial-upscale.js';
import { withAddons } from './addons.js';
import { applyTweaks } from './tweaks.js';
import { createWorld, step } from './runtime.js';
import { LOOKING } from './controls.js';
import { createGenie } from './genie.js';
import { createSite } from './site.js';
import { createInspector } from './inspect.js';
import { createStage } from './layout.js';
import { assetUrl, isAsset } from './assets.js';
import { addedSince, createForming } from './forming.js';
import { captureHandoff, restoreHandoff, markHandoffBaseline } from './handoff.js';

import { createDataClient } from './public-data.js';

const MAX_DT = 0.05;
const HANDOFF_MESSAGES = new Set(['ready', 'error', 'prepared', 'handoff-state', 'handoff-restored', 'handoff-activated', 'handoff-failed']);
const MAX_HANDOFF_BACKLOG = 1024;
const handoffMessage = (e) => (String(e?.message ?? e).trim() || 'Handoff failed').slice(0, 500);
const validHandoffId = (value) => typeof value === 'string' && value.length >= 1 && value.length <= 64 && !/[^a-zA-Z0-9_-]/.test(value);

// A staged frame draws but never simulates or performs app side effects. Freeze the
// old world synchronously before copying it; no timer or inbound game event may
// advance that world across the capture boundary. The parent owns the room socket.
export function createFrameHandoff({ post, healthy, release, pendingWallet, capture, restore, discardEffects, activateRendering = () => {}, receive, report }) {
  let phase = 'live';
  let prepared = false, welcomed = false, paused = false, id = null;
  let queued = [];
  const fail = (value, error) => {
    if (validHandoffId(value)) post('handoff-failed', { id: value, message: handoffMessage(error) });
  };
  const deliver = (msg) => {
    try {
      receive(msg);
      if (msg.t === 'welcome') welcomed = true;
    } catch (e) { report(e); }
  };
  const drain = () => {
    const messages = queued;
    queued = [];
    for (const msg of messages) deliver(msg);
  };
  const abortStage = (error) => {
    phase = 'failed';
    queued = [];
    fail(id, error);
    if (!id) report(error);
  };
  const control = {
    get active() { return phase === 'live'; },
    get simulating() { return phase === 'live' && !paused; },
    get candidate() { return phase === 'staged' || phase === 'restoring' || phase === 'restored'; },
    get welcomed() { return welcomed; },
    allows(type) { return phase === 'live' || HANDOFF_MESSAGES.has(type); },
    begin(staged) {
      if (staged === true) phase = 'staged';
    },
    pause(value) {
      paused = !!value;
      if (paused) release();
    },
    receive(msg) {
      if (phase === 'failed') return;
      // A staged welcome is the only network event used to establish authority
      // before restore. Keep gameplay events for activation, not the dry run.
      if (phase === 'live' || (phase === 'staged' && msg.t === 'welcome')) return deliver(msg);
      if (queued.length >= MAX_HANDOFF_BACKLOG) {
        const error = new Error('Too many room messages during hot update');
        if (phase === 'frozen') {
          const failedId = id;
          phase = 'live';
          id = null;
          drain();
          deliver(msg);
          fail(failedId, error);
        } else abortStage(error);
        return;
      }
      queued.push(msg);
    },
    capture(value) {
      if (!validHandoffId(value)) return;
      if (phase !== 'live' || !prepared || !healthy()) return fail(value, 'The current game is not ready to hand off');
      if (pendingWallet()) return fail(value, 'Finish the wallet request before updating');
      phase = 'frozen';
      id = value;
      try {
        release();
        const state = capture();
        if (!healthy()) throw new Error('The game reported an error during handoff capture');
        post('handoff-state', { id, state });
      } catch (e) { fail(id, e); }
    },
    resume(value, valuePaused) {
      if (phase !== 'frozen' || value !== id) return false;
      // Even if a DOM/input cleanup goes wrong, never strand the old simulation.
      try { release(); } catch (e) { report(e); }
      paused = !!valuePaused;
      id = null;
      phase = 'live';
      drain();
      return true;
    },
    restore(value, state) {
      if (!validHandoffId(value)) return;
      if (phase !== 'staged' || !prepared || !welcomed || !healthy()) {
        return fail(value, 'The candidate is not ready, or has not received its room welcome');
      }
      phase = 'restoring';
      id = value;
      try {
        release();
        restore(state);
        discardEffects();
        if (!healthy()) throw new Error('The candidate reported an error during restore');
      } catch (e) { abortStage(e); }
    },
    drawn(ok) {
      // Do not use a count of RAF ticks as readiness: setup and a real successful
      // scene render (including optional post-processing and HUD) must have run.
      if (!healthy()) {
        if (phase === 'restoring' || phase === 'restored') abortStage(new Error('The candidate could not render without errors'));
        return;
      }
      if (!ok) return;
      if (!prepared && (phase === 'live' || phase === 'staged')) {
        prepared = true;
        post('prepared');
      } else if (phase === 'restoring') {
        phase = 'restored';
        post('handoff-restored', { id });
      }
    },
    activate(value, valuePaused) {
      if (phase !== 'restored' || value !== id) return false;
      if (!healthy()) {
        abortStage(new Error('The candidate is no longer healthy'));
        return false;
      }
      try {
        release();
        activateRendering();
        discardEffects();
        if (!healthy()) throw new Error('The candidate reported an error during activation');
        paused = !!valuePaused;
        phase = 'live';
        // The old iframe must not be discarded until the candidate has committed.
        // Publish the acknowledgment BEFORE any live network callbacks or tick.
        post('handoff-activated', { id });
      } catch (e) { abortStage(e); return false; }
      id = null;
      // These are real room events, not candidate setup effects. They must only
      // reach handlers once saves/awards etc. are live again.
      drain();
      return true;
    },
  };
  return control;
}

export async function boot({ appOrigin, gameUrl }) {
  const status = window.__genie;
  const test = new URLSearchParams(location.search).get('test') === '1';
  const framed = window.parent !== window && !test;

  let handoff, editorOnly = false;
  const editorMessage = new Set(['ready', 'prepared', 'error', 'scene', 'layout', 'undo']);
  const post = (type, extra) => {
    if (!framed) return;
    if (editorOnly ? !editorMessage.has(type) : handoff && !handoff.allows(type)) return;
    window.parent.postMessage({ genie: 1, type, ...extra }, appOrigin === 'null' ? '*' : appOrigin);
  };

  const seen = new Set();
  let reportCount = 0, lastReportedMessage = '';
  const report = (e) => {
    const message = String(e?.message ?? e).slice(0, 500);
    reportCount++;
    lastReportedMessage = message;
    const stack = String(e?.stack ?? '').slice(0, 2000);
    status.status = 'error';
    if (seen.has(message) || seen.size >= 20) return;
    seen.add(message);
    status.errors.push(message);
    showError(message);
    post('error', { message, stack });
  };
  status.report = report;
  for (const early of status.early.splice(0)) report(early);

  const inspector = createInspector(post);

  // ---- app messages ----
  let world = null, qualityDriver = null, playerQuality = 'auto';
  let started = false;
  let game, ui;
  let player = null;
  let onInit;
  const inited = new Promise((resolve) => { onInit = resolve; });
  const backlog = [];
  let genie = null;
  let site = null; // what there is to do while she works
  let applied = {}; // live settings in force
  let stage = null;
  let editor = null;
  let editing = false; // the studio wants the visual editor open
  const openEditor = async () => {
    try {
      editor ??= (await import('./editor.js')).createEditor({ world, stage, post, isolated: editorOnly });
      if (editing && (editorOnly || handoff.active)) editor.open();
      else editor.close();
    } catch (e) { report(e); }
  };
  let forming = null; // builds what an update added
  let lookBefore;
  let words = null, about = ''; // what the app last asked him to say, and the wish it is about
  const onSite = (act) => { try { if (site) act(site); } catch (e) { console.warn('site', e); site = null; document.getElementById('site').hidden = document.getElementById('help').hidden = true; } }; // only a pastime: never the game's error
  let foot = 0; // height the page keeps for itself at the bottom, px
  const asks = new Map(); // wallet questions the player has not answered yet
  let askId = 0;
  const publicData = createDataClient({ send: message => post('public-data', message), available: () => framed && !editorOnly && handoff.active });
  const releaseInput = () => {
    try { if (document.pointerLockElement) document.exitPointerLock?.(); } catch { /* pointer lock may be denied */ }
    try { ui?.releaseInput(); } finally { world?.input.releaseAll(); }
  };
  const endForming = () => { try { forming?.finish(); } catch (e) { console.warn('forming', e); } forming = null; };
  const discardEffects = (options) => {
    world.resetHandoffReplication(options);
    world.sounds.length = 0;
  };
  handoff = createFrameHandoff({
    post,
    healthy: () => started && status.status !== 'error' && status.errors.length === 0,
    release: releaseInput,
    pendingWallet: () => asks.size !== 0,
    capture: () => captureHandoff(world, game),
    restore: (state) => { lookBefore = state?.look; return restoreHandoff(world, game, state); },
    discardEffects,
    activateRendering: () => {
      // Restore normal rendering quality while rollback is still possible. A
      // resize/post-process/context error must reject the candidate, not the old.
      stagedDisplay = false;
      resize();
      // Only decoration: whatever goes wrong here, the update itself goes on.
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        try {
          forming = createForming({ THREE, world, renderer });
          status.formed = forming.begin(addedSince(world, lookBefore));
        } catch (e) { console.warn('forming', e); endForming(); }
      }
      if (!draw()) throw new Error('The candidate could not render at activation');
    },
    receive: (msg) => world.receive(msg),
    report,
  });
  const askWallet = framed && ((ask) => {
    // A game can ask during setup or a restore hook and await the reply.
    // Answer immediately without presenting a prompt or scheduling a spend.
    if (!handoff.active) return Promise.resolve({ ok: false, error: 'Wallet unavailable during hot update' });
    return new Promise((resolve) => {
      if (ask.do !== 'spend' && ask.do !== 'refresh') releaseInput();
      asks.set(++askId, resolve);
      post('wallet', { id: askId, ask });
    });
  });

  window.addEventListener('message', (ev) => {
    if (!framed || ev.source !== window.parent) return;
    if (appOrigin.startsWith('http') && ev.origin !== appOrigin) return;
    const m = ev.data;
    if (!m || m.genie !== 1) return;
    if (m.type === 'init' && m.player) {
      const p = { id: String(m.player.id), name: String(m.player.name ?? 'Player').slice(0, 24), avatar: m.player.avatar, save: m.save, at: m.at };
      if (!player) {
        if (validQuality(m.graphicsQuality)) playerQuality = m.graphicsQuality;
        editorOnly = m.editorOnly === true;
        if (editorOnly) editing = true;
        handoff.begin(editorOnly || m.staged === true);
        onInit((player = p));
      } else if (started && handoff.active) hello(); // the app reconnected its socket
    } else if (m.type === 'graphics-quality' && validQuality(m.quality)) {
      playerQuality = m.quality;
      qualityDriver?.setPlayer(playerQuality);
    } else if (m.type === 'net' && m.msg) {
      if (editorOnly) return;
      if (started) handoff.receive(m.msg);
      // Before setup, the live frame still needs the initial welcome.
      else if (backlog.length < MAX_HANDOFF_BACKLOG) backlog.push(m.msg);
      else report(new Error('Too many room messages before setup'));
    } else if (m.type === 'genie') {
      // The page may lay its typing line over the bottom of the game: the HUD, buttons and bubble stay above it.
      foot = Math.max(0, Math.min(160, Number(m.foot) || 0));
      document.documentElement.style.setProperty('--foot', foot + 'px');
      words = [String(m.text ?? '').slice(0, 240), ['work', 'happy', 'sad'].includes(m.mood) ? m.mood : 'idle'];
      about = String(m.about ?? '').slice(0, 300);
      genie?.say(...words);
      onSite((s) => s.mood(words[1], about));
    } else if (m.type === 'tweaks') {
      // live: nothing restarts, so positions, scores and the room stay as they are
      if (started && handoff.active) {
        try {
          const errorsBefore = reportCount;
          applied = applyTweaks(world, m.tweaks, applied);
          if (validHandoffId(m.id)) {
            if (reportCount > errorsBefore) {
              post('handoff-failed', { id: m.id, message: handoffMessage(lastReportedMessage) });
            } else post('tweaks-applied', { id: m.id });
          }
        } catch (e) {
          report(e);
          if (validHandoffId(m.id)) post('handoff-failed', { id: m.id, message: handoffMessage(e) });
        }
      }
    } else if (m.type === 'edit') {
      if (m.do === 'open' || m.do === 'close') {
        editing = m.do === 'open';
        if (started && (editorOnly || handoff.active) && (editing || editor)) void openEditor();
      } else {
        if (editorOnly || handoff.active) try { editor?.run(m); } catch (e) { report(e); }
      }
    } else if (m.type === 'public-data') {
      if (handoff.active && !editorOnly) publicData.receive(m.id, m.answer);
    } else if (m.type === 'wallet') {
      asks.get(m.id)?.(m.answer);
      asks.delete(m.id);
    } else if (m.type === 'inspect') {
      inspector.set(m.on === true);
    } else if (m.type === 'release-input') {
      releaseInput();
    } else if (m.type === 'pause') {
      handoff.pause(m.paused);
    } else if (m.type === 'handoff-capture') {
      if (editorOnly) return;
      handoff.capture(m.id);
    } else if (m.type === 'handoff-resume') {
      if (editorOnly) return;
      if (handoff.resume(m.id, m.paused) && (editing || editor)) void openEditor();
    } else if (m.type === 'handoff-restore') {
      if (editorOnly) return;
      handoff.restore(m.id, m.state);
    } else if (m.type === 'handoff-activate') {
      if (editorOnly) return;
      if (handoff.activate(m.id, m.paused) && editing) void openEditor();
    }
  });
  const hello = () => post('net', { msg: { t: 'hello', name: player.name, avatar: player.avatar } });

  if (framed) {
    post('ready');
    // The parent owns retries. Starting without its reply would lose both the save and the room.
    await inited;
  }
  const online = framed && !!player && !editorOnly;

  // ---- renderer ----
  const canvas = document.getElementById('view');
  let renderer = null;
  let composer = null;
  let bloomPass = null, aaPass = null, aoPass = null, upscalePass = null, allowBloom = false, allowOcclusion = false, allowUpscale=false, stagedDisplay = handoff.candidate;
  let composerKey = '';
  let graphicsChanged = true;
  let shadowSize = -1, bufferW = 0, bufferH = 0, currentRatio = 0, displayRatio=0, exposure = null, disposed = false;
  const dropComposer = () => {
    if (!composer) return;
    for (const pass of composer.passes) pass.dispose?.();
    composer.dispose(); composer=bloomPass=aaPass=aoPass=upscalePass=null;composerKey='';
    qualityDriver?.occlusionRendered(false);qualityDriver?.upscaleRendered(false);
    if(displayRatio!==currentRatio){renderer.setDrawingBufferSize(bufferW,bufferH,currentRatio);displayRatio=currentRatio;}
  };
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
  } catch (e) {
    report(e);
    return;
  }

  world = createWorld({
    THREE,
    renderer,
    player: player ?? { id: 'test', name: test ? 'Tester' : 'Player' },
    transport: online ? (msg) => post('net', { msg }) : undefined,
    ...(editorOnly ? { isHost: false } : {}),
    now: () => performance.now() / 1000,
    onError: report,
    onSave: (data) => post('save', { data }),
    onAward: (id, title) => post('award', { id, title }),
    onWallet: askWallet || undefined,
    onPublicData: framed ? publicData.request : undefined,
    makeLabel: nameTag,
  });
  if (test) status.world = world;
  const curatedStatus = world.curated?.status; // immutable engine-owned reader, not a game-supplied report
  const curatedCounts = () => {
    if (!curatedStatus) return undefined;
    const counts = curatedStatus();
    return { ready: counts.ready, loading: counts.loading, failed: counts.failed, headless: counts.headless };
  };
  // friends arrive side by side, not inside each other
  if (online) {
    const a = Math.random() * Math.PI * 2;
    world.me.pos.set(Math.cos(a) * 2.5, 0, Math.sin(a) * 2.5);
  }

  qualityDriver = graphicsDriver(world.graphics);
  qualityDriver.textureCapabilities(renderer);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const motionChanged = () => { qualityDriver.reduced(motion.matches); status.graphics = world.graphics.get(); };
  motionChanged(); motion.addEventListener('change', motionChanged);
  qualityDriver.setPlayer(playerQuality);
  const sizeBuffer = (w,h,ratio,display=ratio) => {
    if(w===bufferW&&h===bufferH&&ratio===currentRatio&&display===displayRatio)return;
    const inputChanged=ratio!==currentRatio,wChanged=w!==bufferW||h!==bufferH;
    bufferW=w;bufferH=h;currentRatio=ratio;displayRatio=display;
    renderer.setDrawingBufferSize(w,h,display);
    if(inputChanged)composer?.setPixelRatio(ratio);
    if(inputChanged||wChanged)composer?.setSize(w,h);
  };
  // Size the canvas before binding to avoid briefly allocating a full native-DPR buffer at 4K+.
  qualityDriver.viewport(window.innerWidth || 1, window.innerHeight || 1, window.devicePixelRatio, stagedDisplay);
  qualityDriver.bind(rendererDevice(renderer, navigator, matchMedia('(pointer: coarse)').matches), (settings, size) => {
    status.graphics = world.graphics.get(); graphicsChanged = true;
    allowBloom=settings.bloom;allowOcclusion=settings.ambientOcclusion&&settings.occlusionStrength>0;allowUpscale=settings.spatialUpscale;
    if(!allowBloom&&!allowOcclusion&&!allowUpscale)dropComposer();
    if(aaPass)aaPass.enabled=settings.tier==='high'||!!aoPass||!!upscalePass;
    aoPass?.configure(settings);upscalePass?.configure(settings);
    world.updateTextureStreams?.(settings.tier);
    if (settings.exposure !== exposure) renderer.toneMappingExposure = exposure = settings.exposure;
    if (size !== shadowSize) {
      shadowSize = size; renderer.shadowMap.enabled = settings.shadows;
      syncKitShadows(world.scene, size);
    }
    sizeBuffer(window.innerWidth||1,window.innerHeight||1,settings.pixelRatio,upscalePass&&allowUpscale?settings.displayPixelRatio:settings.pixelRatio);
  }, renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
  const resize = () => {
    const w = window.innerWidth || 1, h = window.innerHeight || 1;
    qualityDriver.viewport(w, h, window.devicePixelRatio, stagedDisplay);
    world.camera.aspect = w / h;
    // on tall phone screens keep a usable horizontal view
    world.camera.fov = w < h ? 85 : 70;
    world.camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  window.addEventListener('pagehide', event => {
    if (event.persisted) return; // bfcache restores the same context and listeners
    disposed = true;
    motion.removeEventListener('change', motionChanged);
    window.removeEventListener('resize', resize);
    try { qualityDriver.unbind(); } finally {
    try { world.disposeVisualExtensions?.(); } finally { try { world.disposeTextureStreams?.(); } finally {
    try { world.fx?.dispose?.(); } finally {
      try { world.largeWorld?.dispose?.(); } finally {
        try { world.facility?.dispose?.(); } finally {
          try { world.interiorLighting?.dispose?.(); } finally {
            try { world.curated?.dispose?.(); } finally {
              try { world.surfaces?.dispose?.(); } finally { try { dropComposer(); } finally { renderer.dispose(); } }
            }
          }
        }
      }
    }
    } } }
  });
  resize();

  ui = createUi(world, () => handoff.active);
  // Tab can remain a gameplay input; Shift+Tab always returns keyboard focus
  // to the owning app, including in games with no wish line.
  window.addEventListener('keydown', e => {
    if (!handoff.active || e.code !== 'Tab' || !e.shiftKey) return;
    e.preventDefault(); e.stopImmediatePropagation(); releaseInput(); post('summon');
  }, true);
  // Enter calls the genie: the app moves typing to its wish line, outside the game.
  window.addEventListener('keydown', (e) => {
    if (!handoff.active || e.code !== 'Enter' || e.repeat) return;
    document.exitPointerLock?.();
    post('summon');
  });

  if (framed) setInterval(() => inspector.tick(world, renderer, status), 500);

  // ---- game ----
  try {
    const mod = await import(gameUrl);
    game = mod.default;
    if (!game || typeof game !== 'object') throw new Error('game.js must `export default { title, setup(world), update(world, dt) }`');
    game = withAddons(game, mod, report);
    if (game.physics) {
      const [{ default: RAPIER }, { createPhysics }] = await Promise.all([import('/vendor/rapier/rapier.mjs'), import('./physics.js')]);
      await RAPIER.init();
      world.physics = createPhysics(world, RAPIER, report);
    }
    await game.setup?.(world);
    applied = applyTweaks(world, mod.tweaks);
    stage = createStage(world);
    stage.load(mod.layout);
    if (!editorOnly) stage.finish();
    world.onFrame(stage.step);
    if (world.spawnPoint) stage.toSpawn(online ? 1.5 : 0);
    // after an edit reloads the game, carry on from where you stood
    const at = player?.at;
    if (at && [at.x, at.y, at.z, at.yaw].every(Number.isFinite)) {
      world.me.pos.set(at.x, at.y, at.z);
      world.me.yaw = at.yaw;
    }
    markHandoffBaseline(world);
    if (handoff.candidate) {
      // Setup's dry run must not overwrite the keeper-backed init save. A
      // valid, fresh captured save will be restored silently before activation.
      discardEffects({ restoreSave: true });
      world.projectHandoffVisuals();
    }
    if (framed) setInterval(() => {
      if (!handoff.active) return;
      const { pos, yaw } = world.me;
      post('where', { at: { x: pos.x, y: pos.y, z: pos.z, yaw } });
    }, 1000);
  } catch (e) {
    report(e);
    return;
  }
  ensureLights(world.scene);
  // Authored lights can be added by setup after the graphics driver was bound.
  syncKitShadows(world.scene, shadowSize);
  document.title = String(game.title ?? 'Genie game').slice(0, 80);

  genie = createGenie(world, document.getElementById('genie'), () => foot);
  if (words) genie.say(...words);
  if (framed && !editorOnly) {
    try { site = createSite(world, document.getElementById('site'), { calm: matchMedia('(prefers-reduced-motion: reduce)').matches, help: document.getElementById('help') }); } catch (e) { console.warn('site', e); }
    if (words) onSite((s) => s.mood(words[1], about));
    Object.defineProperty(status, 'site', { get: () => site?.stats });
  }
  started = true;
  if (editing && (editorOnly || handoff.active)) void openEditor();
  if (online) {
    if (handoff.active) hello();
    for (const msg of backlog.splice(0)) handoff.receive(msg);
  }
  if (online && handoff.active) {
    let tries = 0;
    const retry = setInterval(() => {
      if (handoff.welcomed) return clearInterval(retry);
      if (!handoff.active) return;
      if (++tries > 3) {
        clearInterval(retry);
        if (world.hostId === null) { // no room server: play alone
          world.isHost = true;
          world.hostId = world.me.id;
          world.hud.toast('Playing solo (no connection)');
        }
        return;
      }
      hello();
    }, 2000);
  }

  // ---- loop ----
  let last = performance.now();
  const advance = (dt) => {
    // needs the frame's allow="gamepad"; where it is missing there is simply no gamepad
    try { world.input.gamepad(Array.from(navigator.getGamepads()).find((p) => p?.connected) ?? null); } catch { /* blocked */ }
    try { step(world, game, dt); } catch (e) { report(e); }
  };
  // The optional compositor preserves the direct renderer for legacy games.
  // AO reads the same scene's depth (no scene overrides or world mutation).
  let composing = false;
  const failures = new Set();
  const effectKey = () => {
    if (disposed) return '';
    const key=(allowOcclusion?'a':'')+(allowBloom&&world.postEffects?.bloom>0?'b':'')+(allowUpscale?'u':'');
    // Prefer retaining authored glow and contact shadows if an optional
    // combined pipeline failed; never retry a failed variant every frame.
    for(const candidate of [key,key.replace('u',''),key.includes('b')?'b':''])if(candidate&&!failures.has(candidate))return candidate;
    return '';
  };
  const compose = async (key) => {
    const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { FXAAPass }, { ShaderPass }] = await Promise.all(
      ['EffectComposer', 'RenderPass', 'UnrealBloomPass', 'OutputPass', 'FXAAPass', 'ShaderPass'].map(n => import(`three/addons/postprocessing/${n}.js`)));
    if(key!==effectKey()||disposed)return;
    if(key==='u'){
      // Spatial-only path keeps direct renderer colors, rather than applying
      // output tone mapping a second time to authored unlit/background hues.
      composer=directSpatialUpscaler(THREE,ShaderPass,renderer,world.scene,world.camera,
        ()=>({width:bufferW,height:bufferH,input:currentRatio,display:displayRatio}));
      composerKey=key;upscalePass=composer.pass;upscalePass.configure(world.graphics.get());
      sizeBuffer(bufferW,bufferH,currentRatio,world.graphics.get().displayPixelRatio);
      graphicsChanged=true;return;
    }
    const next=composer=new EffectComposer(renderer);
    composerKey = key;
    next.setPixelRatio(currentRatio);next.setSize(bufferW,bufferH);
    next.addPass(new RenderPass(world.scene,world.camera));
    if (key.includes('a')) {
      attachContactDepth(THREE,next);
      aoPass = contactOcclusionPass(THREE,ShaderPass,world.camera);
      aoPass.configure(world.graphics.get());
      next.addPass(aoPass);
    }
    if (key.includes('b')) {
      const fx = world.postEffects;
      bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), fx.bloom, 0.4, fx.threshold);
      next.addPass(bloomPass);
    }
    next.addPass(new OutputPass());
    aaPass = new FXAAPass();
    aaPass.enabled=world.graphics.tier==='high'||!!aoPass||key.includes('u');
    next.addPass(aaPass);
    if(key.includes('u')){
      upscalePass=spatialUpscalePass(THREE,ShaderPass);upscalePass.configure(world.graphics.get());
      next.addPass(upscalePass);
      sizeBuffer(bufferW,bufferH,currentRatio,world.graphics.get().displayPixelRatio);
    }
    graphicsChanged=true;
  };
  const failComposer = (key,e) => {
    failures.add(key); dropComposer(); graphicsChanged = true;
    console.warn('Optional visual effects unavailable; using direct rendering.', e);
  };
  const draw = () => {
    try {
      const key = effectKey();
      if (composer && composerKey !== key) dropComposer();
      if (key && !composer && !composing && !failures.has(key)) {
        composing = true;
        compose(key).catch(e => failComposer(key,e)).finally(() => { composing = false; });
      }
      if (renderer.getContext().isContextLost()) throw new Error('WebGL context lost');
      // count every pass of the game, and not the genie drawn after it
      renderer.info.autoReset = false;
      renderer.info.reset();
      if (editor?.on) {
        editor.render(renderer);
        if (renderer.getContext().isContextLost()) throw new Error('WebGL context lost');
        return !composing;
      }
      world.kit.updateGraphics?.(world.camera);
      qualityDriver.updateLOD(world.camera);
      if (composer && composerKey === key) {
        try {
          if (bloomPass) {
            bloomPass.strength = world.postEffects.bloom;
            bloomPass.threshold = world.postEffects.threshold;
          }
          composer.render();
          qualityDriver.occlusionRendered(!!aoPass);qualityDriver.upscaleRendered(!!upscalePass);
        } catch(e) {
          failComposer(key,e);
          renderer.setRenderTarget(null); renderer.render(world.scene,world.camera);
        }
      } else {
        qualityDriver.occlusionRendered(false);qualityDriver.upscaleRendered(false);
        renderer.render(world.scene, world.camera);
      }
      status.calls = renderer.info.render.calls;
      status.triangles = renderer.info.render.triangles;
      onSite((s) => s.render(renderer));
      qualityDriver.observe({ calls: status.calls, triangles: status.triangles, textures: renderer.info.memory.textures,
        geometries: renderer.info.memory.geometries });
      if (graphicsChanged || status.frames % 30 === 0) { status.graphics = world.graphics.get(); graphicsChanged = false; }
      // Only review sessions need per-draw asset readiness evidence.
      if (test && curatedStatus) status.curated = curatedCounts();
      if (world.controller.genie !== false) genie.render(renderer);
      if (renderer.getContext().isContextLost()) throw new Error('WebGL context lost');
      return !composing;
    } catch (e) { report(e); return false; }
  };
  const frame = (t) => {
    if (disposed) return;
    requestAnimationFrame(frame);
    if (!document.hidden && handoff.simulating && !editor?.on) qualityDriver.sample(t - last);
    const dt = Math.min(MAX_DT, Math.max(0, (t - last) / 1000));
    last = Math.max(last, t);
    const began = performance.now();
    if (handoff.simulating && !editor?.on) {
      advance(dt);
      try { genie.update(dt); } catch (e) { report(e); }
      onSite((s) => s.update(dt));
    }
    if (forming && handoff.active) {
      if (!forming.busy || editor?.on) endForming();
      else try { forming.update(dt); } catch (e) { console.warn('forming', e); endForming(); }
    }
    let drawn = draw();
    try {
      ui.render(handoff.active);
      inspector.frame(performance.now() - began);
    } catch (e) { drawn = false; report(e); }
    status.frames++;
    if (drawn && !status.ready && status.status !== 'error') {
      status.ready = true;
      if (status.status === 'loading') status.status = 'running';
    }
    handoff.drawn(drawn);
  };
  requestAnimationFrame(frame);

  // Browsers stop animation frames in hidden tabs; a hidden host must keep the room running.
  setInterval(() => {
    if (!document.hidden || !handoff.simulating || editor?.on) return;
    const now = performance.now();
    let behind = Math.min(1, (now - last) / 1000);
    last = now;
    for (; behind > 0.001; behind -= MAX_DT) advance(Math.min(MAX_DT, behind));
  }, 250);
}

function nameTag(full) {
  const name = full.length > 16 ? full.slice(0, 15) + '\u2026' : full;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const g = canvas.getContext('2d');
  g.font = 'bold 34px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 6;
  g.strokeStyle = '#14102bcc';
  g.strokeText(name, 128, 32, 248);
  g.fillStyle = '#fff';
  g.fillText(name, 128, 32, 248);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, fog: false, toneMapped: false, sizeAttenuation: false }));
  sprite.scale.set(0.2, 0.05, 1);
  // 30 pixels tall on any screen (the text is about half of that)
  sprite.onBeforeRender = (renderer, scene, camera) => {
    const s = (60 * Math.tan((camera.fov * Math.PI) / 360)) / (window.innerHeight || 720);
    sprite.scale.set(s * 4, s, 1);
  };
  return sprite;
}

function ensureLights(scene) {
  let lit = false;
  scene.traverse((o) => { if (o.isLight) lit = true; });
  if (lit) return;
  const sun = new THREE.DirectionalLight(0xfff1dd, 2);
  sun.position.set(10, 20, 8);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x403a30, 1.4), sun);
}

function showError(message) {
  const box = document.getElementById('errors');
  if (!box) return;
  box.hidden = false;
  const line = document.createElement('div');
  line.textContent = message;
  box.append(line);
  while (box.children.length > 3) box.firstChild.remove();
}

// ---------------- sound ----------------
function createAudio() {
  let ctx = null;
  let buses = null; // master <- sfx, music
  let out = null; // where the next sound plays
  let tune = null;
  let beat = 0;
  let nextAt = 0;
  let noise = null;
  const unlock = () => {
    try {
      ctx ??= new AudioContext();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      if (!buses) {
        const master = ctx.createGain(), sfx = ctx.createGain(), music = ctx.createGain();
        master.connect(ctx.destination);
        sfx.connect(master);
        music.connect(master);
        buses = { master, sfx, music };
        out = sfx;
      }
    } catch { /* no audio device */ }
  };
  const tone = (type, from, to, dur, gain, at = 0) => {
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur);
  };
  const hiss = (dur, cutoff, gain) => {
    if (!noise) {
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise;
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    s.connect(f).connect(g).connect(out);
    s.start();
    s.stop(ctx.currentTime + dur);
  };
  const files = new Map(); // library sounds, decoded once
  const sample = (id) => {
    if (!files.has(id)) {
      const entry = { buffer: null, ready: null };
      files.set(id, entry);
      entry.ready = fetch(assetUrl(id), { signal: AbortSignal.timeout(15_000) })
        .then((r) => { if (!r.ok) throw new Error(`no such sound (${r.status})`); return r.arrayBuffer(); }).then((b) => ctx.decodeAudioData(b))
        .then((b) => (entry.buffer = b), (e) => { console.warn(`Could not load ${id}: ${e.message}`); return null; });
    }
    return files.get(id);
  };
  const playFile = (id, to) => {
    const entry = sample(id);
    if (entry.buffer) return begin(entry.buffer, to);
    // Use monotonic wall time: AudioContext.currentTime can stop indefinitely
    // while the tab is suspended. Do not create a polling timer for each sound.
    const asked = performance.now();
    void entry.ready.then((buffer) => {
      if (buffer && ctx.state === 'running' && performance.now() - asked <= 1000) begin(buffer, to);
    });
  };
  const begin = (buffer, to, loop = false) => {
    const s = ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = loop;
    s.connect(to);
    s.start();
    return s;
  };
  let song = null; // a library file playing as music
  const sounds = {
    hit: () => { tone('square', 240, 80, 0.12, 0.08); hiss(0.08, 2400, 0.08); },
    jump: () => tone('sine', 220, 520, 0.14, 0.07),
    coin: () => { tone('square', 988, 988, 0.07, 0.05); tone('square', 1319, 1319, 0.18, 0.05, 0.07); },
    boom: () => { hiss(0.6, 500, 0.35); tone('sine', 110, 35, 0.5, 0.25); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.3, 0.12, i * 0.13)),
    lose: () => [392, 330, 262, 196].forEach((f, i) => tone('triangle', f, f * 0.96, 0.35, 0.12, i * 0.18)),
  };
  return {
    unlock,
    /** A sound name, or { name, pan, gain } for one that comes from somewhere. */
    play(sound) {
      if (ctx?.state !== 'running' || !buses) return;
      if (typeof sound === 'string') return void (isAsset(sound) ? playFile(sound, buses.sfx) : sounds[sound]?.());
      const g = ctx.createGain(), p = ctx.createStereoPanner();
      g.gain.value = sound.gain;
      p.pan.value = sound.pan;
      p.connect(g).connect(buses.sfx);
      out = p;
      if (isAsset(sound.name)) { playFile(sound.name, p); return void (out = buses.sfx); }
      try { sounds[sound.name]?.(); } finally { out = buses.sfx; }
    },
    /** Once a frame: volumes, and the next fifth of a second of music. */
    update(world) {
      if (ctx?.state !== 'running' || !buses) return;
      for (const kind of ['master', 'sfx', 'music']) buses[kind].gain.value = world.volume[kind];
      if (tune !== world.music) {
        tune = world.music;
        beat = 0;
        nextAt = ctx.currentTime;
        song?.stop();
        song = null;
      }
      if (!tune) return;
      if (tune.asset) {
        const buffer = song ? null : sample(tune.asset).buffer;
        if (buffer) song = begin(buffer, buses.music, true);
        return;
      }
      const step = 30 / tune.bpm; // eighth notes
      if (nextAt < ctx.currentTime) nextAt = ctx.currentTime;
      while (nextAt < ctx.currentTime + 0.2) {
        out = buses.music;
        for (const [line, type, gain] of [[tune.lead, 'triangle', 0.09], [tune.bass, 'sine', 0.14]]) {
          const note = line.length ? line[beat % line.length] : null;
          if (!Number.isFinite(note)) continue;
          const hz = 440 * 2 ** ((note - 69) / 12);
          tone(type, hz, hz, step * 1.8, gain, nextAt - ctx.currentTime);
        }
        out = buses.sfx;
        beat++;
        nextAt += step;
      }
    },
  };
}

// ---------------- input + HUD ----------------
function createUi(world, inputEnabled = () => true) {
  const input = world.input;
  const canvas = document.getElementById('view');
  const layer = document.getElementById('hud');
  const touchLayer = document.getElementById('touch');
  const stick = document.getElementById('stick');
  const knob = stick.firstElementChild;
  const buttons = document.getElementById('buttons');
  const crosshair = document.getElementById('crosshair');
  const toastBox = document.getElementById('toasts');
  const audio = createAudio();
  let touch = matchMedia('(pointer: coarse)').matches;

  const gameKeys = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab']);
  window.addEventListener('keydown', (e) => {
    if (!inputEnabled()) return;
    if (gameKeys.has(e.code)) e.preventDefault();
    audio.unlock();
    if (e.repeat) return;
    input.keyDown(e.code);
  });
  window.addEventListener('keyup', (e) => input.keyUp(e.code));
  window.addEventListener('contextmenu', (e) => e.preventDefault());

  const ndc = (e) => {
    input.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    input.mouse.y = 1 - (e.clientY / window.innerHeight) * 2;
  };
  const looks = () => LOOKING.has(world.controller.mode);
  const fingers = new Map(); // pointerId -> {kind, x, y, sx, sy, moved, at}
  const heldButtons = new Map(); // button -> release function (only while a pointer owns it)
  const releaseInput = () => {
    for (const end of heldButtons.values()) end();
    fingers.clear();
    knob.style.transform = '';
    stick.classList.remove('on');
    input.releaseAll();
  };
  window.addEventListener('blur', releaseInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseInput(); });

  canvas.addEventListener('pointerdown', (e) => {
    if (!inputEnabled()) return;
    window.focus();
    audio.unlock();
    ndc(e);
    if (e.pointerType === 'touch') {
      showTouch();
      const kind = e.clientX < window.innerWidth * 0.45 && world.controller.mode !== 'none' ? 'stick' : 'look';
      fingers.set(e.pointerId, { kind, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: 0, at: performance.now() });
      if (kind === 'stick') {
        stick.style.left = e.clientX + 'px';
        stick.style.top = e.clientY + 'px';
        stick.classList.add('on');
      }
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    if (looks() && !document.pointerLockElement) {
      canvas.requestPointerLock?.()?.catch?.(() => {});
      fingers.set(e.pointerId, { kind: 'drag', x: e.clientX, y: e.clientY });
    }
    input.mouseDown();
  });

  window.addEventListener('pointermove', (e) => {
    if (!inputEnabled()) return;
    const f = fingers.get(e.pointerId);
    if (e.pointerType === 'touch') {
      if (!f) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y;
      f.x = e.clientX;
      f.y = e.clientY;
      f.moved += Math.abs(dx) + Math.abs(dy);
      if (f.kind === 'stick') {
        let x = (e.clientX - f.sx) / 50, z = (e.clientY - f.sy) / 50;
        const len = Math.hypot(x, z);
        if (len > 1) { x /= len; z /= len; }
        input.stick.x = x;
        input.stick.z = z;
        knob.style.transform = `translate(${x * 40}px, ${z * 40}px)`;
      } else {
        ndc(e);
        input.mouse.dx += dx * 2.2;
        input.mouse.dy += dy * 2.2;
      }
      return;
    }
    ndc(e);
    if (document.pointerLockElement) {
      input.mouse.x = input.mouse.y = 0;
      input.mouse.dx += e.movementX;
      input.mouse.dy += e.movementY;
    } else if (f) {
      input.mouse.dx += e.clientX - f.x;
      input.mouse.dy += e.clientY - f.y;
      f.x = e.clientX;
      f.y = e.clientY;
    }
  });

  const lift = (e) => {
    const f = fingers.get(e.pointerId);
    fingers.delete(e.pointerId);
    if (e.pointerType !== 'touch') {
      if (e.button === 0 || e.type === 'pointercancel') input.mouseUp();
      return;
    }
    if (!f) return;
    if (f.kind === 'stick') {
      input.stick.x = input.stick.z = 0;
      knob.style.transform = '';
      stick.classList.remove('on');
    } else if (e.type === 'pointerup' && f.moved < 12 && performance.now() - f.at < 300) {
      // a tap is a click (boards, menus, top-down games)
      ndc(e);
      const source = Symbol('tap');
      input.mouseDown(source);
      setTimeout(() => input.mouseUp(source), 60);
    }
  };
  window.addEventListener('pointerup', lift);
  window.addEventListener('pointercancel', lift);

  const holdButton = (label, press, release, cls) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ' + (cls ?? '');
    b.textContent = label;
    let owner = null;
    const source = Symbol('button');
    const end = (e) => {
      if (owner === null || (e && e.pointerId !== owner)) return;
      owner = null;
      release(source);
      heldButtons.delete(b);
      b.classList.remove('on');
    };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (owner !== null || !inputEnabled()) return;
      owner = e.pointerId;
      audio.unlock();
      b.setPointerCapture(e.pointerId);
      b.classList.add('on');
      heldButtons.set(b, end);
      press(source);
    });
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', end);
    b.addEventListener('lostpointercapture', end);
    buttons.append(b);
    return b;
  };
  // "something in reach": a button with the label, tappable, E on a keyboard
  const promptButton = document.getElementById('prompt');
  const promptKey = promptButton.firstElementChild;
  const promptLabel = promptButton.lastElementChild;
  let promptSig = '';
  // On touch the big action button does the prompt, unless the game has named an action of its own for it.
  const actsOnPrompt = () => touch && !!world.prompt && !world.controller.actionLabel;
  const use = () => {
    input.keyDown('KeyE', 'prompt');
    input.keyUp('KeyE', 'prompt');
  };
  function showPrompt(prompt) {
    const floating = !!prompt && !actsOnPrompt();
    const sig = floating ? prompt.label + touch : '';
    if (sig === promptSig) return;
    promptSig = sig;
    promptButton.hidden = !floating;
    if (!floating) return;
    promptKey.hidden = touch;
    promptLabel.textContent = prompt.label;
  }
  promptButton.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!inputEnabled()) return;
    audio.unlock();
    use();
  });

  // touch players open a little row of emotes; keyboards use 1 to 4
  let emoteButton = null;
  const emoteRow = document.getElementById('emotes');
  for (const [i, name] of ['Wave', 'Dance', 'Cheer', 'Sit'].entries()) {
    const b = document.createElement('button');
    b.className = 'btn small';
    b.textContent = name;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (!inputEnabled()) return;
      audio.unlock();
      world.emote(['wave', 'dance', 'cheer', 'sit'][i]);
      emoteRow.hidden = true;
    });
    emoteRow.append(b);
  }

  let actButton = null, jumpButton = null;
  function showTouch() {
    if (actButton) return;
    touch = true;
    input.touch = true;
    touchLayer.hidden = false;
    document.body.classList.add('touch');
    let clicking = false;
    actButton = holdButton('ACT', (source) => {
      if (actsOnPrompt()) return use();
      clicking = true;
      input.mouseDown(source);
    }, (source) => {
      if (clicking) input.mouseUp(source);
      clicking = false;
    }, 'act');
    jumpButton = holdButton('JUMP', (source) => input.keyDown('Space', source), (source) => input.keyUp('Space', source), 'jump');
    emoteButton = holdButton('EMOTE', () => { emoteRow.hidden = !emoteRow.hidden; }, () => {}, 'emote');
  }
  if (touch) showTouch();

  const made = new Map(); // key -> {node, sig}
  const corners = {};
  for (const node of layer.querySelectorAll('[data-pos]')) corners[node.dataset.pos] = node;

  function drawMap(node, { dots, yaw }) {
    const size = 120, mid = size / 2;
    let map = node.firstChild;
    if (!map) {
      node.append((map = document.createElement('canvas')));
      map.width = map.height = size;
    }
    const g = map.getContext('2d');
    g.clearRect(0, 0, size, size);
    g.beginPath();
    g.arc(mid, mid, mid - 2, 0, Math.PI * 2);
    g.fillStyle = '#14102bb3';
    g.fill();
    for (const [x, z, color] of dots) {
      g.fillStyle = color;
      g.fillRect(mid + x * (mid - 8) - 3, mid + z * (mid - 8) - 3, 6, 6);
    }
    g.save();
    g.translate(mid, mid);
    g.rotate(-yaw);
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(0, -7);
    g.lineTo(5, 6);
    g.lineTo(-5, 6);
    g.fill();
    g.restore();
  }

  function renderItem(key, item) {
    const sig = JSON.stringify(item);
    let entry = made.get(key);
    if (entry?.sig === sig) return;
    if (entry && (entry.type !== item.type || entry.pos !== item.pos)) {
      heldButtons.get(entry.node)?.();
      entry.node.remove();
      entry = null;
    }
    if (!entry) {
      let node;
      if (item.type === 'button') {
        node = holdButton(item.label, (source) => input.keyDown(item.code, source), (source) => input.keyUp(item.code, source));
        node.hidden = !touch;
      } else {
        node = document.createElement('div');
        node.className = item.type;
        if (item.type === 'bar') node.append(document.createElement('i'), document.createElement('span'));
        (corners[item.pos] ?? corners['top-left']).append(node);
      }
      entry = { node, type: item.type, pos: item.pos };
      made.set(key, entry);
    }
    entry.sig = sig;
    if (item.type === 'text') entry.node.textContent = item.text;
    else if (item.type === 'map') drawMap(entry.node, item);
    else if (item.type === 'bar') {
      entry.node.firstChild.style.width = item.value * 100 + '%';
      entry.node.lastChild.textContent = item.label;
    } else entry.node.textContent = item.label;
  }

  // arrows on the screen edge toward friends and balls that are out of view
  const markerBox = document.getElementById('markers');
  const pins = new Map(); // id -> node
  function showMarkers(markers) {
    const live = new Set();
    const placed = [];
    const w = window.innerWidth, h = window.innerHeight;
    for (const m of markers) {
      const key = m.kind + m.id;
      live.add(key);
      let node = pins.get(key);
      if (!node) {
        node = document.createElement('div');
        node.className = m.kind;
        node.append(document.createElement('i'), document.createElement('span'));
        markerBox.append(node);
        pins.set(key, node);
      }
      const x = ((m.x + 1) / 2) * w, y = ((1 - m.y) / 2) * h;
      // room for the name at the sides, and two pointing the same way sit one above the other
      const left = Math.max(44, Math.min(w - 44, x));
      // and clear of the thumb controls along the bottom of a touch screen
      let top = Math.max(64, Math.min(h - (touch ? 210 : 30), y));
      while (top > 64 && placed.some(([px, py]) => Math.abs(px - left) < 70 && Math.abs(py - top) < 34)) top -= 34;
      placed.push([left, top]);
      node.style.left = left + 'px';
      node.style.top = top + 'px';
      node.firstChild.style.transform = `rotate(${Math.atan2(-m.y, m.x)}rad)`;
      const name = m.label.length > 10 ? m.label.slice(0, 9) + '\u2026' : m.label;
      if (node.lastChild.textContent !== name) node.lastChild.textContent = name;
    }
    for (const [key, node] of pins) {
      if (live.has(key)) continue;
      node.remove();
      pins.delete(key);
    }
  }

  let toastSig = '';
  return {
    releaseInput,
    render(playAudio = true) {
      for (const [key, item] of world.hud.items) renderItem(key, item);
      for (const [key, entry] of made) {
        if (!world.hud.items.has(key)) {
          heldButtons.get(entry.node)?.();
          entry.node.remove();
          made.delete(key);
        } else if (entry.type === 'button') entry.node.hidden = !touch;
      }
      const ids = world.hud.toasts.map((t) => t.id).join();
      if (ids !== toastSig) {
        toastSig = ids;
        toastBox.replaceChildren(...world.hud.toasts.map((t) => {
          const d = document.createElement('div');
          d.textContent = t.text;
          return d;
        }));
      }
      const c = world.controller;
      crosshair.hidden = !(c.crosshair ?? c.mode === 'first');
      if (jumpButton) {
        jumpButton.hidden = c.mode === 'none' || !(c.jump > 0);
        const prompting = actsOnPrompt();
        actButton.hidden = c.action === false && !prompting;
        const label = prompting ? world.prompt.label : c.actionLabel ?? 'ACT';
        if (actButton.textContent !== label) actButton.textContent = label;
        emoteButton.hidden = c.emotes === false;
        if (emoteButton.hidden) emoteRow.hidden = true;
      }
      showPrompt(world.prompt);
      showMarkers(world.markers);
      if (playAudio) {
        audio.update(world);
        for (const sound of world.sounds.splice(0)) audio.play(sound);
      }
    },
  };
}
