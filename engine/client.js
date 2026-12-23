// Browser half of the engine: renderer, keyboard/mouse/touch, HUD, sound and the
// postMessage bridge to the app. The simulation lives in runtime.js.
import * as THREE from 'three';
import { withAddons } from './addons.js';
import { applyTweaks } from './tweaks.js';
import { createWorld, step } from './runtime.js';
import { LOOKING } from './controls.js';
import { createGenie } from './genie.js';
import { createInspector } from './inspect.js';
import { createStage } from './layout.js';
import { assetUrl, isAsset } from './assets.js';

const MAX_DT = 0.05;

export async function boot({ appOrigin, gameUrl }) {
  const status = window.__genie;
  const test = new URLSearchParams(location.search).get('test') === '1';
  const framed = window.parent !== window && !test;

  const post = (type, extra) => {
    if (!framed) return;
    window.parent.postMessage({ genie: 1, type, ...extra }, appOrigin === 'null' ? '*' : appOrigin);
  };

  const seen = new Set();
  const report = (e) => {
    const message = String(e?.message ?? e).slice(0, 500);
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
  let world = null;
  let paused = false;
  let started = false;
  let welcomed = false;
  let player = null;
  let onInit;
  const inited = new Promise((resolve) => { onInit = resolve; });
  const backlog = [];
  let genie = null;
  let applied = {}; // live settings in force
  let stage = null;
  let editor = null;
  let editing = false; // the studio wants the visual editor open
  const openEditor = async () => {
    try {
      editor ??= (await import('./editor.js')).createEditor({ world, stage, post });
      if (editing) editor.open();
      else editor.close();
    } catch (e) { report(e); }
  };
  let words = null; // what the app last asked him to say
  const asks = new Map(); // wallet questions the player has not answered yet
  let askId = 0;
  const askWallet = framed && ((ask) => new Promise((resolve) => {
    if (ask.do !== 'spend' && ask.do !== 'refresh') { document.exitPointerLock?.(); world?.input.releaseAll(); }
    asks.set(++askId, resolve);
    post('wallet', { id: askId, ask });
  }));

  window.addEventListener('message', (ev) => {
    if (!framed || ev.source !== window.parent) return;
    if (appOrigin.startsWith('http') && ev.origin !== appOrigin) return;
    const m = ev.data;
    if (!m || m.genie !== 1) return;
    if (m.type === 'init' && m.player) {
      const p = { id: String(m.player.id), name: String(m.player.name ?? 'Player').slice(0, 24), avatar: m.player.avatar, save: m.save, at: m.at };
      if (!player) onInit((player = p));
      else if (started) hello(); // the app reconnected its socket
    } else if (m.type === 'net' && m.msg) {
      if (m.msg.t === 'welcome') welcomed = true;
      if (started) world.receive(m.msg);
      else backlog.push(m.msg);
    } else if (m.type === 'genie') {
      words = [String(m.text ?? '').slice(0, 240), ['work', 'happy', 'sad'].includes(m.mood) ? m.mood : 'idle'];
      genie?.say(...words);
    } else if (m.type === 'tweaks') {
      // live: nothing restarts, so positions, scores and the room stay as they are
      if (started) {
        try { applied = applyTweaks(world, m.tweaks, applied); } catch (e) { report(e); }
      }
    } else if (m.type === 'edit') {
      if (m.do === 'open' || m.do === 'close') {
        editing = m.do === 'open';
        if (started && (editing || editor)) void openEditor();
      } else {
        try { editor?.run(m); } catch (e) { report(e); }
      }
    } else if (m.type === 'wallet') {
      asks.get(m.id)?.(m.answer);
      asks.delete(m.id);
    } else if (m.type === 'inspect') {
      inspector.set(m.on === true);
    } else if (m.type === 'pause') {
      paused = !!m.paused;
      if (paused) world?.input.releaseAll();
    }
  });
  const hello = () => post('net', { msg: { t: 'hello', name: player.name, avatar: player.avatar } });

  if (framed) {
    post('ready');
    // The parent owns retries. Starting without its reply would lose both the save and the room.
    await inited;
  }
  const online = framed && !!player;

  // ---- renderer ----
  const canvas = document.getElementById('view');
  let renderer = null;
  let composer = null;
  let bloomPass = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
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
    now: () => performance.now() / 1000,
    onError: report,
    onSave: (data) => post('save', { data }),
    onAward: (id, title) => post('award', { id, title }),
    onWallet: askWallet || undefined,
    makeLabel: nameTag,
  });
  if (test) status.world = world;
  // friends arrive side by side, not inside each other
  if (online) {
    const a = Math.random() * Math.PI * 2;
    world.me.pos.set(Math.cos(a) * 2.5, 0, Math.sin(a) * 2.5);
  }

  const resize = () => {
    const w = window.innerWidth || 1, h = window.innerHeight || 1;
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    world.camera.aspect = w / h;
    // on tall phone screens keep a usable horizontal view
    world.camera.fov = w < h ? 85 : 70;
    world.camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', resize);
  resize();

  const ui = createUi(world);
  // Enter calls the genie: the app moves typing to its wish line, outside the game.
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Enter' || e.repeat) return;
    document.exitPointerLock?.();
    post('summon');
  });

  if (framed) setInterval(() => inspector.tick(world, renderer, status), 500);

  // ---- game ----
  let game;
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
    stage.finish();
    world.onFrame(stage.step);
    if (world.spawnPoint) stage.toSpawn(online ? 1.5 : 0);
    // after an edit reloads the game, carry on from where you stood
    const at = player?.at;
    if (at && [at.x, at.y, at.z, at.yaw].every(Number.isFinite)) {
      world.me.pos.set(at.x, at.y, at.z);
      world.me.yaw = at.yaw;
    }
    if (framed) setInterval(() => {
      const { pos, yaw } = world.me;
      post('where', { at: { x: pos.x, y: pos.y, z: pos.z, yaw } });
    }, 1000);
  } catch (e) {
    report(e);
    return;
  }
  ensureLights(world.scene);
  document.title = String(game.title ?? 'Genie game').slice(0, 80);

  genie = createGenie(world, document.getElementById('genie'));
  if (words) genie.say(...words);
  started = true;
  if (editing) void openEditor();
  if (online) {
    hello();
    for (const msg of backlog.splice(0)) world.receive(msg);
    let tries = 0;
    const retry = setInterval(() => {
      if (welcomed) return clearInterval(retry);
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
  // Glow is loaded only for games that ask for it.
  let composing = false;
  const compose = async () => {
    const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all(
      ['EffectComposer', 'RenderPass', 'UnrealBloomPass', 'OutputPass'].map((n) => import(`three/addons/postprocessing/${n}.js`)));
    // The effect might have changed while the modules were loading. Allocate one set
    // of render targets and update the live pass rather than replacing it each frame.
    if (!world.postEffects) return;
    const next = new EffectComposer(renderer);
    next.addPass(new RenderPass(world.scene, world.camera));
    const fx = world.postEffects;
    bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), fx.bloom, 0.4, fx.threshold);
    next.addPass(bloomPass);
    next.addPass(new OutputPass());
    next.setSize(window.innerWidth, window.innerHeight);
    composer = next;
  };
  const draw = () => {
    try {
      if (world.postEffects && !composer && !composing) {
        composing = true;
        compose().then(() => { composing = false; }, report);
      }
      // count every pass of the game, and not the genie drawn after it
      renderer.info.autoReset = false;
      renderer.info.reset();
      if (editor?.on) return editor.render(renderer);
      if (composer && world.postEffects) {
        bloomPass.strength = world.postEffects.bloom;
        bloomPass.threshold = world.postEffects.threshold;
        composer.render();
      }
      else renderer.render(world.scene, world.camera);
      status.calls = renderer.info.render.calls;
      status.triangles = renderer.info.render.triangles;
      if (world.controller.genie !== false) genie.render(renderer);
    } catch (e) { report(e); }
  };
  const frame = (t) => {
    requestAnimationFrame(frame);
    const dt = Math.min(MAX_DT, Math.max(0, (t - last) / 1000));
    last = Math.max(last, t);
    const began = performance.now();
    if (!paused && !editor?.on) {
      advance(dt);
      try { genie.update(dt); } catch (e) { report(e); }
    }
    draw();
    ui.render();
    inspector.frame(performance.now() - began);
    status.frames++;
    if (!status.ready) {
      status.ready = true;
      if (status.status === 'loading') status.status = 'running';
    }
  };
  requestAnimationFrame(frame);

  // Browsers stop animation frames in hidden tabs; a hidden host must keep the room running.
  setInterval(() => {
    if (!document.hidden || paused || editor?.on) return;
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
function createUi(world) {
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
      if (owner !== null) return;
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
    render() {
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
      audio.update(world);
      for (const sound of world.sounds.splice(0)) audio.play(sound);
    },
  };
}
