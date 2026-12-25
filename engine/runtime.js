// Genie engine core. No DOM access: THREE is passed in, so this file runs the same in the game frame
// and in Node tests. See API.md.
import { createKit } from './kit.js';
import { createGraphics } from './graphics.js';
import { createSurfaces } from './surfaces.js';
import { createLightingRig } from './lighting-rig.js';
import { createAtmospherics } from './atmospherics.js';
import { createDecals } from './decals.js';
import { createMaterials, describe } from './materials.js';

import { createPremiumAssets } from './premium-assets.js';
import { createLevelcraft } from './levelcraft.js';
import { installMotion } from './motion-polish.js';
import { createGameUI } from './game-ui.js';
import { gaitOf } from './rig.js';
import { createAvatarReach } from './avatar-reach.js';
import { avatarStyleName } from './avatar-style.js';
import { createNpcAvatar } from './avatar-npc.js';
import { installRides } from './ride.js';
import { createTrack } from './remote-motion.js';
import { installCore } from './core.js';
import { createFx } from './fx.js';
import { createArt } from './art.js';
import { installWorldAi } from './world-ai.js';
import { createPlay } from './play.js';
import { installAnim } from './anim.js';
import { installAudio } from './audio-state.js';
import { installAssets } from './assets.js';
import { installForge } from './forge.js';
import { installCuratedAssets } from './curated-assets.js';
import { createInteriorLighting } from './interior-lighting.js';
import { createFacilityKit } from './facility-kit.js';
import { createBuildingKit } from './building-kit.js';
import { createNatureKit } from './nature-kit.js';
import { createLargeWorld } from './large-world.js';
import { createLargeWorldSpatial } from './large-world-spatial.js';
import { createLargeWorldInterest } from './large-world-interest.js';
import { createWallet } from './wallet.js';
import { createPublicData } from './public-data.js';
import { installControls, LOOKING } from './controls.js';
import { createGenreMods } from './genre-mods/runtime.js';
import { installDestruction } from './destruction.js';
import { compileFields, typedState, cleanTypedState, typedSnapshot, typedDelta, applyTypedEntry, validTypedId, newTypedEpoch } from './typed-fields.js';
import { OBSERVE_EVERY_MS, parseRoomObservation } from './room-observation.js';
import { COMPETITIVE_CHOICES, parseCompetitiveStatus } from './competitive.js';

const MAX_DT = 0.05;
const STEP_UP = 0.45;
const RADIUS = 0.4;
const HEIGHT = 1.8;
const EYE = 1.6;
// state 12 + shared 8 + things 8 + events 9 (+3 burst) stays within the 40/s that the app and server allow
const STATE_EVERY = 1 / 12;
const SHARED_EVERY = 1 / 8;
const THINGS_EVERY = 1 / 8;
const EVENTS_PER_SEC = 9;
const EVENT_BURST = 3;
const SEND_CAP = 38; // hard limit on messages in any one second
const MAX_MSG = 8000; // bytes
const CHUNK = 6000; // bytes of thing states in one message
const MAX_THING = 2000; // bytes of one thing's state
const MAX_PENDING = 600;
const REFRESH = 16; // unchanged things re-sent each second, to repair anything dropped
const ACTIONS = new Set(['throw', 'swing', 'punch', 'shoot', 'use', 'hit', 'land']);
const POSTURES = new Set(['swim', 'climb', 'fly']);
const EMOTES = { wave: 2.5, dance: 6, cheer: 2.5, sit: Infinity };
const EMOTE_KEYS = ['wave', 'dance', 'cheer', 'sit'];
const PARTICLES = 500;
// what one player may ask of the host with act(); honest players cannot send events faster than this
const ACTS_PER_SEC = 8;
const ACT_BURST = 12;
const CARRY_HEIGHT = 1.95; // a carried thing rides on top of your head, where any camera can see it
const MARK_FAR = 12; // a ball nearer than this needs no edge marker
const FRIEND_PARTS = [0, 0.9, 1.7]; // feet, middle and head: any one on screen and a near friend is in view
const FRIEND_HALF = 0.35; // half the width of a body
const LATE_JUMP = 0.1; // seconds after walking off an edge in which a press still jumps
const EARLY_JUMP = 0.12; // seconds before landing in which a press is remembered

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const encoder = new TextEncoder();
const bytes = (text) => encoder.encode(text).length;
const round = (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 'w' -> 'KeyW', 'space' -> 'Space', 'shift' -> 'ShiftLeft', '1' -> 'Digit1'. */
export function keyCode(code) {
  const c = String(code);
  if (c === ' ') return 'Space';
  if (/^[a-z]$/i.test(c)) return 'Key' + c.toUpperCase();
  if (/^[0-9]$/.test(c)) return 'Digit' + c;
  const named = { space: 'Space', shift: 'ShiftLeft', enter: 'Enter', control: 'ControlLeft', ctrl: 'ControlLeft',
    up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
  return named[c.toLowerCase()] ?? c;
}

function createInput() {
  const held = new Set();
  const fresh = new Set();
  const heldCounts = new Map(); // logical key -> number of active physical sources
  const heldSources = new Map(); // source -> physical key -> logical key when pressed
  const mouseSources = new Set();
  const remap = new Map(); // physical key -> the key it acts as
  const actions = new Map(); // name -> key codes
  const padHeld = new Set();
  const acts = (code) => remap.get(keyCode(code)) ?? keyCode(code);
  function releaseKey(source, key) {
    const keys = heldSources.get(source);
    if (!keys?.has(key)) return;
    const logical = keys.get(key);
    keys.delete(key);
    if (!keys.size) heldSources.delete(source);
    const count = heldCounts.get(logical) - 1;
    if (count) heldCounts.set(logical, count);
    else { heldCounts.delete(logical); held.delete(logical); }
  }
  // the standard gamepad layout: face buttons, bumpers, triggers, sticks, d-pad
  const PAD = ['Space', 'KeyF', 'KeyE', 'KeyQ', 'ShiftLeft', 'KeyR', 'ShiftLeft', 'Mouse0', 'Tab', 'Enter',
    'ShiftLeft', 'KeyC', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  const input = {
    releases: 0, // how often everything was let go at once
    mouse: { dx: 0, dy: 0, x: 0, y: 0, down: false, clicked: false },
    move: { x: 0, z: 0 },
    touch: false, // true once the player is on a touch screen
    stick: { x: 0, z: 0 }, // touch stick, written by the frame
    down: (code) => held.has(keyCode(code)),
    pressed: (code) => fresh.has(keyCode(code)),
    keyDown(code, source = 'keyboard') {
      const key = keyCode(code);
      let keys = heldSources.get(source);
      if (!keys) heldSources.set(source, (keys = new Map()));
      if (keys.has(key)) return;
      const c = acts(code);
      if (!held.has(c)) fresh.add(c);
      keys.set(key, c);
      heldCounts.set(c, (heldCounts.get(c) ?? 0) + 1);
      held.add(c);
    },
    keyUp: (code, source = 'keyboard') => { releaseKey(source, keyCode(code)); },
    /** Make one key act as another, e.g. rebind('KeyI', 'KeyW'). No second argument undoes it. */
    rebind(key, as) {
      for (const source of heldSources.keys()) releaseKey(source, keyCode(key));
      if (as === undefined) remap.delete(keyCode(key));
      else remap.set(keyCode(key), keyCode(as));
    },
    /** Named actions: bind('dash', 'ShiftLeft', 'KeyK'), then action('dash') or actionPressed('dash'). */
    bind(name, ...codes) { actions.set(String(name), codes.map(keyCode)); },
    action: (name) => (actions.get(name) ?? []).some((c) => held.has(c)),
    actionPressed: (name) => (actions.get(name) ?? []).some((c) => fresh.has(c)),
    pad: { x: 0, z: 0, connected: false },
    /** Feed one navigator.getGamepads() entry per frame, or null when there is none. */
    gamepad(pad) {
      const dead = (v) => (Math.abs(v ?? 0) < 0.18 ? 0 : v);
      input.pad.connected = Boolean(pad);
      input.pad.x = dead(pad?.axes[0]);
      input.pad.z = dead(pad?.axes[1]);
      input.mouse.dx += dead(pad?.axes[2]) * 16;
      input.mouse.dy += dead(pad?.axes[3]) * 12;
      const now = new Set();
      (pad?.buttons ?? []).forEach((b, i) => { if (b.pressed && PAD[i]) now.add(PAD[i]); });
      for (const code of now) if (!padHeld.has(code)) {
        if (code === 'Mouse0') input.mouseDown('gamepad');
        else input.keyDown(code, 'gamepad');
      }
      for (const code of padHeld) if (!now.has(code)) {
        if (code === 'Mouse0') input.mouseUp('gamepad');
        else input.keyUp(code, 'gamepad');
      }
      padHeld.clear();
      for (const code of now) padHeld.add(code);
    },
    mouseDown(source = 'mouse') {
      if (!input.mouse.down) input.mouse.clicked = true;
      mouseSources.add(source);
      input.mouse.down = true;
    },
    mouseUp(source = 'mouse') { mouseSources.delete(source); input.mouse.down = mouseSources.size > 0; },
    releaseAll() {
      input.releases++; // a pause or a lost window: nothing pressed before it counts any more
      held.clear();
      fresh.clear();
      heldCounts.clear();
      heldSources.clear();
      padHeld.clear();
      mouseSources.clear();
      input.pad.x = input.pad.z = 0;
      input.mouse.down = false;
      input.mouse.clicked = false;
      input.mouse.dx = input.mouse.dy = 0;
      input.stick.x = input.stick.z = 0;
    },
    readMove() {
      const axis = (neg, pos) => (neg.some((k) => held.has(k)) ? -1 : 0) + (pos.some((k) => held.has(k)) ? 1 : 0);
      let x = axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) + input.stick.x + input.pad.x;
      let z = axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']) + input.stick.z + input.pad.z;
      const len = Math.hypot(x, z);
      if (len > 1) { x /= len; z /= len; }
      input.move.x = x;
      input.move.z = z;
    },
    endFrame() {
      fresh.clear();
      input.mouse.dx = input.mouse.dy = 0;
      input.mouse.clicked = false;
    },
  };
  return input;
}

function createHud(world) {
  const items = new Map();
  const toasts = [];
  let toastId = 0;
  return {
    items,
    toasts,
    text(key, text, pos) {
      items.set(String(key), { type: 'text', text: String(text), pos: pos ?? 'top-left' });
    },
    bar(key, value, label, pos) {
      items.set(String(key), { type: 'bar', value: clamp(Number(value) || 0, 0, 1), label: String(label ?? ''), pos: pos ?? 'top' });
    },
    button(code, label) {
      items.set('button:' + code, { type: 'button', code: keyCode(code), label: String(label ?? code) });
    },
    toast(text) {
      toasts.push({ id: ++toastId, text: String(text), until: world.time + 2.8 });
      if (toasts.length > 4) toasts.shift();
    },
    clear(key) {
      items.delete(String(key));
      items.delete('button:' + key);
    },
  };
}

function createParticles(world) {
  const { THREE } = world;
  let mesh = null;
  const live = [];
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let next = 0;
  return {
    burst(pos, opts = {}) {
      if (!mesh) {
        mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), new THREE.MeshBasicMaterial({ toneMapped: false }), PARTICLES);
        mesh.frustumCulled = false;
        dummy.scale.setScalar(0);
        dummy.updateMatrix();
        for (let i = 0; i < PARTICLES; i++) {
          mesh.setMatrixAt(i, dummy.matrix);
          mesh.setColorAt(i, color.set(0xffffff));
        }
        world.scene.add(mesh);
      }
      const count = clamp(opts.count ?? 16, 1, 200);
      const speed = opts.speed ?? 6;
      for (let n = 0; n < count; n++) {
        const i = next;
        next = (next + 1) % PARTICLES;
        const a = Math.random() * Math.PI * 2;
        const up = Math.random() * 2 - 0.6;
        const s = speed * (0.35 + Math.random() * 0.65);
        live[i] = {
          x: pos.x, y: pos.y, z: pos.z,
          vx: Math.cos(a) * s, vy: up * s, vz: Math.sin(a) * s,
          life: 0, max: (opts.life ?? 0.7) * (0.6 + Math.random() * 0.8),
          size: (opts.size ?? 0.15) * (0.5 + Math.random()),
          gravity: opts.gravity ?? 14,
        };
        mesh.setColorAt(i, color.set(opts.color ?? 0xffd166));
      }
      mesh.instanceColor.needsUpdate = true;
    },
    update(dt) {
      if (!mesh) return;
      let changed = false;
      for (let i = 0; i < PARTICLES; i++) {
        const p = live[i];
        if (!p) continue;
        p.life += dt;
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const left = 1 - p.life / p.max;
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.life * 7 + i, p.life * 5, 0);
        dummy.scale.setScalar(left > 0 ? p.size * left : 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        changed = true;
        if (left <= 0) live[i] = null;
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

function skyDome(world, top, horizon) {
  const { THREE, scene } = world;
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { top: { value: new THREE.Color(top) }, horizon: { value: new THREE.Color(horizon) } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: 'uniform vec3 top; uniform vec3 horizon; varying vec3 vDir; void main(){ float t = pow(clamp(vDir.y, 0.0, 1.0), 0.55); gl_FragColor = vec4(mix(horizon, top, t), 1.0); \n#include <colorspace_fragment>\n }',
  });
  describe(mat, 'sky', mat.uniforms);
  if (world.skyMesh) {
    scene.remove(world.skyMesh);
    world.skyMesh.geometry.dispose();
    world.skyMesh.material.dispose();
  }
  // Drawn at the far plane, so a game with a short camera.far keeps its sky.
  const dome = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), mat);
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  world.skyMesh = dome;
  scene.add(dome);
  scene.background = new THREE.Color(horizon);
}

/**
 * @param {object} o
 * @param {object} o.THREE
 * @param {boolean} [o.headless]
 * @param {{id:string,name:string}} [o.player]
 * @param {(msg:object)=>void} [o.transport] sends a net message to the room server
 * @param {boolean} [o.isHost] default true when there is no transport
 * @param {(name:string)=>object} [o.makeLabel] builds the name tag above other players (needs a canvas)
 */
export function createWorld({ THREE, headless = false, player, transport, isHost, seed = 1337, renderer = null, now, onError, makeLabel, onSave, onAward, onWallet, onPublicData }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1000);
  camera.position.set(0, 6, 10);
  camera.rotation.order = 'YXZ';

  let groundFn = () => 0;
  const solids = new Map(); // mesh -> Box3
  // Opt-in broadphase. The original Map remains authoritative; an incomplete
  // index always falls back to the legacy ordered solver, not missed collisions.
  let spatialIndex = null, spatialTerrain = null;
  function largeSpatial() {
    const terrain = world.largeWorld?.current ?? null;
    if (!terrain) { spatialIndex?.clear(); spatialIndex = spatialTerrain = null; return null; }
    if (terrain !== spatialTerrain) {
      spatialTerrain = terrain;
      spatialIndex = createLargeWorldSpatial();
      spatialIndex.rebuild(solids);
    }
    return spatialIndex;
  }
  function dropSolid(mesh) { solids.delete(mesh); spatialIndex?.delete(mesh); }
  function boxesNear(x,z,radius=0) {
    const found=largeSpatial()?.queryAt(x,z,radius);
    return found ? found.map(([,box])=>box) : solids.values();
  }
  function visitMovingBoxes(pos,radius,visit) {
    if (!largeSpatial()?.visitMoving(pos,radius,(_mesh,box)=>visit(box))) for(const box of solids.values())visit(box);
  }
  const handlers = new Map();
  let avatarReach;
  const avatars = new Map(); // id -> {root, body, factory, phase, last}
  const input = createInput();

  const me = {
    id: player?.id ?? 'local',
    name: player?.name ?? 'Player',
    avatar: player?.avatar,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0,
    pitch: -0.25,
    onGround: true,
    data: {},
    emote: null,
  };

  // Fixed-category counters never retain event names, payloads, player IDs or text.
  const observedEvents=Object.fromEntries(['welcome','join','leave','emote','room-observation','custom','interaction','jump','error'].map(k=>[k,0]));
  const recentEvents=[];
  const observeEvent=kind=>{
    observedEvents[kind]=Math.min(1e6,observedEvents[kind]+1);
    if(recentEvents.length>=16)recentEvents.shift();
    recentEvents.push({kind,frame:world.frame});
  };
  const world = {
    THREE, scene, camera, renderer, headless, graphics: createGraphics(),
    spatialEventSummary(){return {sinceFrame:0,counts:{...observedEvents},recent:recentEvents.map(e=>({...e}))};},
    me,
    players: new Map(),
    isHost: isHost ?? !transport,
    hostId: (isHost ?? !transport) ? me.id : null,
    shared: {},
    input,
    controller: { mode: 'third', speed: 7, jump: 8.5, gravity: 22, distance: 7, shoulder: 0, height: 18, crosshair: null, sensitivity: 1 },
    time: 0,
    frame: 0,
    rand: mulberry32(seed),
    sounds: [],
    avatarFactory: null,
    avatarStyle: 'classic',
    avatarHands: 'classic',
    skyMesh: null,
    things: new Map(), // id -> { id, object, state }
    solids, // mesh -> Box3, read only
    zones: new Map(), // name -> { x, z, radius, inside }, from the visual editor
    spawnPoint: null, // { x, z, r }, from the visual editor
    prompt: null, // { label, code } while something is in reach
    markers: [], // [{ id, kind, label, x, y }] friends and balls that are far off screen
    holding: null, // id of the thing you carry

    send(name, data, to) {
      const event = { t: 'event', name: String(name), data: data ?? null };
      if (event.name.startsWith('#') || (event.name === 'room-observation' || event.name === 'competitive-status')) return; // the engine's own messages
      if (to != null) event.to = String(to);
      if (transport && event.to !== me.id) queueEvent(event);
      if (to == null || event.to === me.id) emit(event.name, copy(event.data), me.id);
    },
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(fn);
    },

    add(obj) { scene.add(obj); return obj; },
    remove(obj) {
      if (!obj) return;
      dropSolid(obj);
      // colliders nested inside it (a kit barn, a fence) go too
      obj.traverse?.((o) => { dropSolid(o); });
      obj.removeFromParent();
    },
    addSolid(mesh) {
      if (!mesh.parent) scene.add(mesh);
      const box = new THREE.Box3();
      solids.set(mesh, box);
      mesh.updateWorldMatrix(true, true);
      box.setFromObject(mesh);
      box.at = mesh.matrixWorld.clone();
      largeSpatial()?.set(mesh,box);
      return mesh;
    },
    removeSolid(mesh) { dropSolid(mesh); },
    ground(g) {
      const previous = groundFn;
      if (typeof g === 'function') groundFn = g;
      else groundFn = () => g;
      return previous;
    },
    groundAt(x, z) {
      const y = groundFn(x, z);
      return num(y) ? y : -Infinity;
    },

    sound(name, options) {
      if (options != null) return world.audio.play(name, options);
      if (world.sounds.length < 16) world.sounds.push(String(name));
    },
    shake(amount = 0.3) { shake = Math.min(1.5, Math.max(shake, amount)); },
    burst(pos, opts) { particles.burst(pos, opts); },
    sky(top = 0x1b1b4b, horizon = 0xff9e7a) { world.atmospherics?.disable(); skyDome(world, top, horizon); },
    aimDir(out = new THREE.Vector3()) {
      const c = Math.cos(me.pitch);
      return out.set(-Math.sin(me.yaw) * c, Math.sin(me.pitch), -Math.cos(me.yaw) * c);
    },
    /** Diagnostic-only membership check; never constructs or exposes player avatars. */
    isAvatarRoot(object) { for (const a of avatars.values()) if (a.root === object) return true; return false; },
    avatar(id = me.id) {
      const player = id === me.id ? me : world.players.get(id);
      if (!player) return null;
      return ensureAvatar(player).root;
    },
    /** A visibly labelled game-owned NPC using the same rig, not a joined player. */
    npcAvatar(options) {return createNpcAvatar(world,makeLabel,options);},
    /** Art direction for every standard body, without replacing their rig or identity. */
    setAvatarStyle(name) {
      const style=avatarStyleName(name);if(!style)return false;
      world.avatarStyle=style;
      for(const avatar of avatars.values())avatar.body.userData.setAvatarStyle?.(style);
      return true;
    },
    /** Optional visible finger skeleton on standard avatars; legacy bodies remain the default. */
    setAvatarHands(mode) {
      if(mode!=='classic'&&mode!=='articulated')return false;
      world.avatarHands=mode;
      for(const avatar of avatars.values())avatar.body.userData.setAvatarHands?.(mode);
      return true;
    },
    /** A visual grip pose, applied only when the standard articulated hands are enabled. */
    grip(side,pose,options={}) {
      if(!options||typeof options!=='object'||world.avatarHands!=='articulated')return false;
      const player=playerById(options.playerId??me.id);
      return player?ensureAvatar(player).body.userData.setGrip?.(side,pose,options)??false:false;
    },
    /** An optional, presentation-only world-space hand goal on a built-in avatar. */
    handTarget(side,target,options) {return avatarReach.set(side,target,options);},
    /** One move of the arms, seen by everyone: 'swing' | 'punch' | 'shoot' | 'throw' | 'use' | 'hit'. */
    action(name) {
      if (!ACTIONS.has(name)) return;
      me.action = [name, ((me.action?.[1] ?? 0) + 1) % 1000];
    },
    /** A joint of a player's body to hang things on: 'handR', 'head', 'chest'... Null for a body the game made. */
    bone(name, id = me.id) { return world.avatar(id)?.userData.bones?.[name] ?? null; },

    /** Runs fn(dt, world) every frame on every player, after things have moved. For looks only. */
    onFrame(fn) { frameHooks.push(fn); },

    thing(id, spec = {}) {
      id = String(id);
      return world.things.get(id) ?? addThing(id, spec);
    },
    removeThing(id) {
      const thing = world.things.get(String(id));
      if (!thing || !world.things.has(thing.id)) return;
      world.things.delete(thing.id);
      net.pending.delete(thing.id);
      net.typedPending.delete(thing.id);
      const used = [...uses].filter(([key]) => key === thing.id || key === thing.object);
      for (const [key] of used) uses.delete(key);
      if (thing.object) world.remove(thing.object);
      if (world.holding === thing.id) world.holding = null;
      return () => { // the editor's undo
        world.things.set(thing.id, thing);
        for (const [key, use] of used) uses.set(key, use);
        if (thing.object) world.add(thing.object);
      };
    },
    /**
     * The owner deleted this one in the world editor, but the game's code still names it. It leaves the room like any
     * removed thing, and only asking for it by name still answers, so `world.things.get(id).state` does not break a frame.
     */
    retireThing(id) {
      const thing = world.things.get(String(id));
      const back = world.removeThing(id);
      if (!back) return;
      const { hidden } = thing.state;
      thing.state.hidden = true;
      retired.set(thing.id, thing);
      return () => {
        retired.delete(thing.id);
        if (hidden === undefined) delete thing.state.hidden;
        else thing.state.hidden = hidden;
        back();
      };
    },
    act(id, action, data) {
      id = String(id);
      action = String(action);
      if (world.isHost) return handleAct(id, action, copy(data ?? null), me.id);
      if (world.hostId !== null) queueEvent({ t: 'event', name: '#act', data: [id, action, data ?? null], to: world.hostId });
    },
    interact(target, opts = {}) {
      const entry = { target, label: String(opts.label ?? 'Use').slice(0, 40), range: opts.range ?? 2.5, onUse: opts.onUse };
      uses.set(target, entry);
      return { remove: () => { if (uses.get(target) === entry) uses.delete(target); } };
    },
    carry(id) { world.act(id, '#pickup'); },
    throw(power) {
      if (world.holding === null) return;
      world.action('throw');
      const d = world.aimDir(new THREE.Vector3());
      world.act(world.holding, '#throw', { d: [d.x, d.y, d.z], p: power ?? null });
    },
    emote(name) {
      if (name !== null && !Object.hasOwn(EMOTES, name)) return;
      emoteLeft = name === null ? 0 : EMOTES[name];
      setEmote(me, name);
    },
  };
  const retired = new Map();
  world.things.get = (id) => Map.prototype.get.call(world.things, id) ?? retired.get(id);
  world.hud = createHud(world);
  const particles = createParticles(world);
  let shake = 0;
  let emoteLeft = 0;
  let echoing = false; // handling what another player asked for
  const frameHooks = [];
  const uses = new Map(); // object or thing id -> { target, label, range, onUse }

  function setEmote(player, name) {
    if (player.emote === name) return;
    player.emote = name;
    if (name !== null) emit('emote', { name }, player.id);
  }

  // ---- events ----
  function copy(v) {
    return v === null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v));
  }
  let depth = 0;
  function emit(name, data, from) {
    if (depth > 4) return; // a handler that sends the event it handles
    observeEvent(['welcome','join','leave','emote','room-observation'].includes(name)?name:'custom');
    depth++;
    for (const fn of handlers.get(name) ?? []) {
      try { fn(data, from); } catch (e) { report(e); }
    }
    depth--;
  }
  function report(e) {
    observeEvent('error');
    if (onError) onError(e);
    else throw e;
  }

  // ---- networking ----
  const clock = now ?? (() => world.time);
  const net = {
    queue: [], echoes: [], acts: new Map(), tokens: EVENT_BURST, refill: clock(), sends: [],
    stateAt: -1, stateSent: '', stateBeat: 0, sharedAt: -1, sharedSent: '', sharedBeat: 0,
    thingsAt: -1, refreshAt: 0, cursor: 0, refresh: 0,
    joiners: new Map(), // id -> thing ids still to send to a newcomer
    pending: new Map(), // thing states that arrived before this player registered the thing
    typedPending: new Map(), // complete typed state/revision received before registration
    warned: new Set(),
  };

  function warn(key, message) {
    if (net.warned.has(key)) return;
    net.warned.add(key);
    report(new Error(message));
  }
  function roomToSend() {
    const t = clock();
    while (net.sends.length && t - net.sends[0] >= 1) net.sends.shift();
    return net.sends.length < SEND_CAP;
  }

  function transmit(msg) {
    const size = bytes(JSON.stringify(msg));
    if (size > MAX_MSG) {
      warn(msg.t, `"${msg.t}" message is ${size} bytes, limit ${MAX_MSG}. Keep world.shared, me.data and event data small.`);
      return false;
    }
    net.sends.push(clock());
    transport(msg);
    return true;
  }
  function queueEvent(event) {
    if (!transport) return;
    // What another player's act() makes the host say waits behind the game's own events, so a flood of
    // acts cannot push those out of the queue.
    const queue = echoing ? net.echoes : net.queue;
    queue.push(event);
    if (queue.length > (echoing ? 20 : 60)) queue.shift();
    flushEvents();
  }
  function flushEvents() {
    const t = clock();
    net.tokens = Math.min(EVENT_BURST, net.tokens + Math.max(0, t - net.refill) * EVENTS_PER_SEC);
    net.refill = t;
    while ((net.queue.length || net.echoes.length) && net.tokens >= 1 && roomToSend()) {
      net.tokens--;
      transmit((net.queue.length ? net.queue : net.echoes).shift());
    }
  }

  /** Token bucket per player, so that one of them cannot make the host work without end. */
  function mayAct(from) {
    const t = clock();
    let b = net.acts.get(from);
    if (!b) net.acts.set(from, (b = { tokens: ACT_BURST, at: t }));
    b.tokens = Math.min(ACT_BURST, b.tokens + Math.max(0, t - b.at) * ACTS_PER_SEC);
    b.at = t;
    if (b.tokens < 1) return false;
    b.tokens--;
    return true;
  }

  // ---- thing replication (host -> everyone, only what changed, in chunks) ----
  function entryOf(id, skipUnchanged = false, targeted = false) {
    const thing = world.things.get(id);
    const state = thing ? thing.state : net.pending.get(id);
    if (!state) return null;
    if (thing?.fields) {
      // Snapshot bytes are bounded too, otherwise many small deltas could
      // build a state that guests can never repair or late-join into.
      const current = cleanTypedState(thing.fields, state);
      if (!current) return null;
      const json = JSON.stringify(current);
      const before = thing.typedSent;
      if (!targeted && skipUnchanged && json === thing.sent) return null;
      const rev = targeted ? before?.rev ?? 0 : (before?.rev ?? 0) + 1;
      const snap = typedSnapshot(id, thing.fields, targeted && before ? before.state : current, rev, thing.typedEpoch);
      const fullText = JSON.stringify(snap);
      if (bytes(fullText) + 1 > MAX_THING) {
        warn('thing ' + id, `typed thing "${id}" snapshot exceeds ${MAX_THING} bytes; use fewer or smaller fields.`);
        return null;
      }
      // A repair snapshot is periodic even for continuously changing things.
      // Targeted snapshots use exactly the last broadcast baseline, never a
      // newer unsent state that could make a subsequent patch ambiguous.
      const full = targeted || !before || clock() - thing.typedFullAt >= 1 || json === thing.sent;
      const delta = full ? fullText : JSON.stringify(typedDelta(id, before.state, current, rev, thing.typedEpoch));
      const isFull = full || bytes(delta) >= bytes(fullText);
      const text = isFull ? fullText : delta;
      return { thing, json, text, size: bytes(text) + 1, typed: { state: current, rev, full: isFull } };
    }
    const json = JSON.stringify(state, round);
    if (skipUnchanged && json === thing?.sent) return null;
    const text = `[${JSON.stringify(id)},${json}]`;
    const size = bytes(text) + 1;
    if (size > MAX_THING) {
      warn('thing ' + id, `thing "${id}" has ${size} bytes of state, limit ${MAX_THING}. Keep thing.state small.`);
      return null;
    }
    return { thing, json, text, size };
  }
  function sendThings() {
    const t = clock();
    if (t - net.thingsAt < THINGS_EVERY || !roomToSend()) return;
    // Rate-limit the scan itself, even when nothing changed and no packet goes out.
    net.thingsAt = t;
    const chunk = [];
    let used = 0;
    const add = (e) => {
      if (used + e.size > CHUNK) return false;
      used += e.size;
      chunk.push(e.text);
      return true;
    };
    let to;
    // a newcomer's snapshot takes every other turn, so the others keep moving meanwhile
    const joiner = net.joiners.entries().next().value;
    if (joiner && net.snapshotTurn !== false) {
      const [id, left] = joiner;
      while (left.length) {
        const e = entryOf(left[left.length - 1], false, true);
        if (e && !add(e)) break;
        left.pop();
      }
      if (!left.length) net.joiners.delete(id);
      to = id;
      net.snapshotTurn = false;
    } else {
      net.snapshotTurn = true;
      if (t - net.refreshAt >= 1) {
        net.refreshAt = t;
        net.refresh = REFRESH;
      }
      const ids = [...world.things.keys()];
      const start = net.cursor;
      for (let n = 0; n < ids.length; n++) {
        const i = (start + n) % ids.length;
        const e = entryOf(ids[i], net.refresh <= 0);
        if (!e) continue;
        const changed = e.json !== e.thing.sent;
        if (!add(e)) { net.cursor = i; break; } // the rest go first next time
        if (!changed) {
          net.refresh--;
          net.cursor = (i + 1) % ids.length; // so every still thing gets its turn
        }
        e.thing.sent = e.json;
        if (e.typed) {
          e.thing.typedSent = { state: e.typed.state, rev: e.typed.rev };
          if (e.typed.full) e.thing.typedFullAt = t;
        }
      }
    }
    if (!chunk.length) return;
    const msg = { t: 'event', name: '#things', data: JSON.parse(`[${chunk.join(',')}]`) };
    if (to !== undefined) msg.to = to;
    transmit(msg);
  }
  function takeThings(list) {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!Array.isArray(item) || typeof item[0] !== 'string') continue;
      const [id, state] = item;
      const thing = world.things.get(id);
      if (item.length === 3) {
        // A typed guest checks against its own declarations as well as the
        // server's codec. Never apply a partial snapshot or a gap.
        if (thing && !thing.fields || bytes(JSON.stringify(item)) + 1 > MAX_THING) continue;
        const previous = thing ? thing.typedReceived : net.typedPending.get(id);
        const next = applyTypedEntry(item, previous, thing?.fields);
        if (!next || bytes(JSON.stringify(typedSnapshot(id,next.compiled,next.state,next.rev,next.epoch))) + 1 > MAX_THING) continue;
        if (thing) {
          thing.typedReceived = next;
          assign(thing.state, next.state);
          feedTrack(thing);
        } else if (net.typedPending.has(id) || net.typedPending.size < MAX_PENDING) {
          net.pending.delete(id);
          net.typedPending.set(id, next);
        }
        continue;
      }
      if (item.length !== 2 || !plain(state) || thing?.fields || net.typedPending.has(id)) continue;
      // the engine does arithmetic on these: a host that sends anything else does not get to break a frame
      for (const k of ['x', 'y', 'z', 'yaw', 'vx', 'vy', 'vz']) if (Object.hasOwn(state, k) && !num(state[k])) delete state[k];
      if (thing) { assign(thing.state, state); feedTrack(thing); }
      else if (net.pending.has(id) || net.pending.size < MAX_PENDING) net.pending.set(id, state);
    }
  }
  // ---- what a guest draws between the host's messages (see remote-motion.js) ----
  function feedTrack(thing) {
    const { object: o, state: s, fed } = thing;
    if (!o || !thing.seen || s.hidden || (thing.spec.carry && s.by) || !(num(s.x) && num(s.z))) {
      thing.live = false;
      thing.fed = null;
      return;
    }
    // a thing that stands on the ground has no y of its own: its height is asked for as it is drawn
    const y = num(s.y) ? s.y : 0, yaw = num(s.yaw) ? s.yaw : 0;
    const moved = !fed || fed[0] !== s.x || fed[1] !== s.y || fed[2] !== s.z || fed[3] !== s.yaw;
    const track = (thing.track ??= createTrack({ interval: THINGS_EVERY }));
    // given a height, or losing it: the old heights in the track mean nothing
    if (fed && num(s.y) !== num(fed[1])) thing.live = false;
    if (!thing.live) {
      if (!moved) return;
      // start from where it is drawn (let go, or still until now), never from an old position
      track.reset(o.position.x, num(s.y) ? o.position.y : 0, o.position.z, o.rotation.y, clock() - THINGS_EVERY);
      thing.live = true;
    } else if (!moved && !track.moving) return;
    track.push(clock(), s.x, y, s.z, yaw);
    thing.fed = [s.x, s.y, s.z, s.yaw];
  }
  function replicate() {
    if (!transport) return;
    const t = clock();
    flushEvents();
    if (t - net.stateAt >= STATE_EVERY && roomToSend()) {
      net.stateAt = t;
      const r = (v) => Math.round(v * 100) / 100;
      const s = { p: [r(me.pos.x), r(me.pos.y), r(me.pos.z)], y: r(me.yaw), d: me.data };
      if (me.emote) s.e = me.emote;
      if (me.action) s.a = me.action;
      if (me.posture) s.m = me.posture;
      if (me.ride) s.r = me.ride;
      if (me.inside) s.i = me.inside;
      const json = JSON.stringify(s);
      if (json !== net.stateSent || t - net.stateBeat >= 1) {
        net.stateBeat = t;
        net.stateSent = json;
        transmit({ t: 'state', s });
      }
    }
    if (world.isHost && t - net.sharedAt >= SHARED_EVERY && roomToSend()) {
      net.sharedAt = t;
      const json = JSON.stringify(world.shared);
      if (json !== net.sharedSent || t - net.sharedBeat >= 2) {
        net.sharedBeat = t;
        net.sharedSent = json;
        transmit({ t: 'shared', s: world.shared });
      }
    }
    if (world.isHost) sendThings();
  }

  // keep the same object so references held by the game stay valid
  function assign(target, source) {
    for (const k of Object.keys(target)) if (!Object.hasOwn(source, k)) delete target[k];
    for (const k of Object.keys(source)) if (k !== '__proto__') target[k] = source[k];
  }

  function replaceShared(s) {
    if (plain(s)) assign(world.shared, s);
  }
  function applyState(p, s, snap) {
    if (!s || typeof s !== 'object') return;
    const fresh = snap || !p.seen;
    const placed = Array.isArray(s.p) && s.p.length === 3 && s.p.every(num);
    if (placed) {
      p.target.set(s.p[0], s.p[1], s.p[2]);
      if (fresh) p.pos.copy(p.target);
      p.seen = true;
    }
    if (num(s.y)) {
      p.targetYaw = s.y;
      if (snap) p.yaw = s.y;
    }
    if (p.seen && (placed || num(s.y))) {
      const { x, y, z } = p.target;
      if (fresh) p.track.reset(x, y, z, p.targetYaw, clock());
      else p.track.push(clock(), x, y, z, p.targetYaw);
    }
    if (s.d && typeof s.d === 'object') p.data = s.d;
    // only a string: hasOwn would turn anything else into a key, or throw trying
    if (Array.isArray(s.a) && ACTIONS.has(s.a[0]) && num(s.a[1])) p.action = [s.a[0], s.a[1]];
    p.posture = POSTURES.has(s.m) ? s.m : null;
    p.ride = rides.read(s.r);
    p.inside = typeof s.i === 'string' ? s.i.slice(0, 80) : null;
    setEmote(p, typeof s.e === 'string' && Object.hasOwn(EMOTES, s.e) ? s.e : null);
  }
  function addPlayer(info) {
    if (!info || typeof info.id !== 'string' || info.id === me.id) return null;
    const p = { id: info.id, name: (typeof info.name === 'string' ? info.name : 'Player').slice(0, 24), avatar: info.avatar, pos: new THREE.Vector3(), target: new THREE.Vector3(), yaw: 0, targetYaw: 0, data: {}, emote: null, seen: false, track: createTrack({ interval: STATE_EVERY }) };
    world.players.set(p.id, p);
    applyState(p, info.state, true);
    return p;
  }
  function setHost(id) {
    world.hostId = id;
    world.isHost = id === me.id;
    net.sharedSent = '';
    net.joiners.clear();
    // a new host sends everything it knows, so all copies agree with it
    for (const thing of world.things.values()) {
      thing.sent = null;
      thing.typedSent = thing.typedReceived = null;
      thing.typedFullAt = -Infinity;
      if (thing.fields) thing.typedEpoch = newTypedEpoch();
    }
    net.typedPending.clear();
  }

  world.wallet = createWallet(onWallet, (w) => emit('wallet', w, me.id));
  world.data = createPublicData(onPublicData);

  // ---- saves, achievements and the kept world ----
  const cloneData = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
  let saved = cloneData(player?.save);
  const awarded = new Set();
  let keepNext = null;
  let keepAt = 0;
  world.save = {
    get: () => cloneData(saved),
    /** Remembered for this player in this game, up to 16 KB of plain data. */
    set(value) {
      const text = JSON.stringify(value ?? null);
      if (bytes(text) > 16 * 1024) throw new Error('world.save.set: a save is at most 16 KB');
      saved = JSON.parse(text);
      onSave?.(cloneData(saved));
    },
  };
  /** Stage a fresh local save without notifying the persistent parent keeper.
   * Only a later normal save.set() from the activated game is published. */
  world.restoreHandoffSave = (value) => {
    const text = JSON.stringify(value ?? null);
    if (bytes(text) > 16 * 1024) throw new Error('Handoff save is too large');
    saved = JSON.parse(text);
  };
  world.award = (id, title) => {
    if (awarded.has(id)) return;
    awarded.add(id);
    onAward?.(String(id), String(title ?? id));
  };
  world.kept = null;
  /** The host's snapshot of the world, which outlives the room. Up to 6 KB. */
  world.keep = (value) => {
    if (!world.isHost) return;
    const text = JSON.stringify(value ?? null);
    if (bytes(text) > 6 * 1024) throw new Error('world.keep: a kept world is at most 6 KB');
    world.kept = JSON.parse(text);
    keepNext = { s: world.kept };
  };

  // ---- latency and where players were ----
  const trail = new Map(); // id -> [[time, x, y, z]], the last second
  let pingAt = 0;
  let observeAt = -Infinity, observation = null;
  let competitiveAt=-Infinity, competitiveStatus=null;
  const competitiveSend=(msg)=>{
    const t=clock();
    if(!transport||world.spectating||!world.hostId||t-competitiveAt<.15||!roomToSend())return false;
    competitiveAt=t;return transmit({t:"competitive",...msg});
  };
  world.spectating = false;
  // a watcher who has just arrived has their camera aimed at a player, unless they already steer it
  let framing = false;
  let steered = false;
  world.net = {
    ping: 0, // round trip to the server, in seconds
    /** Server-observed connection facts only; no game score or reward proof. */
    get observation() { return observation; },
    competitive: {
      choices: COMPETITIVE_CHOICES,
      get status() { return copy(competitiveStatus); },
      join: () => competitiveSend({action:'join'}),
      leave: () => competitiveSend({action:'leave'}),
      choose: value => competitiveStatus?.status==='round' && COMPETITIVE_CHOICES.includes(value)
        ? competitiveSend({action:'choose',match:competitiveStatus.match,round:competitiveStatus.round,choice:value}) : false,
    },
    observeRoom() {
      const t = clock();
      if (!transport || world.spectating || !world.hostId || t-observeAt < OBSERVE_EVERY_MS/1000 || !roomToSend()) return false;
      observeAt = t;
      return transmit({t:'room-observe'});
    },
    /** Where a player was `ago` seconds back, for judging a shot the way the shooter saw it. */
    positionAt(id, ago = 0) {
      const list = trail.get(id);
      if (!list?.length) return null;
      const t = world.time - clamp(Number(ago) || 0, 0, 1);
      let i = list.length - 1;
      while (i > 0 && list[i - 1][0] >= t) i--;
      return new THREE.Vector3(list[i][1], list[i][2], list[i][3]);
    },
  };
  function track() {
    for (const p of [me, ...world.players.values()]) {
      let list = trail.get(p.id);
      if (!list) trail.set(p.id, (list = []));
      list.push([world.time, p.pos.x, p.pos.y, p.pos.z]);
      while (list.length > 1 && list[0][0] < world.time - 1.1) list.shift();
    }
  }

  world.receive = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'kept':
        world.kept = msg.s ?? null;
        break;
      case 'competitive-status': {
        const parsed=!world.spectating&&parseCompetitiveStatus(msg,me.id);
        if(parsed){competitiveStatus=parsed;emit('competitive-status',copy(parsed),'server');}
        break;
      }
      case 'room-observation': {
        const parsed = !world.spectating && parseRoomObservation(msg,me.id);
        if (parsed) { observation = parsed; emit('room-observation', parsed, 'server'); }
        break;
      }
      case 'pong':
        if (Number.isFinite(msg.c)) world.net.ping = clamp(clock() - msg.c, 0, 10);
        break;
      case 'welcome': {
        world.spectating = msg.watching === true;
        observeAt = -Infinity; observation = null;
        competitiveAt=-Infinity; competitiveStatus=null;
        if (!world.spectating) steered = false;
        framing = world.spectating && !steered;
        world.kept = msg.kept ?? null;
        dropAvatar(me.id);
        trail.clear();
        avatarReach.rekey(me.id,String(msg.id));
        me.id = String(msg.id);
        for (const id of [...world.players.keys()]) removePlayer(id);
        // one bad player must not stop the host, the shared state and everyone else from arriving
        for (const info of Array.isArray(msg.players) ? msg.players : []) {
          try { addPlayer(info); } catch (e) { report(e); }
        }
        net.pending.clear();
        net.typedPending.clear();
        setHost(msg.hostId);
        if (!world.isHost) for (const thing of world.things.values()) thing.seen = false;
        if (msg.shared && typeof msg.shared === 'object') replaceShared(msg.shared);
        net.stateSent = '';
        emit('welcome', { id: me.id }, me.id);
        break;
      }
      case 'join': {
        const p = addPlayer(msg.player);
        if (p) {
          net.stateSent = net.sharedSent = '';
          if (world.isHost) net.joiners.set(p.id, [...world.things.keys(), ...net.pending.keys()].reverse());
          emit('join', { id: p.id, name: p.name }, p.id);
        }
        break;
      }
      case 'leave': {
        const p = world.players.get(msg.id);
        net.joiners.delete(msg.id);
        net.acts.delete(msg.id);
        if (p) {
          emit('leave', { id: p.id, name: p.name }, p.id);
          removePlayer(p.id);
        }
        break;
      }
      case 'host': setHost(msg.hostId); break;
      case 'state': {
        const p = world.players.get(msg.id);
        if (p) applyState(p, msg.s, false);
        break;
      }
      case 'shared': if (!world.isHost) replaceShared(msg.s); break;
      case 'event':
        // join/leave/welcome are raised by the engine; players cannot forge them
        if (typeof msg.name !== 'string' || msg.from === me.id) break;
        if (msg.name === '#things') {
          if (!world.isHost && msg.from === world.hostId) takeThings(msg.data);
        } else if (msg.name === '#act') {
          const d = msg.data;
          if (world.isHost && Array.isArray(d) && typeof d[0] === 'string' && typeof d[1] === 'string' && mayAct(msg.from)) {
            echoing = true;
            try { handleAct(d[0], d[1], d[2], msg.from); } finally { echoing = false; }
          }
        } else if (!msg.name.startsWith('#') && !['join', 'leave', 'welcome', 'emote', 'room-observation', 'competitive-status'].includes(msg.name)) {
          emit(msg.name, msg.data, msg.from);
        }
        break;
    }
  };

  // ---- shared things ----
  const box3 = new THREE.Box3();
  const spot = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const turned = new THREE.Quaternion();

  function addThing(id, spec) {
    const fields = spec.fields === undefined ? null : compileFields(spec.fields);
    if (spec.fields !== undefined && (!fields || !validTypedId(id))) throw new TypeError('world.thing: invalid typed field schema or id');
    const state = fields ? typedState(fields, spec.state ?? {}) : copy(spec.state ?? {});
    let object = null;
    try { object = spec.make?.(world) ?? null; } catch (e) { report(e); }
    if (object && !object.parent) scene.add(object);
    const thing = { id, object, state, spec, sent: null, seen: false, track: null, fed: null, live: false, lift: 0, radius: 0.5, home: null,
      fields, typedSent: null, typedReceived: null, typedFullAt: -Infinity, typedEpoch: fields ? newTypedEpoch() : null };
    if (object) {
      if (spec.carry) {
        object.updateWorldMatrix(true, true);
        box3.setFromObject(object);
        if (!box3.isEmpty()) {
          thing.lift = Math.max(0, object.position.y - box3.min.y);
          thing.radius = spec.carry.radius ?? Math.max(0.15, (box3.max.x - box3.min.x) / 2);
        }
      }
      state.x ??= object.position.x;
      state.z ??= object.position.z;
      state.yaw ??= object.rotation.y;
      if (!spec.carry) {
        // remember how far above the ground it was made (a bird, a cloud)
        const g = world.groundAt(object.position.x, object.position.z);
        const lift = object.position.y - g;
        thing.lift = num(lift) && Math.abs(lift) > 0.01 ? lift : 0;
      }
    }
    if (spec.carry) {
      state.x ??= 0;
      state.z ??= 0;
      state.y ??= floorUnder(state.x, state.z, Infinity) + thing.lift;
      state.vx ??= 0;
      state.vy ??= 0;
      state.vz ??= 0;
      state.by ??= '';
      thing.home = [state.x, state.y, state.z];
      uses.set(id, { target: id, label: spec.carry.label ?? 'Pick up', range: spec.carry.range ?? 1.8, onUse: () => world.carry(id), free: () => !thing.state.by });
    }
    world.things.set(id, thing);
    const early = net.pending.get(id);
    if (early) {
      net.pending.delete(id);
      if (!fields) assign(state, early);
    }
    const typedEarly = net.typedPending.get(id);
    if (typedEarly) {
      net.typedPending.delete(id);
      if (fields && typedEarly.compiled.key === fields.key) {
        thing.typedReceived = typedEarly;
        assign(state, typedEarly.state);
      }
    }
    drawThing(thing, 0);
    return thing;
  }

  const playerById = (id) => (id === me.id ? me : world.players.get(id));

  function floorUnder(x, z, below) {
    let floor = world.groundAt(x, z);
    for (const box of boxesNear(x,z)) {
      if (x > box.min.x && x < box.max.x && z > box.min.z && z < box.max.z && box.max.y <= below && box.max.y > floor) floor = box.max.y;
    }
    return floor;
  }

  function hands(player, thing, out) {
    return out.set(player.pos.x, player.pos.y + CARRY_HEIGHT + thing.lift, player.pos.z);
  }
  const carrying = (id) => [...world.things.values()].some((t) => t.spec.carry && t.state.by === id);

  function physics(thing, dt) {
    const s = thing.state;
    const r = thing.radius;
    if (s.by) {
      const holder = playerById(s.by);
      if (holder) {
        hands(holder, thing, spot);
        s.x = spot.x; s.y = spot.y; s.z = spot.z;
        s.vx = s.vy = s.vz = 0;
        return;
      }
      s.by = '';
    }
    const bounce = thing.spec.carry.bounce ?? 0.7;
    s.vy -= 18 * dt;
    for (const [pos, vel] of [['x', 'vx'], ['z', 'vz']]) {
      s[pos] += s[vel] * dt;
      visitMovingBoxes(s,r,box=>{
        const bottom = s.y - thing.lift;
        if (bottom >= box.max.y - 0.05 || bottom + r * 2 <= box.min.y) return;
        if (s.x + r <= box.min.x || s.x - r >= box.max.x || s.z + r <= box.min.z || s.z - r >= box.max.z) return;
        const low = s[pos] < (box.min[pos] + box.max[pos]) / 2;
        s[pos] = low ? box.min[pos] - r : box.max[pos] + r;
        s[vel] = (low ? -1 : 1) * Math.abs(s[vel]) * bounce;
      });
    }
    const before = s.y - thing.lift;
    s.y += s.vy * dt;
    const floor = floorUnder(s.x, s.z, before + 0.3) + thing.lift;
    if (s.y <= floor) {
      s.y = floor;
      s.vy = s.vy < -2.5 ? -s.vy * bounce : 0;
      // roll down hills, and slow down
      const gx = world.groundAt(s.x + 0.2, s.z) - world.groundAt(s.x - 0.2, s.z);
      const gz = world.groundAt(s.x, s.z + 0.2) - world.groundAt(s.x, s.z - 0.2);
      if (num(gx) && num(gz)) { s.vx -= gx * 12 * dt; s.vz -= gz * 12 * dt; }
      const drag = Math.exp(-dt * 1.4);
      s.vx *= drag;
      s.vz *= drag;
      if (Math.hypot(s.vx, s.vz) < 0.15) s.vx = s.vz = 0;
    }
    // walking into it kicks it
    for (const p of [me, ...world.players.values()]) {
      const dx = s.x - p.pos.x, dz = s.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d >= r + RADIUS || s.y - thing.lift > p.pos.y + 1.2 || s.y + r < p.pos.y) continue;
      const nx = d > 1e-4 ? dx / d : -Math.sin(p.yaw);
      const nz = d > 1e-4 ? dz / d : -Math.cos(p.yaw);
      if (s.vx * nx + s.vz * nz > 4) continue;
      s.vx = nx * 6;
      s.vz = nz * 6;
      s.vy = 3.5;
    }
    if (s.y < -30 || !num(s.x + s.y + s.z)) {
      [s.x, s.y, s.z] = thing.home;
      s.vx = s.vy = s.vz = 0;
    }
  }

  function handleAct(id, action, data, from) {
    const thing = world.things.get(id);
    const player = playerById(from);
    if (!thing || !player || retired.has(id)) return;
    const s = thing.state;
    try {
      if (action === '#pickup') {
        if (!thing.spec.carry || s.by) return;
        if ([...world.things.values()].some((t) => t.state.by === from)) return;
        if (Math.hypot(s.x - player.pos.x, s.y - player.pos.y, s.z - player.pos.z) > 6) return;
        s.by = from;
      } else if (action === '#throw') {
        if (!thing.spec.carry || s.by !== from) return;
        let d = data?.d;
        if (!Array.isArray(d) || d.length !== 3 || !d.every(num)) d = [-Math.sin(player.yaw), 0, -Math.cos(player.yaw)];
        const len = Math.hypot(...d) || 1;
        const power = clamp(num(data?.p) ? data.p : thing.spec.carry.power ?? 11, 0, 30);
        hands(player, thing, spot);
        s.x = spot.x; s.y = spot.y; s.z = spot.z;
        s.vx = (d[0] / len) * power;
        s.vy = (d[1] / len) * power + 4;
        s.vz = (d[2] / len) * power;
        s.by = '';
      } else thing.spec.onAct?.(thing, action, data, from, world);
    } catch (e) { report(e); }
  }

  const drawn = { x: 0, y: 0, z: 0, yaw: 0 }; // scratch for remote-motion samples

  /** Puts the thing's object where its state says, smoothly for everyone but the host. */
  function drawThing(thing, dt) {
    const { object: o, state: s } = thing;
    if (!o) return;
    o.visible = !s.hidden && (world.interest?.thingVisible(thing) ?? true);
    const holder = thing.spec.carry && s.by ? playerById(s.by) : null;
    if (!holder && !(num(s.x) && num(s.z))) return;
    if (holder) hands(holder, thing, spot);
    else {
      let y = num(s.y) ? s.y : world.groundAt(s.x, s.z) + thing.lift;
      if (!num(y)) y = o.position.y;
      spot.set(s.x, y, s.z);
    }
    let follow = false;
    if (holder || world.isHost || !thing.seen || s.hidden) {
      thing.live = false;
      thing.fed = null;
    } else if (thing.live) {
      const f = thing.fed;
      // a game that moves a guest's thing itself gets the plain easing until the host speaks again
      if (f[0] !== s.x || f[1] !== s.y || f[2] !== s.z || f[3] !== s.yaw) thing.live = false;
      else follow = thing.track.sample(clock(), drawn);
    }
    if (follow) {
      let y = num(s.y) ? drawn.y : world.groundAt(drawn.x, drawn.z) + thing.lift;
      if (!num(y)) y = o.position.y;
      spot.set(drawn.x, y, drawn.z);
    }
    const snap = follow || holder || world.isHost || !thing.seen || o.position.distanceToSquared(spot) > 64;
    const k = snap ? 1 : 1 - Math.exp(-dt * 12);
    const fromX = o.position.x, fromZ = o.position.z;
    o.position.lerp(spot, k);
    thing.seen = dt > 0;
    // round things roll: a kit ball has a `skin` centred inside it, other round meshes are centred themselves
    const ball = thing.spec.carry ? o.userData.skin ?? (thing.lift > thing.radius * 0.7 ? o : null) : null;
    if (ball) {
      const dx = o.position.x - fromX, dz = o.position.z - fromZ;
      const d = Math.hypot(dx, dz);
      if (holder || d <= 1e-4 || d >= 2) return;
      axis.set(dz / d, 0, -dx / d);
      if (ball !== o) axis.applyQuaternion(turned.copy(o.quaternion).invert());
      ball.rotateOnWorldAxis(axis, d / thing.radius);
    } else if (num(s.yaw)) {
      const yaw = follow ? drawn.yaw : s.yaw;
      o.rotation.y += Math.atan2(Math.sin(yaw - o.rotation.y), Math.cos(yaw - o.rotation.y)) * k;
    }
  }

  function updateThings(dt) {
    world.holding = null;
    for (const thing of world.things.values()) {
      if (world.isHost) {
        try {
          if (thing.spec.carry) physics(thing, dt);
          thing.spec.update?.(thing, dt, world);
        } catch (e) { report(e); }
      }
      try { drawThing(thing, dt); } catch (e) { report(e); }
      if (thing.spec.carry && thing.state.by === me.id) world.holding = thing.id;
      try { thing.spec.draw?.(thing, dt, world); } catch (e) { report(e); }
      // Only explicitly decorative things are presentation-filtered; never skip host ticks or callbacks.
      if(thing.object && world.interest && !world.interest.thingVisible(thing))thing.object.visible=false;
    }
    for (const fn of frameHooks) {
      try { fn(dt, world); } catch (e) { report(e); }
    }
  }

  // ---- prompts ----
  function reach(entry) {
    let object = entry.target;
    if (typeof object === 'string') {
      const thing = world.things.get(object);
      if (!thing || thing.state.hidden || (entry.free && !entry.free())) return Infinity;
      object = thing.object;
    }
    if (!object?.isObject3D || !object.parent || !object.visible) return Infinity;
    object.updateWorldMatrix(true, true);
    box3.setFromObject(object);
    if (box3.isEmpty()) {
      object.getWorldPosition(spot);
      box3.min.copy(spot);
      box3.max.copy(spot);
    }
    if (me.pos.y > box3.max.y + 2 || me.pos.y + HEIGHT < box3.min.y - 1) return Infinity;
    return Math.hypot(Math.max(box3.min.x - me.pos.x, 0, me.pos.x - box3.max.x), Math.max(box3.min.z - me.pos.z, 0, me.pos.z - box3.max.z));
  }
  function prompts() {
    let best = null;
    let near = Infinity;
    if (world.holding === null && !me.from) {
      for (const entry of uses.values()) {
        const d = reach(entry);
        if (d <= entry.range && d < near) { near = d; best = entry; }
      }
    }
    const label = me.from ? 'Get off' : world.holding !== null ? 'Throw' : best?.label;
    if (label === undefined) world.prompt = null;
    else if (world.prompt?.label !== label) world.prompt = { label, code: 'KeyE' };
    if (!input.pressed('KeyE')) return;
    if (me.from) return rides.getOff();
    if (world.holding !== null) return world.throw();
    if (!best) return;
    const target = typeof best.target === 'string' ? world.things.get(best.target) : best.target;
    observeEvent('interaction');
    try { best.onUse?.(world, target); } catch (e) { report(e); }
  }

  // ---- emotes ----
  function emotes(dt) {
    if (world.controller.emotes !== false) {
      EMOTE_KEYS.forEach((name, i) => { if (input.pressed('Digit' + (i + 1))) world.emote(name); });
    }
    if (me.emote === null) return;
    emoteLeft -= dt;
    // walking off or jumping ends it
    if (emoteLeft <= 0 || input.move.x || input.move.z || !me.onGround) world.emote(null);
  }

  // ---- avatars ----
  function ensureAvatar(player) {
    let a = avatars.get(player.id);
    if (a && a.factory === world.avatarFactory) {
      a.body.userData.setAvatarStyle?.(world.avatarStyle);
      a.body.userData.setAvatarHands?.(world.avatarHands);
      return a;
    }
    if (a) dropAvatar(player.id);
    const root = new THREE.Group();
    let body = null;
    if (world.avatarFactory) {
      try { body = world.avatarFactory(player); } catch (e) { report(e); }
    }
    body ??= world.kit.avatar(player); // the same player always looks the same
    const pose = new THREE.Group(); // emotes and bounce move this, never the game's own body
    pose.add(body);
    root.add(pose);
    if (player !== me && makeLabel) {
      const label = makeLabel(player.name);
      label.position.y = 2.45;
      root.add(label);
      root.userData.label = label;
      label.userData.y = label.position.y;
    }
    const { rig = null, limbs, bones } = body.userData;
    Object.assign(root.userData, { limbs, bones });
    root.position.copy(player.pos);
    root.userData.avatar = true;
    scene.add(root);
    a = { root, pose, body, rig, did: player.action?.[1], air: 0, wait: 0, frame: avatars.size, factory: world.avatarFactory, phase: 0, last: player.pos.clone(), speed: 0, emote: null, t: 0, vy: 0, squash: 0 };
    avatars.set(player.id, a);
    return a;
  }
  function dropAvatar(id) {
    const a = avatars.get(id);
    if (a) { a.root.removeFromParent(); a.rig?.dispose(); }
    avatars.delete(id);
  }
  function removePlayer(id) {
    world.players.delete(id);
    trail.delete(id);
    dropAvatar(id);
    avatarReach.drop(id);
  }
  function animateAvatar(player, dt, visible) {
    const a = ensureAvatar(player);
    a.root.visible = visible && (world.interest?.avatarVisible(player) ?? true);
    a.root.position.copy(player.pos);
    a.root.rotation.y = player.yaw;
    if (player !== me) {
      // someone standing between you and your camera would fill the screen with their name and back
      const near = Math.hypot(player.pos.x - camera.position.x, player.pos.z - camera.position.z);
      if (near < 1.5) a.root.visible = false;
    }
    const held = carrying(player.id);
    const label = a.root.userData.label;
    if (label) {
      label.visible = Math.hypot(player.pos.x - camera.position.x, player.pos.z - camera.position.z) > 2.5;
      label.position.y = label.userData.y + (held ? 1.3 : 0); // above what they carry
    }
    const moved = Math.hypot(player.pos.x - a.last.x, player.pos.z - a.last.z) / Math.max(dt, 1e-4);
    const vy = (player.pos.y - a.last.y) / Math.max(dt, 1e-4);
    const landed = a.vy < -5 && vy > -1;
    if (landed) a.squash = 1;
    const alongX = player.pos.x - a.last.x, alongZ = player.pos.z - a.last.z;
    a.vy = vy;
    a.last.copy(player.pos);
    a.speed += (Math.min(moved, 12) - a.speed) * Math.min(1, dt * 10);
    a.phase += dt * a.speed * 1.7;

    if (a.emote !== player.emote) { a.emote = player.emote; a.t = 0; }
    a.t += dt;
    if (aboard(player, a, dt) || mount(player, a, dt, { alongX, alongZ })) return;
    if (a.rig) return moveBody(player, a, dt, { vy, landed, alongX, alongZ, held });
    a.squash = Math.max(0, a.squash - dt * 5);
    const t = a.t;
    const run = Math.min(1, a.speed / 6);
    let y = Math.abs(Math.sin(a.phase)) * run * 0.09, turn = 0;
    if (a.emote === 'dance') { y = Math.abs(Math.sin(t * 8)) * 0.25; turn = Math.sin(t * 4) * 0.9; }
    else if (a.emote === 'cheer') y = Math.abs(Math.sin(t * 9)) * 0.4;
    else if (a.emote === 'sit') y = -0.36; // hips just above the grass
    // sitting legs rise or fall with the ground in front, so they never sink into a slope
    let sit = 1.62;
    if (a.emote === 'sit') {
      const ahead = world.groundAt(player.pos.x - Math.sin(player.yaw) * 0.55, player.pos.z - Math.cos(player.yaw) * 0.55);
      const rise = ahead - world.groundAt(player.pos.x, player.pos.z);
      if (num(rise)) sit = clamp(sit + Math.atan(rise / 0.55), 1.2, 2.3);
    }
    a.pose.position.y = y;
    a.pose.rotation.y = turn;
    const squash = 1 - Math.sin(a.squash * Math.PI) * 0.18;
    a.pose.scale.set(2 - squash, squash, 2 - squash);

    const limbs = a.body.userData.limbs;
    if (!limbs) return;
    const swing = Math.sin(a.phase) * run * 0.9;
    for (const l of limbs) {
      let leg = swing * l.side, armX = -swing * l.side * 0.8, armZ = 0.12;
      if (a.emote === 'wave' && l.side > 0) armZ = 2.5 + Math.sin(t * 12) * 0.35;
      else if (a.emote === 'dance') armZ = 1.6 + Math.sin(t * 8 + l.side) * 0.8;
      else if (a.emote === 'cheer') armZ = 2.6 + Math.sin(t * 9) * 0.2;
      else if (a.emote === 'sit') { leg = sit; armX = 0.3; armZ = 0.55; }
      if (held) { armX = 0; armZ = 2.75; }
      l.leg.rotation.x = leg;
      // sitting legs splay, so they show on both sides of the body from behind
      l.leg.rotation.z = a.emote === 'sit' ? l.side * 0.6 : 0;
      l.arm.rotation.x = armX;
      l.arm.rotation.z = l.side * armZ;
    }
  }

  /** The driver of a physics car sits in it, tumbling with it. */
  function aboard(player, a, dt) {
    const car = player.inside === '#' ? world.controller.target : player.inside && world.things.get(player.inside)?.object;
    const seat = car?.userData?.ride;
    if (!seat) {
      if (a.inCar) { a.inCar = false; a.root.rotation.set(0, player.yaw, 0); }
      return false;
    }
    a.inCar = true;
    car.getWorldPosition(a.root.position);
    car.getWorldQuaternion(a.root.quaternion);
    a.rig?.update(dt, {}, { ride: { pose: seat.pose, seat: seat.seat }, steer: seat.steer ?? 0 });
    return true;
  }
  /** Puts the player on what they ride, body and all. */
  function mount(player, a, dt, { alongX, alongZ }) {
    // driving with nothing to drive: they get a car
    const own = a.factory === null && a.root.children.length === (a.root.userData.label ? 2 : 1);
    const auto = player === me && world.controller.mode === 'vehicle' && !player.ride && own;
    if (auto) world.ride('car');
    const key = player.ride?.join() ?? '';
    if (key !== (a.rideKey ?? '')) {
      a.rideKey = key;
      if (a.on) a.pose.remove(a.on.group);
      a.on = null;
      a.pose.rotation.set(0, 0, 0);
      a.pose.position.set(0, 0, 0);
      a.body.position.y = 0;
      if (player.ride) {
        try { a.on = rides.build(...player.ride); a.pose.add(a.on.group); } catch (e) { report(e); }
      }
      a.lastYaw = player.yaw;
      a.steer = 0;
      if (a.root.userData.label) a.root.userData.label.userData.y = 2.45 + (a.on ? Math.max(0, a.on.def.seat[1] - 0.5) : 0);
    }
    if (!a.on || !a.root.visible) return !!a.on;
    const { def } = a.on, sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
    const forward = -(alongX * sin + alongZ * cos) >= 0 ? a.speedOn ?? 0 : -(a.speedOn ?? 0);
    const real = Math.min(60, Math.hypot(alongX, alongZ) / Math.max(dt, 1e-4));
    a.speedOn = (a.speedOn ?? 0) + (real - (a.speedOn ?? 0)) * Math.min(1, dt * 10);
    const turned = Math.atan2(Math.sin(player.yaw - a.lastYaw), Math.cos(player.yaw - a.lastYaw)) / Math.max(dt, 1e-4);
    a.lastYaw = player.yaw;
    const goal = clamp(-turned / 1.6, -1, 1);
    a.steer += (goal - a.steer) * Math.min(1, dt * 8);
    // it lies along the land, or level on water and in the air
    const g = (f, s) => world.groundAt(player.pos.x - sin * f + cos * s, player.pos.z - cos * f - sin * s);
    let pitch = 0, roll = 0;
    if (Math.abs(player.pos.y - g(0, 0)) < 0.15) {
      const p = Math.atan((g(0.6, 0) - g(-0.6, 0)) / 1.2), r = Math.atan((g(0, 0.4) - g(0, -0.4)) / 0.8);
      if (num(p)) pitch = clamp(p, -0.7, 0.7);
      if (num(r)) roll = clamp(r, -0.6, 0.6);
    } else if (def.fly || a.vy < 0) pitch = clamp(a.vy * (def.fly ? 0.05 : 0.02), -0.5, 0.5);
    const lean = -a.steer * (def.lean ?? 0) * Math.min(1, a.speedOn / 5);
    const k = 1 - Math.exp(-dt * 10);
    a.pose.rotation.x += (pitch - a.pose.rotation.x) * k;
    a.pose.rotation.z += (roll + lean - a.pose.rotation.z) * k;
    a.pose.position.y = (def.float ?? 0) * Math.sin(world.time * 3);
    rides.animate(a.on, dt, forward, a.steer);
    if (a.rig) {
      if (player.action && player.action[1] !== a.did) { a.did = player.action[1]; if (player.action[0] !== 'land') a.rig.play(player.action[0]); }
      a.rig.update(dt, {}, { ride: { pose: def.pose, seat: def.seat, pace: def.pose === 'bike' ? clamp(forward / 5, -1.6, 1.6) : 1 }, steer: a.steer, over: a.emote === 'wave' ? 'wave' : null });
    } else a.body.position.y = def.seat[1];
    return true;
  }
  /** Picks the animation from what the player is doing. */
  function moveBody(player, a, dt, { vy, landed, alongX, alongZ, held }) {
    const { rig } = a;
    if (player.action && player.action[1] !== a.did) {
      a.did = player.action[1];
      rig.play(player.action[0]);
    }
    // far away bodies move in fewer, bigger steps
    a.wait += dt;
    const far = a.root.position.distanceToSquared(camera.position);
    const every = far > 6400 ? 6 : far > 1600 ? 3 : 1;
    if (landed && a.speed < 2) rig.play('land');
    // only the owner knows for sure whether they stand on something; for others it shows in their height
    const off = player === me ? !me.onGround : Math.abs(vy) > 1.5 && player.pos.y > world.groundAt(player.pos.x, player.pos.z) + 0.25;
    a.air = off ? a.air + dt : 0;
    if ((a.frame = (a.frame + 1) % every) || !a.root.visible) return;
    const o = { speed: a.speed, grounded: !off, footIK: far <= 1600, handIK: far <= 1600, over: held ? 'carry' : null };
    if(o.handIK)o.handTargets=avatarReach.get(player.id);
    let wanted;
    if (a.emote === 'wave') { wanted = gaitOf(0); o.over = 'wave'; }
    else if (a.emote === 'sit') {
      wanted = { sit: 1 };
      // the legs lie along the land in front
      const ahead = world.groundAt(player.pos.x - Math.sin(player.yaw) * 0.55, player.pos.z - Math.cos(player.yaw) * 0.55);
      const rise = ahead - world.groundAt(player.pos.x, player.pos.z);
      if (num(rise)) o.slope = clamp(Math.atan(rise / 0.55), -0.5, 0.6);
    } else if (a.emote) wanted = { [a.emote]: 1 };
    else if (player.posture) {
      wanted = { [player.posture]: 1 };
      o.pace = player.posture === 'climb' ? clamp(vy / 2.4, -1.5, 1.5) : player.posture === 'swim' ? 0.45 + Math.min(1, a.speed / 5) * 0.75 : 1;
    } else if (a.air > 0.09) wanted = { [vy > 0.5 ? 'rise' : 'fall']: 1 };
    else {
      wanted = gaitOf(a.speed);
      if (a.speed > 0.4 && alongX ** 2 + alongZ ** 2 > 1e-9) {
        // sideways and backwards: the hips turn to the feet, no further than a body can
        let turn = Math.atan2(-alongX, -alongZ) - player.yaw;
        turn = Math.atan2(Math.sin(turn), Math.cos(turn));
        o.backward = Math.abs(turn) > 1.75;
        if (o.backward) turn -= Math.sign(turn) * Math.PI;
        a.turn = (a.turn ?? 0) + (clamp(turn, -1.2, 1.2) - (a.turn ?? 0)) * Math.min(1, a.wait * 10);
      }
      else a.turn = (a.turn ?? 0) * Math.exp(-a.wait * 10);
      if (Math.abs(a.turn) > 0.02) o.dir = a.turn;
    }
    rig.update(a.wait, wanted, o);
    a.wait = 0;
  }

  // ---- movement ----
  function overlaps(box, x, z) {
    return x + RADIUS > box.min.x && x - RADIUS < box.max.x && z + RADIUS > box.min.z && z - RADIUS < box.max.z;
  }
  function pushOut(axis) {
    visitMovingBoxes(me.pos,RADIUS,box=>{
      if (!overlaps(box, me.pos.x, me.pos.z)) return;
      if (me.pos.y >= box.max.y - 1e-3 || me.pos.y + HEIGHT <= box.min.y) return;
      if (box.max.y - me.pos.y <= STEP_UP && me.vel.y <= 0.01) {
        me.pos.y = box.max.y;
        return;
      }
      const lo = box.min[axis];
      const hi = box.max[axis];
      me.pos[axis] = me.pos[axis] < (lo + hi) / 2 ? lo - RADIUS : hi + RADIUS;
      me.vel[axis] = 0;
    });
  }
  function supportAt(prevY) {
    let support = world.groundAt(me.pos.x, me.pos.z);
    for (const box of boxesNear(me.pos.x,me.pos.z,RADIUS)) {
      if (overlaps(box, me.pos.x, me.pos.z) && box.max.y <= prevY + STEP_UP && box.max.y > support) support = box.max.y;
    }
    return support;
  }
  // ground that rises more than a step in one stride is a cliff, not a hill
  function walk(axis, h) {
    const before = me.pos[axis];
    const low = world.groundAt(me.pos.x, me.pos.z);
    me.pos[axis] += me.vel[axis] * h;
    world.largeWorld?.constrain(me.pos,me.vel,RADIUS);
    const high = world.groundAt(me.pos.x, me.pos.z);
    if (high - me.pos.y > STEP_UP && high - low > Math.max(STEP_UP, Math.abs(me.pos[axis] - before) * 2.5)) {
      me.pos[axis] = before;
      me.vel[axis] = 0;
    }
  }
  // a jump pressed a moment late (just off an edge) or early (just before landing) still happens
  const jumping = { late: -1, early: -1, pos: new THREE.Vector3(), vy: 0, mode: '', body: null, ride: null, from: null, releases: 0 };
  function forgetJump() {
    jumping.late = jumping.early = -1;
  }
  function jump(c) {
    me.vel.y = c.jump;
    me.onGround = false;
    forgetJump(); // a press is used once
    observeEvent('jump');
    world.sound('jump');
  }
  function move(dt) {
    const c = world.controller;
    // a camera that follows a physics car means its driver is inside it
    const car = c.mode === 'follow' && c.target?.userData?.ride ? c.target : null;
    me.inside = car ? [...world.things.values()].find((t) => t.object === car)?.id ?? '#' : null;
    if (car) { car.getWorldPosition(me.pos); me.yaw = car.rotation.y; me.vel.set(0, 0, 0); return forgetJump(); }
    if (c.mode === 'none' || controls.move(dt)) return forgetJump();
    const { x, z } = input.move;
    let dx = x, dz = z;
    const steered = controls.steer(x, z);
    if (steered) [dx, dz] = steered;
    else if (c.mode !== 'top') {
      const sin = Math.sin(me.yaw), cos = Math.cos(me.yaw);
      dx = x * cos + z * sin;
      dz = -x * sin + z * cos;
    } else if (x || z) {
      me.yaw = Math.atan2(-x, -z);
    }
    // since the last step: teleported, pushed upwards (a game's own double jump), another body or ride, or paused
    const disturbed = me.pos.distanceToSquared(jumping.pos) > 0.25 || me.vel.y > jumping.vy + 0.01 || (me.vel.y > 0 && me.vel.y !== jumping.vy)
      || !(c.jump > 0) || c.mode !== jumping.mode || world.avatarFactory !== jumping.body || me.ride !== jumping.ride || me.from !== jumping.from
      || input.releases !== jumping.releases;
    if (disturbed) forgetJump();
    const blend = Math.min(1, dt * (me.onGround ? 12 : 2.5));
    me.vel.x += (dx * c.speed - me.vel.x) * blend;
    me.vel.z += (dz * c.speed - me.vel.z) * blend;
    jumping.late -= dt;
    jumping.early -= dt;
    const tap = input.pressed('Space');
    if (me.onGround) {
      if (c.jump > 0 && (tap || input.down('Space') || jumping.early > -1e-6) && me.vel.y <= 0.01) jump(c);
    } else if (tap && c.jump > 0) {
      if (jumping.late > -1e-6 && me.vel.y <= 0) jump(c);
      else jumping.early = EARLY_JUMP;
    }
    const stood = me.onGround;
    me.vel.y = Math.max(-60, me.vel.y - c.gravity * dt);

    const far = Math.max(Math.abs(me.vel.x), Math.abs(me.vel.y), Math.abs(me.vel.z)) * dt;
    const n = clamp(Math.ceil(far / 0.25), 1, 12);
    const h = dt / n;
    let grounded = false;
    for (let i = 0; i < n; i++) {
      walk('x', h);
      pushOut('x');
      walk('z', h);
      pushOut('z');
      const prevY = me.pos.y;
      me.pos.y += me.vel.y * h;
      if (me.vel.y > 0) {
        for (const box of boxesNear(me.pos.x,me.pos.z,RADIUS)) {
          if (overlaps(box, me.pos.x, me.pos.z) && prevY + HEIGHT <= box.min.y + 1e-3 && me.pos.y + HEIGHT > box.min.y) {
            me.pos.y = box.min.y - HEIGHT;
            me.vel.y = 0;
          }
        }
      }
      const support = supportAt(prevY);
      grounded = false;
      // the second test keeps the player glued to ground that slopes downward
      const snap = Math.max(0.25, Math.hypot(me.vel.x, me.vel.z) * h * 2);
      if (me.vel.y <= 0 && (me.pos.y <= support || (me.onGround && me.pos.y - support < snap))) {
        me.pos.y = support;
        me.vel.y = 0;
        grounded = true;
      }
    }
    me.onGround = grounded;
    // only walking off counts as being late: not a jump, a throw (too fast) or the game moving you
    const pace = Math.hypot(me.vel.x, me.vel.z);
    if (grounded) jumping.late = -1;
    else if (stood && !disturbed && me.vel.y <= 0 && pace > 0.5 && pace <= c.speed * 1.1) jumping.late = LATE_JUMP;
    if (me.pos.y < -40) { // fell off the world
      const { x, z } = world.spawnPoint ?? { x: 0, z: 0 };
      me.pos.set(x, Math.max(world.spawnPoint ? -30 : 0, world.groundAt(x, z)) + 2, z);
      me.vel.set(0, 0, 0);
      forgetJump();
    }
    jumping.pos.copy(me.pos);
    jumping.vy = me.vel.y;
    jumping.mode = c.mode;
    jumping.body = world.avatarFactory;
    jumping.ride = me.ride;
    jumping.from = me.from;
    jumping.releases = input.releases;
  }

  // ---- edge markers ----
  const seenAt = new THREE.Vector3();
  /** Where on the screen edge (-1..1) to point at something out of view, or null if it is in view. */
  function offScreen(point, always = false) {
    camera.updateMatrixWorld();
    seenAt.copy(point).applyMatrix4(camera.matrixWorldInverse);
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const front = seenAt.z < -0.1;
    const depth = front ? -seenAt.z : 1;
    let x = seenAt.x / (depth * tan * camera.aspect);
    let y = seenAt.y / (depth * tan);
    if (!always && front && Math.abs(x) <= 1 && Math.abs(y) <= 1) return null;
    if (!front) {
      // behind you: point to the side it is on, low on the screen
      x = seenAt.x;
      y = -Math.max(Math.abs(seenAt.x) * 0.6, 1);
    }
    const k = 1 / Math.max(Math.abs(x), Math.abs(y), 1e-6);
    return { x: x * k, y: y * k };
  }
  /** Is any part of a body standing at `pos` on screen, out to `edge` (1 is the very edge)? */
  function bodyInView(pos, edge) {
    camera.updateMatrixWorld();
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    for (const up of FRIEND_PARTS) {
      seenAt.copy(pos);
      seenAt.y += up;
      seenAt.applyMatrix4(camera.matrixWorldInverse);
      const high = -seenAt.z * tan; // half the height of the view at that depth
      if (seenAt.z < -0.1 && Math.abs(seenAt.y) <= high * edge && Math.abs(seenAt.x) - FRIEND_HALF <= high * camera.aspect * edge) return true;
    }
    return false;
  }
  const pointed = new WeakSet(); // friends with an arrow now; forgotten with the player when they leave
  const middle = new THREE.Vector3();
  function friendArrow(player, near) {
    let at = null;
    if (!near) at = offScreen(player.pos);
    // an arrow that is up stays until they are a little way inside, so it does not flicker at the edge
    else if (!bodyInView(player.pos, pointed.has(player) ? 0.94 : 1)) {
      middle.copy(player.pos).y += 0.9;
      at = offScreen(middle, true);
    }
    if (at) pointed.add(player);
    else pointed.delete(player);
    return at;
  }
  function mark() {
    world.markers = [];
    if (world.controller.markers === false || world.controller.mode === 'none') return;
    // a watcher has no body in the game: what is far is what is far from their camera
    const from = world.spectating ? camera.position : me.pos;
    const far = (p) => Math.hypot(p.x - from.x, p.z - from.z);
    const add = (list, kind, limit, nearest = MARK_FAR) => {
      for (const { id, label, pos, player } of list.filter((m) => far(m.pos) > nearest).sort((a, b) => far(a.pos) - far(b.pos))) {
        const at = player ? friendArrow(player, far(pos) < MARK_FAR) : offScreen(pos);
        if (at && limit-- > 0) world.markers.push({ id, kind, label, ...at });
      }
    };
    if (world.controller.avatars !== false) {
      // an upright phone sees little to the sides, so a friend is lost from much nearer there
      const nearest = world.spectating ? -1 : camera.aspect < 1 ? 2 : 5;
      for (const p of world.players.values()) if (far(p.pos) <= nearest) pointed.delete(p);
      add([...world.players.values()].filter((p) => p.seen).map((p) => ({ id: p.id, label: p.name, pos: p.pos, player: p })), 'friend', 6, nearest);
    }
    const balls = [...world.things.values()].filter((t) => t.spec.carry && t.object?.visible && !t.state.by);
    add(balls.map((t) => ({ id: t.id, label: '', pos: t.object.position })), 'thing', 2);
  }

  // ---- camera ----
  const eye = new THREE.Vector3();
  const want = new THREE.Vector3();
  const back = new THREE.Vector3();
  const hit = new THREE.Vector3();
  const ray = new THREE.Ray();
  const nearBox = new THREE.Box3();
  let camMode = '';
  const followed = new THREE.Vector3();
  function placeCamera(dt) {
    const c = world.controller;
    if (controls.camera(dt)) {
      // one of the extra modes, or a cinematic
    } else if (c.mode === 'first') {
      camera.position.set(me.pos.x, Math.max(me.pos.y + EYE, world.groundAt(me.pos.x, me.pos.z) + 0.3), me.pos.z);
      camera.rotation.set(me.pitch, me.yaw, 0, 'YXZ');
    } else if (c.mode === 'third') {
      eye.set(me.pos.x + Math.cos(me.yaw) * c.shoulder, me.pos.y + 2.1, me.pos.z - Math.sin(me.yaw) * c.shoulder);
      world.aimDir(back).negate();
      ray.origin.copy(eye);
      ray.direction.copy(back);
      let dist = c.distance;
      // a hill between the player and the camera pulls the camera in
      for (let i = 1; i <= 12; i++) {
        const d = (c.distance * i) / 12;
        want.copy(eye).addScaledVector(back, d);
        const g = world.groundAt(want.x, want.z);
        // shallow dips are fixed by lifting the camera below; only real hills shorten the view
        if (g - want.y > 1.2) { dist = Math.max(1.2, d - c.distance / 12); break; }
      }
      const cameraBoxes=largeSpatial()?.querySegment(eye.x,eye.z,eye.x+back.x*c.distance,eye.z+back.z*c.distance,.4) ?? solids;
      for (const [mesh, solid] of cameraBoxes) {
        if (mesh.userData.camera === false) continue; // small props
        // a little margin so a wall beside the camera does not fill the screen
        if (nearBox.copy(solid).expandByScalar(0.4).containsPoint(eye)) nearBox.copy(solid);
        if (ray.intersectBox(nearBox, hit)) dist = Math.min(dist, Math.max(0.8, hit.distanceTo(eye) - 0.3));
      }
      want.copy(eye).addScaledVector(back, dist);
      const floor = world.groundAt(want.x, want.z) + 0.35;
      if (want.y < floor) want.y = floor;
      camera.position.copy(want);
      camera.rotation.set(me.pitch, me.yaw, 0, 'YXZ');
    } else if (c.mode === 'top') {
      if (camMode !== 'top') followed.copy(me.pos);
      followed.lerp(me.pos, Math.min(1, dt * 8));
      camera.position.set(followed.x, followed.y + c.height, followed.z + c.height * 0.6);
      camera.position.y = Math.max(camera.position.y, world.groundAt(camera.position.x, camera.position.z) + 1);
      camera.lookAt(followed);
    }
    camMode = c.mode;
  }

  const shakeOffset = new THREE.Vector3();

  /** A hidden candidate may have issued setup events/saves. None may leak
   * on activation. Keep fresh inbound room data and regenerate replication
   * from the candidate's restored state instead. */
  world.resetHandoffReplication = ({ restoreSave = false } = {}) => {
    motionDriver.clearCamera();
    net.queue.length = 0;
    net.echoes.length = 0;
    net.acts.clear();
    net.sends.length = 0;
    net.tokens = EVENT_BURST;
    net.refill = clock();
    net.stateAt = net.sharedAt = net.thingsAt = -1;
    net.stateSent = net.sharedSent = '';
    net.stateBeat = net.sharedBeat = 0;
    net.cursor = net.refreshAt = net.refresh = 0;
    for (const thing of world.things.values()) {
      thing.sent = null;
      thing.typedSent = null;
      thing.typedFullAt = -Infinity;
      if (thing.fields) thing.typedEpoch = newTypedEpoch();
    }
    keepNext = null;
    keepAt = pingAt = 0;
    awarded.clear(); // hidden setup awards were never published
    if (restoreSave) saved = cloneData(player?.save);
    world.sounds.length = 0;
    shake = 0;
    shakeOffset.set(0, 0, 0);
  };

  /** Project state visually without advancing simulation, processing inputs,
   * executing game updates, running physics or emitting any network messages. */
  world.projectHandoffVisuals = ({ preserveCamera = false } = {}) => {
    motionDriver.clearCamera();
    world.holding = null;
    for (const thing of world.things.values()) {
      thing.seen = false;
      drawThing(thing, 0);
      if (thing.spec.carry && thing.state.by === me.id) world.holding = thing.id;
    }
    world.destruction?.project();
    shake = 0;
    shakeOffset.set(0, 0, 0);
    world.largeWorld?.constrain(me.pos,me.vel,RADIUS);
    world.largeWorld?.update(me.pos);
    if (!preserveCamera) placeCamera(0);
    world.interiorLighting.step(0);
    world.lighting.step(0);world.atmospherics.step();world.decals?.update(0);
    const c = world.controller;
    const showAll = c.avatars !== false;
    const project = (p, visible) => {
      const a = ensureAvatar(p);
      a.last.copy(p.pos);
      a.root.visible = visible;
      a.root.position.copy(p.pos);
      a.root.rotation.y = p.yaw;
      // A ride that was explicitly restored needs its visible model, but do
      // not manufacture an automatic car merely by drawing this preview.
      if (p !== me || c.mode !== 'vehicle' || p.ride) animateAvatar(p, 0, visible);
    };
    project(me, showAll && !world.spectating && c.mode !== 'first' && c.mode !== 'none');
    for (const p of world.players.values()) project(p, showAll && p.seen);
    if (world.skyMesh) world.skyMesh.position.copy(camera.position);
    camera.updateMatrixWorld();
  };

  Object.defineProperty(world, 'timing', { value: null, writable: true }); // the profiler, while it is on
  world.step = (game, rawDt) => {
    const dt = clamp(Number(rawDt) || 0, 0, MAX_DT), { timing } = world;
    world.time += dt;
    world.frame++;
    timing?.lap('movement');
    camera.position.sub(shakeOffset);
    shakeOffset.set(0, 0, 0);
    motionDriver.beforeStep();

    const c = world.controller;
    if (world.spectating) c.mode = 'spectator';
    if (LOOKING.has(c.mode)) {
      const k = 0.0025 * c.sensitivity;
      me.yaw -= input.mouse.dx * k;
      me.pitch = clamp(me.pitch - input.mouse.dy * k, -1.35, 1.2);
    }
    input.readMove();
    if (world.spectating && (input.mouse.dx || input.mouse.dy || input.move.x || input.move.z
      || ['Space', 'ShiftLeft', 'ShiftRight'].some((k) => input.down(k) || input.pressed(k)))) {
      steered = true;
      framing = false;
    }

    const t = clock();
    for (const p of world.players.values()) {
      if (!p.track.sample(t, drawn)) continue;
      p.pos.set(drawn.x, drawn.y, drawn.z);
      p.yaw += Math.atan2(Math.sin(drawn.yaw - p.yaw), Math.cos(drawn.yaw - p.yaw));
    }

    // a box is measured again only when its mesh moves (and now and then, for parts inside it)
    let n = world.frame;
    for (const [mesh, box] of solids) {
      mesh.updateWorldMatrix(true, false);
      if (++n % 30 && box.at.equals(mesh.matrixWorld)) continue;
      mesh.updateWorldMatrix(false, true);
      box.setFromObject(mesh);
      box.at.copy(mesh.matrixWorld);
      largeSpatial()?.set(mesh,box);
    }
    world.largeWorld?.prepare(me.pos);
    move(dt);
    world.largeWorld?.constrain(me.pos,me.vel,RADIUS);
    emotes(dt);

    try {
      stepCore(dt);
      world.mods.step(dt);
      timing?.lap('animation');
      stepAnim(dt);
      timing?.lap('characters');
      stepAi(dt);
      stepMenu();
      timing?.lap('game code');
      game.update?.(world, dt);
      timing?.lap('physics');
      world.physics?.step(dt);
      timing?.lap('things');
      updateThings(dt);
      prompts();
    } finally {
      // runs even when update throws, so a broken game still shows and accepts input
      timing?.lap('camera and effects');
      world.largeWorld?.constrain(me.pos,me.vel,RADIUS);
      world.largeWorld?.update(me.pos);
      // once per welcome, and not in a game that took the camera out of 'spectator'
      if (framing && world.spectating && c.mode === 'spectator') {
        const first = [...world.players.values()].find((p) => p.seen);
        if (first && controls.frameUp(first.pos, me.yaw)) framing = false;
      }
      placeCamera(dt);
      motionDriver.afterStep(dt);
      if (shake > 0.001) {
        // asked for less motion on this device: the shake runs its course, but the picture stays still
        const drawnShake = world.graphics?.reducedMotion ? 0 : shake;
        shakeOffset.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(drawnShake);
        camera.position.add(shakeOffset);
        shake *= Math.exp(-dt * 7);
      }
      world.interiorLighting.step(dt);
      world.lighting.step(dt);world.atmospherics.step();world.decals?.update(dt);
      mark();
      me.posture = controls.posture();
      if (world.skyMesh) world.skyMesh.position.copy(camera.position);
      const showAll = c.avatars !== false;
      animateAvatar(me, dt, showAll && !world.spectating && c.mode !== 'first' && c.mode !== 'none');
      for (const p of world.players.values()) animateAvatar(p, dt, showAll && p.seen);
      particles.update(dt);
      const toasts = world.hud.toasts;
      while (toasts.length && toasts[0].until <= world.time) toasts.shift();
      track();
      if (transport && clock() >= pingAt && roomToSend()) {
        pingAt = clock() + 3;
        transmit({ t: 'ping', c: clock() });
      }
      if (keepNext && transport && clock() >= keepAt && roomToSend()) {
        keepAt = clock() + 2;
        transmit({ t: 'keep', s: keepNext.s });
        keepNext = null;
      }
      if (!world.spectating) replicate();
      input.endFrame();
    }
  };

  // menus, the mini map and the leaderboard sit on the HUD
  let menu = null; // { items, onPick }
  const MENU_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB'];
  world.hud.menu = (title, items = [], onPick) => {
    world.hud.clear('menu');
    for (const key of MENU_KEYS) world.hud.clear(key);
    menu = title == null ? null : { items: items.slice(0, MENU_KEYS.length), onPick };
    if (!menu) return;
    const lines = menu.items.map((item, i) => `${MENU_KEYS[i].slice(3)}: ${item}`);
    world.hud.text('menu', [title, ...lines].join('\n'), 'center');
    menu.items.forEach((item, i) => world.hud.button(MENU_KEYS[i], String(item).slice(0, 12)));
  };
  function stepMenu() {
    if (!menu) return;
    const i = menu.items.findIndex((_, n) => input.pressed(MENU_KEYS[n]));
    if (i < 0) return;
    const { items, onPick } = menu;
    world.hud.menu(null);
    onPick?.(i, items[i]);
  }
  /** points: [{ x, z, color }] in world units; you are the middle, north (-z) is up. Call it again to update. */
  world.hud.map = (points = [], { radius = 40, pos = 'top-right' } = {}) => {
    const near = (v) => Math.round(clamp(v / radius, -1, 1) * 100) / 100;
    const dots = points.slice(0, 100).map((p) => [near(p.x - me.pos.x), near(p.z - me.pos.z), String(p.color ?? '#fff')]);
    world.hud.items.set('map', { type: 'map', pos, dots, yaw: Math.round(me.yaw * 10) / 10 });
  };
  /** scores: { name: points } or [[name, points]]; best first. */
  world.hud.board = (title, scores, { pos = 'top-right', top = 5 } = {}) => {
    const list = (Array.isArray(scores) ? [...scores] : Object.entries(scores ?? {})).sort((a, b) => b[1] - a[1]).slice(0, top);
    world.hud.text('board', [title, ...list.map(([name, score], i) => `${i + 1}. ${name}  ${score}`)].join('\n'), pos);
  };

  world.surfaces = createSurfaces(world);
  world.lighting = createLightingRig(world);
  world.atmospherics = createAtmospherics(world);
  world.decals = createDecals(world);
  // All premium visual systems own and release only their local resources.
  world.disposeVisualExtensions = () => {
    try { world.decals?.dispose(); } finally {
      try { world.atmospherics.dispose(); } finally {
        try { world.lighting.dispose(); } finally {
          try { world.destruction?.dispose(); } finally {
            try { world.ai?.disposeNpcSocieties?.(); } finally {
              try { world.motion?.dispose(); } finally { try { world.levelcraft?.dispose(); } finally { world.props?.dispose(); } }
            }
          }
        }
      }
    }
  };
  world.materials = createMaterials(world);
  world.interiorLighting = createInteriorLighting(world);
  world.kit = createKit(world);
  world.destruction = installDestruction(world, report);

  world.props = createPremiumAssets(world);
  world.levelcraft = createLevelcraft(world);
  const motionDriver = installMotion(world);
  world.ui = createGameUI(world);
  const stepCore = installCore(world, report);
  world.mods = createGenreMods(world, report);
  world.fx = createFx(world);
  world.art = createArt(world);
  world.play = createPlay(world);
  const stepAi = installWorldAi(world);
  avatarReach = createAvatarReach(world);
  const stepAnim = installAnim(world);
  installAudio(world);
  installAssets(world);
  installForge(world);
  installCuratedAssets(world);
  world.facility = createFacilityKit(world);
  world.building = createBuildingKit(world);
  world.nature = createNatureKit(world);
  world.largeWorld = createLargeWorld(world);
  world.interest = createLargeWorldInterest(world);
  const rides = installRides(world);
  const controls = installControls(world, { walk, pushOut, clamp, handling: rides.handling });
  return world;
}

/** Advance one frame. Call game.setup(world) once before the first step. */
export function step(world, game, dt) {
  world.step(game, dt);
}
