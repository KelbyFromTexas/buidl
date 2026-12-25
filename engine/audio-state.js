// Local-only audio requests and spatial parameters. No DOM or Web Audio here.
import { isAsset } from './assets.js';

export const TUNES = {
  happy: { bpm: 120, lead: [72, null, 76, 79, 76, null, 74, null, 72, 74, 76, null, 79, null, null, null], bass: [48, null, null, null, 53, null, null, null, 55, null, null, null, 48, null, null, null] },
  calm: { bpm: 72, lead: [69, null, null, 72, null, null, 76, null, 74, null, null, 72, null, null, null, null], bass: [45, null, null, null, null, null, null, null, 41, null, null, null, null, null, null, null] },
  battle: { bpm: 150, lead: [64, 64, 67, 64, 70, null, 69, 67, 64, 64, 67, 64, 62, null, 63, null], bass: [40, null, 40, 40, null, 40, null, 40, 38, null, 38, 38, null, 39, null, 39] },
  mystery: { bpm: 88, lead: [69, null, 72, null, 75, null, null, 74, null, null, 68, null, 69, null, null, null], bass: [33, null, null, null, null, null, 39, null, null, null, null, null, 32, null, null, null] },
};

const clamp = (v, lo, hi, fallback) => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
export const soundAsset = (name) => isAsset(name) && /\.(?:mp3|ogg|wav)$/.test(name);
export const MAX_LOOPS = 16;
export const MAX_VOICES = 32;
const EFFECTS = new Set(['hit','jump','coin','boom','win','lose']);
const vector = (v) => {
  const a = Array.isArray(v) ? v.slice(0, 3) : [v?.x, v?.y, v?.z];
  return a.length === 3 && a.every(Number.isFinite) ? a : null;
};

export function installAudio(world) {
  const { THREE, camera, scene } = world;
  const local = new THREE.Vector3();
  const point = new THREE.Vector3();
  let nextId = 1, lastMusicKey = '';
  const loops = new Map();
  world.music = null;
  world.volume = { master: 1, music: 0.5, sfx: 1 };
  const settings = { propagation: false, maxDelay: 1, speed: 343 };
  // Only explicit local handles live here. They are never replicated or persisted.
  const snapshots = [];
  const ducking = { level: 1, until: 0, attack: 0.05, release: 0.3, serial: 0 };
  function resolve(s) {
    if (s.follow != null) {
      const o = typeof s.follow === 'string' ? world.things.get(s.follow)?.object : s.follow;
      if (!o?.isObject3D) return null;
      // Avoid a dangling source continuing to play after its thing is removed.
      let root = o;
      while (root.parent && root !== scene) root = root.parent;
      if (root !== scene) return null;
      o.getWorldPosition(point);
    } else if (s.at) point.fromArray(s.at);
    else return { pan: 0, gain: s.level, position: null, distance: 0, delay: 0 };
    camera.updateWorldMatrix(true, false);
    local.copy(point).applyMatrix4(camera.matrixWorldInverse);
    const d = local.length();
    if (!Number.isFinite(d)) return null;
    const near = Math.min(4, s.range * 0.2);
    return { pan: clamp(local.x / Math.max(1,d),-1,1,0),
      gain: s.level * clamp(1 - (d - near) / (s.range - near),0,1,0),
      position: local.toArray(), distance: d,
      delay: (s.propagation ?? settings.propagation) ? Math.min(settings.maxDelay,d/settings.speed) : 0 };
  }
  function play(name, options = {}) {
    if (!options || typeof options !== 'object') return null;
    if (!EFFECTS.has(name) && !soundAsset(name)) return null;
    const loop = options.loop === true;
    if (loop && (!soundAsset(name) || loops.size >= MAX_LOOPS)) return null;
    if (!loop && world.sounds.length >= 16) return null;
    const follow = typeof options.follow === 'string' || options.follow?.isObject3D ? options.follow : null;
    const at = vector(options.at);
    if ((options.follow != null && !follow) || (options.at != null && !at)) return null;
    const request = { id: nextId++, name, at, follow, loop,
      range: clamp(options.range, 1, 10000, 50), level: clamp(options.gain,0,1,1),
      propagation: typeof options.delay === 'boolean' ? options.delay : null, stopped: false };
    // Preserve existing pan/gain diagnostics for single stationary effects.
    Object.assign(request, resolve(request) ?? {});
    if (loop) loops.set(request.id, request);
    else world.sounds.push(request);
    return Object.freeze({ id: request.id, stop() { request.stopped = true; loops.delete(request.id); } });
  }
  const copyNotes = (value) => Array.isArray(value) ? value.slice(0,256).map(n => Number.isFinite(n) && n >= 0 && n <= 127 ? n : null) : [];
  world.audio = {
    play,
    music(tune, options = {}) {
      const fade = options?.fade ?? 0;
      const spec = typeof tune === 'string' ? (Object.hasOwn(TUNES,tune) ? TUNES[tune] : null) : tune;
      const next = soundAsset(tune) ? { asset:tune } : spec && typeof spec === 'object'
        ? { bpm:clamp(Number(spec.bpm),40,240,100), lead:copyNotes(spec.lead), bass:copyNotes(spec.bass) } : null;
      const key = JSON.stringify(next);
      if (world.music && key === lastMusicKey) return;
      lastMusicKey = key;
      world.music = next;
      world.musicFade = clamp(fade,0,10,0);
    },
    crossfade(tune, seconds = 1) { world.audio.music(tune, { fade: seconds }); },
    volume(kind, value) {
      if (Object.hasOwn(world.volume,kind)) world.volume[kind] = clamp(Number(value),0,1,0);
    },
    configure(options = {}) {
      options ??= {};
      if (typeof options.propagation === 'boolean') settings.propagation = options.propagation;
      settings.maxDelay = clamp(options.maxDelay,0,2,settings.maxDelay);
      settings.speed = clamp(options.speed,100,1000,settings.speed);
      return { ...settings };
    },
    duck({ level = 0.3, seconds = 0.5, attack = 0.05, release = 0.3 } = {}) {
      // Local gameplay time; never replicated. Repeat requests extend the latest duck.
      Object.assign(ducking, { level:clamp(level,0,1,0.3), until:world.time + clamp(seconds,0,60,0.5),
        attack:clamp(attack,0,2,0.05), release:clamp(release,0,5,0.3), serial:ducking.serial+1 });
    },
    list() { return snapshots.map(s => ({ ...s })); },
  };
  // Internal bridge shared with the browser audio owner. Nothing is serialized.
  world.audioLocal = { resolve, loops, ducking, publish(items) { snapshots.splice(0,snapshots.length,...items); } };
}
