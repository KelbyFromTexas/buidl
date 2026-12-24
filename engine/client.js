// Browser half of the engine: renderer, keyboard/mouse/touch, HUD, sound and the
// postMessage bridge to the app. The simulation lives in runtime.js.
import * as THREE from 'three';
import { deviceTier, graphicsDriver, rendererDevice, syncKitShadows, validQuality } from './graphics.js';
import { contactOcclusionPass, attachContactDepth } from './contact-occlusion.js';
import { spatialUpscalePass,directSpatialUpscaler } from './spatial-upscale.js';
import { withAddons } from './addons.js';
import { applyTweaks } from './tweaks.js';
import { createWorld, step } from './runtime.js';
import { LOOKING } from './controls.js';
import { createTouchInput } from './touch-input.js';
import { createGenie } from './genie.js';
import { createSite } from './site.js';
import { createInspector } from './inspect.js';
import { createStage } from './layout.js';
import { createModeKeeper, offered } from './watching.js';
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

// Whether the red box with the game's raw errors is on screen. It is for whoever is making the game: a
// player of the published one is told by the page around it instead (`quiet`), and the studio's visual
// editor shows errors itself. null: the app has not said which this is yet, so the lines wait.
export function showsRawErrors({ framed, quiet = false, editorOnly = false, initialised = false, overdue = false }) {
  if (!framed) return true;
  if (initialised) return !quiet && !editorOnly;
  return overdue ? true : null; // a page that never starts does not stay silent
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

  let quiet = false, initialised = false, overdue = false;
  const placeErrors = () => {
    const box = document.getElementById('errors');
    if (box) box.hidden = !box.childElementCount || showsRawErrors({ framed, quiet, editorOnly, initialised, overdue }) !== true;
  };
  if (framed) setTimeout(() => { overdue = true; placeErrors(); }, 4000);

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
    placeErrors();
    post('error', { message, stack });
  };
  status.report = report;
  for (const early of status.early.splice(0)) report(early);

  const inspector = createInspector(post);

  // ---- app messages ----
  let world = null, qualityDriver = null, playerQuality = 'auto';
  const comfort = { sound: 1, look: 1 }; // the player's own loudness and look speed, which the game never sets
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
        quiet = m.quiet === true;
        initialised = true;
        placeErrors();
        handoff.begin(editorOnly || m.staged === true);
        onInit((player = p));
      } else if (started && handoff.active) hello(); // the app reconnected its socket
    } else if (m.type === 'graphics-quality' && validQuality(m.quality)) {
      playerQuality = m.quality;
      qualityDriver?.setPlayer(playerQuality);
    } else if (m.type === 'player-settings') {
      const clean = (v, min, max) => (Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : 1);
      comfort.sound = clean(m.sound, 0, 1);
      comfort.look = clean(m.look, 0.25, 3);
      ui?.applySound();
    } else if (m.type === 'net' && m.msg) {
      if (editorOnly) return;
      if (started) handoff.receive(m.msg);
      // Before setup, the live frame still needs the initial welcome.
      else if (backlog.length < MAX_HANDOFF_BACKLOG) backlog.push(m.msg);
      else report(new Error('Too many room messages before setup'));
    } else if (m.type === 'genie') {
      // The page may lay its typing line over the bottom of the game: the HUD, buttons and bubble stay above it.
      foot = Math.max(0, Math.min(Math.max(160, innerHeight * 0.55), Number(m.foot) || 0)); // taller while her whole answer is open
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

  // The page's import map decides which build of Three this is. Its device opens here, before any message needs a world.
  const canvas = document.getElementById('view');
  const gpu = THREE.WebGPURenderer ? await (await import('./webgpu.js')).createGpu({ THREE, canvas }) : null;
  status.renderer = gpu ? (gpu.native ? 'webgpu' : 'webgpu-on-webgl2') : 'webgl';

  if (framed) {
    post('ready');
    // The parent owns retries. Starting without its reply would lose both the save and the room.
    await inited;
  }
  const online = framed && !!player && !editorOnly;

  // ---- renderer ----
  let renderer = gpu?.renderer ?? null;
  const contextLost = () => (gpu ? gpu.lost : renderer.getContext().isContextLost());
  let composer = null;
  let bloomPass = null, aaPass = null, aoPass = null, upscalePass = null, allowBloom = false, allowOcclusion = false, allowUpscale=false, stagedDisplay = handoff.candidate;
  let composerKey = '';
  let graphicsChanged = true;
  let shadowSize = -1, bufferW = 0, bufferH = 0, currentRatio = 0, displayRatio=0, exposure = null, disposed = false;
  const dropComposer = () => {
    if (!composer) return;
    for (const pass of composer.passes ?? []) pass.dispose?.();
    composer.dispose(); composer=bloomPass=aaPass=aoPass=upscalePass=null;composerKey='';
    qualityDriver?.occlusionRendered(false);qualityDriver?.upscaleRendered(false);
    if(displayRatio!==currentRatio){renderer.setDrawingBufferSize(bufferW,bufferH,currentRatio);displayRatio=currentRatio;}
  };
  if (!gpu) try {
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
  // Nobody sees a watcher's emotes (keys 1 to 4), so none is made.
  const emote = world.emote;
  world.emote = (name) => { if (name === null || !world.spectating) emote(name); };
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
    if(inputChanged)composer?.setPixelRatio?.(ratio);
    if(inputChanged||wChanged)composer?.setSize?.(w,h);
  };
  // Size the canvas before binding to avoid briefly allocating a full native-DPR buffer at 4K+.
  qualityDriver.viewport(window.innerWidth || 1, window.innerHeight || 1, window.devicePixelRatio, stagedDisplay);
  const coarse = matchMedia('(pointer: coarse)').matches;
  const tier = gpu ? deviceTier({ coarse, memory: navigator.deviceMemory, cores: navigator.hardwareConcurrency, textureLimit: gpu.textureLimit, software: gpu.software })
    : rendererDevice(renderer, navigator, coarse);
  qualityDriver.bind(tier, (settings, size) => {
    status.graphics = world.graphics.get(); graphicsChanged = true;
    allowBloom=settings.bloom;allowOcclusion=!gpu&&settings.ambientOcclusion&&settings.occlusionStrength>0;allowUpscale=!gpu&&settings.spatialUpscale;
    if(!allowBloom&&!allowOcclusion&&!allowUpscale)dropComposer();
    if(aaPass)aaPass.enabled=settings.tier==='high'||!!aoPass||!!upscalePass;
    aoPass?.configure(settings);upscalePass?.configure(settings);
    if(gpu&&composer)composer.smooth=settings.tier==="high";
    world.updateTextureStreams?.(settings.tier);
    if (settings.exposure !== exposure) renderer.toneMappingExposure = exposure = settings.exposure;
    if (size !== shadowSize) {
      shadowSize = size; renderer.shadowMap.enabled = settings.shadows;
      syncKitShadows(world.scene, size, !!gpu);
    }
    sizeBuffer(window.innerWidth||1,window.innerHeight||1,settings.pixelRatio,upscalePass&&allowUpscale?settings.displayPixelRatio:settings.pixelRatio);
  }, !!gpu || renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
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

  ui = createUi(world, () => handoff.active, comfort);
  // Shift+Tab always returns keyboard focus to the owning app, including in games
  // with no wish line. Tab alone stays a gameplay input in published games; while
  // building (only a draft's address has a key) it goes to the genie.
  const building = framed && new URLSearchParams(location.search).has('k');
  document.body.classList.toggle('building', building);
  window.addEventListener('keydown', e => {
    if (!handoff.active || e.code !== 'Tab' || !(e.shiftKey || building) || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault(); e.stopImmediatePropagation(); releaseInput(); document.exitPointerLock?.();
    if (!e.repeat) post('summon');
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
  // WebGPU builds its shaders in script: do it while the page is still loading, not in the first frames of play.
  if (gpu && !(world.postEffects?.bloom > 0)) await gpu.warm(world.scene, world.camera);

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
        }
        return;
      }
      hello();
    }, 2000);
  }

  // ---- loop ----
  let last = performance.now();
  const keepMode = createModeKeeper(world); // before the first step: the game's own camera mode
  const advance = (dt) => {
    keepMode();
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
    if(gpu){
      const fx=world.postEffects;
      const next=await gpu.glow(world.scene,world.camera,{strength:fx.bloom,threshold:fx.threshold,smooth:world.graphics.tier==="high"});
      if(key===effectKey()&&!disposed){composer=next;composerKey=key;}else next.dispose();
      return;
    }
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
      if (contextLost()) throw new Error('WebGL context lost');
      // count every pass of the game, and not the genie drawn after it
      renderer.info.autoReset = false;
      renderer.info.reset();
      if (editor?.on) {
        editor.render(renderer);
        if (contextLost()) throw new Error('WebGL context lost');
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
          if(gpu){composer.render(world.postEffects.bloom,world.postEffects.threshold);if(test)status.graph=composer.stats();}else composer.render();
          qualityDriver.occlusionRendered(!!aoPass);qualityDriver.upscaleRendered(!!upscalePass);
        } catch(e) {
          failComposer(key,e);
          renderer.setRenderTarget(null); renderer.render(world.scene,world.camera);
        }
      } else {
        qualityDriver.occlusionRendered(false);qualityDriver.upscaleRendered(false);
        renderer.render(world.scene, world.camera);
      }
      status.calls = gpu ? renderer.info.render.drawCalls : renderer.info.render.calls;
      status.triangles = renderer.info.render.triangles;
      onSite((s) => s.render(renderer));
      qualityDriver.observe({ calls: status.calls, triangles: status.triangles, textures: renderer.info.memory.textures,
        geometries: renderer.info.memory.geometries });
      if (graphicsChanged || status.frames % 30 === 0) { status.graphics = world.graphics.get(); graphicsChanged = false; }
      // Only review sessions need per-draw asset readiness evidence.
      if (test && curatedStatus) status.curated = curatedCounts();
      if (world.controller.genie !== false) genie.render(renderer);
      if (contextLost()) throw new Error('WebGL context lost');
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
  const line = document.createElement('div');
  line.textContent = message;
  box.append(line);
  while (box.children.length > 3) box.firstChild.remove();
}

// ---------------- sound ----------------
function createAudio(comfort) {
  let ctx = null;
  let buses = null; // master <- sfx, music
  let player = null; // after the game's master: how loud the player wants it
  let out = null; // where the next sound plays
  let tune = null;
  let beat = 0;
  let nextAt = 0;
  let noise = null;
  const unlock = () => {
    try {
      ctx ??= new AudioContext();
      // 'suspended', or 'interrupted' on phones after a call or another app
      if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
      if (!buses) {
        const master = ctx.createGain(), sfx = ctx.createGain(), music = ctx.createGain();
        player = ctx.createGain();
        player.gain.value = comfort.sound;
        master.connect(player);
        player.connect(ctx.destination);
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
    /** The player's setting has changed: glide to it in 50 ms, so that nothing clicks. */
    applySound() {
      if (!player) return; // not started yet: unlock() begins at the new level
      const g = player.gain, t = ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(comfort.sound, t + 0.05);
    },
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
function createUi(world, inputEnabled = () => true, comfort = { sound: 1, look: 1 }) {
  const input = world.input;
  const canvas = document.getElementById('view');
  const layer = document.getElementById('hud');
  const touchLayer = document.getElementById('touch');
  const stick = document.getElementById('stick');
  const knob = stick.firstElementChild;
  const buttons = document.getElementById('buttons');
  const crosshair = document.getElementById('crosshair');
  const watchLine = document.getElementById('watching');
  const toastBox = document.getElementById('toasts');
  const audio = createAudio(comfort);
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
  const drags = new Map(); // mouse pointerId -> {x, y}, looking around without pointer lock
  const touches = createTouchInput({
    press: (source) => input.mouseDown(source),
    release: (source) => input.mouseUp(source),
    point: (x, y) => ndc({ clientX: x, clientY: y }),
    stick: (x, z) => {
      input.stick.x = x;
      input.stick.z = z;
      knob.style.transform = `translate(${x * 40}px, ${z * 40}px)`;
    },
    stickEnd: () => {
      input.stick.x = input.stick.z = 0;
      knob.style.transform = '';
      stick.classList.remove('on');
      stick.style.left = stick.style.top = ''; // back to its resting place, off the corner texts
    },
    look: (x, y, dx, dy) => {
      ndc({ clientX: x, clientY: y });
      input.mouse.dx += dx * 2.2 * comfort.look;
      input.mouse.dy += dy * 2.2 * comfort.look;
    },
  });
  const heldButtons = new Map(); // button -> release function (only while a pointer owns it)
  const releaseInput = () => {
    for (const end of heldButtons.values()) end();
    drags.clear();
    touches.releaseAll();
    input.releaseAll();
  };
  window.addEventListener('blur', releaseInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseInput(); });
  // Some phones only let sound start when a finger lifts, not when it lands.
  for (const type of ['pointerup', 'touchend', 'click']) window.addEventListener(type, () => audio.unlock(), { capture: true, passive: true });

  canvas.addEventListener('pointerdown', (e) => {
    if (!inputEnabled()) return;
    window.focus();
    audio.unlock();
    ndc(e);
    if (e.pointerType === 'touch') {
      showTouch();
      const left = e.clientX < window.innerWidth * 0.45 && world.controller.mode !== 'none';
      if (touches.down(e.pointerId, e.clientX, e.clientY, left) === 'stick') {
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
      drags.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    input.mouseDown();
  });

  window.addEventListener('pointermove', (e) => {
    if (!inputEnabled()) return;
    if (e.pointerType === 'touch') return touches.move(e.pointerId, e.clientX, e.clientY);
    const f = drags.get(e.pointerId);
    ndc(e);
    if (document.pointerLockElement) {
      input.mouse.x = input.mouse.y = 0;
      input.mouse.dx += e.movementX * comfort.look;
      input.mouse.dy += e.movementY * comfort.look;
    } else if (f) {
      input.mouse.dx += (e.clientX - f.x) * comfort.look;
      input.mouse.dy += (e.clientY - f.y) * comfort.look;
      f.x = e.clientX;
      f.y = e.clientY;
    }
  });

  const lift = (e) => {
    if (e.pointerType === 'touch') return touches.lift(e.pointerId, e.clientX, e.clientY, e.type !== 'pointerup' || !inputEnabled());
    drags.delete(e.pointerId);
    if (e.button === 0 || e.type === 'pointercancel') input.mouseUp();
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

  let actButton = null, jumpButton = null, actText = null, fitted = null;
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
    actButton.replaceChildren((actText = document.createElement('span')));
    actText.textContent = 'ACT';
    // the game's own buttons may have been made before the first finger: they still come after these
    buttons.prepend(actButton, jumpButton, emoteButton);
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

  // a long label gets smaller letters, never a bigger button, and three lines are the most
  function labelAct(label) {
    if (actText.textContent !== label) actText.textContent = label;
    if (fitted === label || !actText.clientHeight) return; // not laid out: fit it when it is
    fitted = label;
    let size = 13;
    actText.style.overflowWrap = 'normal'; // a long word shrinks before it is broken
    actText.style.fontSize = size + 'px';
    while (size > 8 && (actText.scrollHeight > actText.clientHeight + 1 || actText.scrollWidth > actText.clientWidth)) actText.style.fontSize = --size + 'px';
    actText.style.overflowWrap = '';
  }

  // what an arrow must not sit on; measured now and then, not every frame
  let keepOut = [], measuredAt = -Infinity;
  window.addEventListener('resize', () => {
    measuredAt = -Infinity;
    for (const pin of pins.values()) pin.forms = null; // a name's widest size follows the screen's width
  });
  function measure() {
    if (performance.now() - measuredAt < 250) return;
    measuredAt = performance.now();
    keepOut = [...document.querySelectorAll('#hud [data-pos] > *, #prompt, #watching, #stick, #buttons .btn:not(.away), #emotes .btn')]
      .map((node) => node.getBoundingClientRect())
      .filter((r) => r.width && r.height);
  }
  // The place on one screen edge nearest to `want` that is in none of the `blocked` stretches, or null.
  // `last` is kept while it is nearly as near, so that an arrow does not hop from side to side.
  function freeAlong(want, min, max, blocked, last) {
    const free = (v) => v >= min && v <= max && blocked.every(([a, b]) => v <= a || v >= b);
    let best = null;
    for (const v of blocked.flat()) if (free(v) && (best === null || Math.abs(v - want) < Math.abs(best - want))) best = v;
    for (const v of [min, max]) if (free(v) && (best === null || Math.abs(v - want) < Math.abs(best - want))) best = v;
    return best !== null && last !== null && free(last) && Math.abs(last - want) < Math.abs(best - want) + 24 ? last : best;
  }

  // arrows on the screen edge toward friends and balls that are out of view
  const markerBox = document.getElementById('markers');
  const pins = new Map(); // id -> {node, the name's forms and their widths, last place it was moved to}
  const ARROW = 13; // half of the room an arrow takes, turned any way
  // The whole name, then a shorter one that keeps what tells guests apart: the number at the end.
  function nameForms(label) {
    const letters = Array.from(label).slice(0, 24); // whole characters, never half of one
    const full = letters.join('').trim();
    if (!full) return [];
    const words = full.split(/\s+/);
    const short = words.length > 1 && /^\d+$/.test(words.at(-1)) ? `${words[0]} ${words.at(-1)}`
      : letters.length > 10 ? letters.slice(0, 9).join('') + '\u2026' : full;
    return (short === full ? [full] : [full, short]).map((text) => ({ text, width: 0, cut: false }));
  }
  function showMarkers(markers) {
    const live = new Set();
    const placed = [], arrows = []; // where each one is, and the room it takes
    if (markers.length) measure();
    const w = window.innerWidth, h = window.innerHeight;
    for (const m of markers) {
      const key = m.kind + m.id;
      live.add(key);
      let pin = pins.get(key);
      if (!pin) {
        const node = document.createElement('div');
        node.className = m.kind;
        node.append(document.createElement('i'), document.createElement('span'));
        markerBox.append(node);
        pins.set(key, (pin = { node, label: null, forms: null, last: null }));
      }
      const node = pin.node, span = node.lastChild;
      if (!pin.forms || pin.label !== m.label) {
        pin.forms = nameForms(m.label);
        pin.label = m.label;
      }
      // each form is measured once (again if it could not be, as while the studio's editor had the arrows out of sight)
      for (const form of pin.forms) {
        if (form.width) continue;
        span.textContent = form.text;
        span.hidden = false;
        form.width = span.offsetWidth;
        form.cut = span.scrollWidth > span.clientWidth;
      }
      const x = ((m.x + 1) / 2) * w, y = ((1 - m.y) / 2) * h;
      // room for the name at the sides
      const inside = (width) => {
        const edge = Math.max(44, width / 2 + 6);
        return Math.max(edge, Math.min(w - edge, x));
      };
      const wide = pin.forms[0]?.width ?? 0, room = Math.max(ARROW, wide / 2);
      // and clear of the thumb controls along the bottom of a touch screen
      const bottom = h - (touch ? 210 : 30);
      let top = Math.max(64, Math.min(bottom, y));
      // two pointing the same way sit one above the other, or one under the other at the top of the screen
      const taken = (at) => placed.some(([px, py, half]) => Math.abs(px - inside(wide)) < Math.max(70, half + room + 4) && Math.abs(py - at) < 36);
      const row = top;
      while (top > 64 && taken(top)) top = Math.max(64, top - 36);
      if (taken(top)) for (top = row; top < bottom && taken(top);) top = Math.min(bottom, top + 36);
      // Off the controls and texts: along its own edge.
      const side = Math.abs(m.x) >= Math.abs(m.y); // on the left or right edge, so it moves up or down
      const spot = (width) => {
        const half = Math.max(ARROW, width / 2), up = width ? 19 : ARROW, down = width ? 17 : ARROW;
        const left = inside(width), edge = Math.max(44, width / 2 + 6);
        const want = side ? top : left;
        const blocked = [...keepOut, ...arrows]
          .filter((r) => (side ? left - half < r.right && left + half > r.left : top - up < r.bottom && top + down > r.top))
          .map((r) => (side ? [r.top - down - 2, r.bottom + up + 2] : [r.left - half - 2, r.right + half + 2]));
        // nothing under it: where it always was
        const at = blocked.every(([a, b]) => want <= a || want >= b) ? want
          : freeAlong(want, side ? 64 : edge, side ? bottom : w - edge, blocked, pin.last);
        return at === null ? null : { at, left: side ? left : at, top: side ? at : top, half, up, down };
      };
      // the whole name, else the short one, else the arrow alone; a name the screen cuts off would lose its number
      let form = null, place = null;
      for (const f of pin.forms) {
        if (f.cut && /\d$/.test(pin.forms[1]?.text) && f !== pin.forms[1]) continue;
        if ((place = spot(f.width))) { form = f; break; }
      }
      place ??= spot(0);
      pin.last = place?.at ?? null;
      place ??= { left: inside(0), top, half: ARROW, up: ARROW, down: ARROW };
      if (form && span.textContent !== form.text) span.textContent = form.text;
      span.hidden = !form;
      const { left, half, up, down } = place;
      placed.push([left, place.top, half]);
      arrows.push({ left: left - half, right: left + half, top: place.top - up, bottom: place.top + down });
      node.style.left = left + 'px';
      node.style.top = place.top + 'px';
      node.firstChild.style.transform = `rotate(${Math.atan2(-m.y, m.x)}rad)`;
    }
    for (const [key, { node }] of pins) {
      if (live.has(key)) continue;
      node.remove();
      pins.delete(key);
    }
  }

  let toastSig = '';
  let watched = false;
  let arrowsFailed = false;
  // a button that is taken away must not stay pressed
  const put = (node, shown) => {
    if (!shown) heldButtons.get(node)?.();
    node.hidden = !shown;
  };
  // A player's ACT button keeps its place while it is not offered, so the others stay under the same thumb.
  const reserve = (node, shown) => {
    node.hidden = false;
    if (node.classList.contains('away') !== shown) return; // already so
    if (!shown) heldButtons.get(node)?.();
    node.classList.toggle('away', !shown);
    if (shown) node.removeAttribute('aria-hidden');
    else node.setAttribute('aria-hidden', 'true');
  };
  return {
    releaseInput,
    applySound: audio.applySound,
    render(playAudio = true) {
      const c = world.controller;
      const watching = world.spectating === true; // a later welcome can change it
      const offer = offered({ watching, touch, mode: c.mode, jump: c.jump, action: c.action, emotes: c.emotes, actsOnPrompt: actsOnPrompt() });
      if (watching !== watched) {
        // what was held for watching does not carry over into playing, nor the other way round
        for (const end of heldButtons.values()) end();
        emoteRow.hidden = true;
        watched = watching;
      }
      if (watchLine) {
        watchLine.hidden = !offer.line;
        if (offer.line && watchLine.textContent !== offer.line) watchLine.textContent = offer.line;
      }
      for (const [key, item] of world.hud.items) renderItem(key, item);
      for (const [key, entry] of made) {
        if (!world.hud.items.has(key)) {
          heldButtons.get(entry.node)?.();
          entry.node.remove();
          made.delete(key);
        } else if (entry.type === 'button') {
          if (watching) put(entry.node, false);
          else entry.node.hidden = !touch;
        }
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
      crosshair.hidden = !(c.crosshair ?? c.mode === 'first');
      if (jumpButton) {
        // only a watcher loses a button they might be holding
        if (watching) { put(jumpButton, offer.jump); put(actButton, offer.act); }
        else { jumpButton.hidden = !offer.jump; reserve(actButton, offer.act); }
        if (jumpButton.textContent !== offer.jumpLabel) jumpButton.textContent = offer.jumpLabel;
        const label = !watching && actsOnPrompt() ? world.prompt.label : c.actionLabel ?? 'ACT';
        labelAct(label);
        emoteButton.hidden = !offer.emote;
        if (emoteButton.hidden) emoteRow.hidden = true;
      }
      showPrompt(offer.prompt ? world.prompt : null);
      // the arrows are the engine's own decoration: a fault in them is never the game's error, nor stops the sound
      try { showMarkers(world.markers); } catch (e) {
        if (!arrowsFailed) console.warn('arrows', e);
        arrowsFailed = true;
      }
      if (playAudio) {
        audio.update(world);
        for (const sound of world.sounds.splice(0)) audio.play(sound);
      }
    },
  };
}
