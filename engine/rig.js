// Skinning and animation for people and the genie. The bodies are in engine/bodies, made by tools/bake-body.mjs.
// No DOM needed: runs in Node tests too.
// Bodies face -z and hang straight down at rest, so for a limb +x swings forward, an elbow bends with +x,
// a knee with -x, and `side * z` lifts it outward. A clip is a function of 0..1, baked once into a table of
// joint rotations: hands and feet may be given as places to reach, and the joints are solved while baking.
import { locomotionBlend, strideFrequency, matchLocomotionPhase, createFootPlacement } from './locomotion.js';
import { createHandPlacement } from './avatar-reach.js';

const TAU = Math.PI * 2, RAD = Math.PI / 180;
const SIDES = [['L', -1], ['R', 1]];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wave = (t, shift = 0) => Math.sin((t + shift) * TAU);
const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
/** Eased values between [time, value] pairs. */
const keys = (t, ...list) => {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    if (t <= list[i][0]) return list[i - 1][1] + (list[i][1] - list[i - 1][1]) * smooth(list[i - 1][0], list[i][0], t);
  }
  return list[list.length - 1][1];
};

/** Reads a body made by tools/bake-body.mjs: geometry, resting skeleton, and the movements that came with it. */
export function readBody(THREE, data, hull) {
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const as = (Type, text) => new Type(bytes(text).buffer);
  const geometry = new THREE.BufferGeometry();
  const packed = as(Uint16Array, data.position), position = new Float32Array(packed.length);
  for (let i = 0; i < packed.length; i++) position[i] = data.min[i % 3] + (packed[i] / 65535) * data.span[i % 3];
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(as(Int8Array, data.normal), (v) => v / 127), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from(as(Uint16Array, data.uv), (v) => v / 65535), 2));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(bytes(data.bone), 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(Float32Array.from(bytes(data.weight), (v) => v / 255), 4));
  geometry.setAttribute('onormal', new THREE.BufferAttribute(hull(geometry), 3));
  geometry.setIndex(new THREE.BufferAttribute(as(Uint16Array, data.index), 1));
  // the mesh is stored in the pose it was drawn in: each bone's inverse also straightens its part
  const inverses = Object.values(data.bind).map(([x, y, z, ...q]) => new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(...q)).multiply(new THREE.Matrix4().makeTranslation(-x, -y, -z)));
  const n = inverses.length, own = {};
  for (const [name, c] of Object.entries(data.clips)) {
    const q = as(Int16Array, c.q), at = as(Int16Array, c.at), table = new Float32Array(c.frames * (n * 4 + 3));
    for (let f = 0; f < c.frames; f++) {
      const row = f * (n * 4 + 3);
      for (let i = 0; i < n * 4; i++) table[row + i] = q[f * n * 4 + i] / 32767;
      for (let i = 0; i < 3; i++) table[row + n * 4 + i] = at[f * 3 + i] / 8192;
    }
    own[name] = { table, rows: c.frames, n, seconds: c.seconds, loop: true, once: false, upper: c.upper };
  }
  return { geometry, inverses, shape: data.shape, own, baked: new Map() };
}

// ---------------------------------------------------------------- clips
// { hips, spine, chest, ... : [x, y, z] degrees; at: [x, y, z] moves the hips;
//   hands / feet: { L: [x, y, z, pitch?, yaw?], R } where they must be; face: yaw of knees and toes }
const both = (fn) => Object.fromEntries(SIDES.map(([n, s]) => [n, fn(s)]));
const arms = (fn) => Object.assign({}, ...SIDES.map(([n, s]) => {
  const [x = 0, z = 10, elbow = 12, y = 0] = fn(s);
  return { [`arm${n}`]: [x, s * y, s * z], [`fore${n}`]: [elbow, 0, 0] };
}));
const PLANTED = both((s) => [s * 0.15, 0.09, s * 0.015, 0, s * -10]);

/** One leg of a gait: on the ground it slides straight back, then swings through. */
function stride(t, reach, stance, lift, x) {
  t -= Math.floor(t);
  if (t < stance) {
    const k = t / stance;
    const heel = smooth(0.62, 1, k);
    return [x, 0.09 + heel * 0.075, reach * (2 * k - 1), 16 * (1 - smooth(0, 0.2, k)) - heel * 38, 0];
  }
  const k = (t - stance) / (1 - stance);
  return [x, 0.09 + 0.075 * (1 - k) ** 2 + Math.sin(k * Math.PI) * lift, reach * Math.cos(k * Math.PI), keys(k, [0, -38], [0.35, -48], [0.8, 14], [1, 16]), 0];
}

const HUMAN = {
  idle: { seconds: 3.4, at: (t) => ({
    at: [0.006 * wave(t), -0.016 + 0.007 * wave(t, 0.1), 0], hips: [0, 0, 1.2 * wave(t)], spine: [0.8 * wave(t, 0.1), 0, -1.4 * wave(t)],
    chest: [1.6 * wave(t, 0.1), 0, 0], head: [-1.5 * wave(t), 4 * wave(t, 0.3), 1.6 * wave(t, 0.2)], ...arms((s) => [2 + 3 * wave(t, s * 0.05), 11 + 2 * wave(t, 0.1), 16 + 3 * wave(t)]), feet: PLANTED }) },
  walk: { seconds: 0.8, at: (t) => ({
    at: [0.014 * wave(t), -0.045 + 0.014 * Math.cos((t - 0.3) * 2 * TAU), 0], hips: [-3, -7 * Math.cos(t * TAU), 3 * wave(t)],
    spine: [-1, 5 * Math.cos(t * TAU), -3 * wave(t)], chest: [0, 8 * Math.cos(t * TAU), 0], head: [2, -6 * Math.cos(t * TAU), 0],
    ...arms((s) => [30 * s * Math.cos((t + 0.03) * TAU), 9, 24 + 12 * s * Math.cos(t * TAU)]),
    feet: { L: stride(t, 0.23, 0.58, 0.09, -0.115), R: stride(t + 0.5, 0.23, 0.58, 0.09, 0.115) } }) },
  run: { seconds: 0.4, at: (t) => ({
    at: [0, -0.06 + 0.055 * Math.cos((t - 0.42) * 2 * TAU), 0], hips: [-9, -13 * Math.cos(t * TAU), 4 * wave(t)],
    spine: [-5, 8 * Math.cos(t * TAU), -3 * wave(t)], chest: [-3, 14 * Math.cos(t * TAU), 0], head: [13, -9 * Math.cos(t * TAU), 0],
    ...arms((s) => [6 + 52 * s * Math.cos((t + 0.03) * TAU), 14, 82 + 22 * s * Math.cos(t * TAU)]),
    feet: { L: stride(t, 0.33, 0.4, 0.27, -0.09), R: stride(t + 0.5, 0.33, 0.4, 0.27, 0.09) } }) },
  rise: { seconds: 0.5, hold: true, at: (t) => ({ hips: [-6, 0, 0], chest: [6, 0, 0], head: [10, 0, 0], ...arms((s) => [40 + 95 * smooth(0, 0.6, t), 28, 35]),
    thighL: [52, 0, -4], shinL: [-78, 0, 0], footL: [-20, 0, 0], thighR: [-12, 0, 4], shinR: [-24, 0, 0], footR: [-40, 0, 0] }) },
  fall: { seconds: 0.5, at: (t) => ({ hips: [-4, 0, 0], chest: [-4, 0, 0], head: [-8, 0, 0], ...arms((s) => [10, 98 + 16 * wave(t, s * 0.1), 22]),
    thighL: [26, 0, -10], shinL: [-42, 0, 0], footL: [-14, 0, 0], thighR: [8 + 5 * wave(t), 0, 10], shinR: [-30, 0, 0], footR: [-18, 0, 0] }) },
  land: { seconds: 0.34, once: true, at: (t) => { const k = keys(t, [0, 0.5], [0.25, 1], [1, 0]); return {
    at: [0, -0.02 - 0.17 * k, 0.03 * k], hips: [-16 * k, 0, 0], spine: [-10 * k, 0, 0], head: [16 * k, 0, 0], ...arms(() => [-28 * k, 12 + 34 * k, 16 + 24 * k]), feet: both((s) => [s * (0.15 + 0.04 * k), 0.09, 0, 0, s * -14]) }; } },
  dance: { seconds: 1, at: (t) => { const beat = Math.abs(wave(t)); return {
    at: [0.07 * wave(t), -0.03 - 0.07 * beat, 0], hips: [0, 14 * wave(t), 9 * wave(t)], spine: [0, -8 * wave(t), -10 * wave(t)], chest: [4 * beat, -14 * wave(t), -4 * wave(t)], head: [6 * beat, 10 * wave(t), 8 * wave(t)],
    ...arms((s) => [30, 72 + 48 * s * wave(t), 62 + 30 * wave(t * 2)]),
    feet: both((s) => { const up = Math.max(0, s * wave(t)); return [s * (0.17 + up * 0.05), 0.09 + up * 0.12, 0, -20 * up, s * -14]; }) }; } },
  cheer: { seconds: 0.62, at: (t) => { const up = Math.max(0, wave(t)), low = Math.max(0, -wave(t)); return {
    at: [0, 0.3 * up - 0.12 * low, 0], hips: [-6 * low, 0, 0], chest: [8 * up, 0, 0], head: [12 * up - 4, 0, 0], ...arms((s) => [0, 128 + 32 * up, 18 + 24 * low]),
    feet: both((s) => [s * (0.15 + 0.05 * up), 0.09 + 0.33 * up, 0.05 * up, -45 * up, s * -10]) }; } },
  sit: { seconds: 3.4, at: (t) => ({ at: [0, -0.45, 0.06], hips: [6, 0, 0], spine: [-4 + wave(t), 0, 0], chest: [1.5 * wave(t), 0, 0], head: [2, 5 * wave(t, 0.2), 0],
    hands: both((s) => [s * 0.33, 0.12, 0.3]), feet: both((s) => [s * 0.36, 0.1, -0.4, 28, s * -16]) }) },
  swim: { seconds: 1.1, at: (t) => ({ at: [0, 0.1, 0], hips: [-68, 0, 9 * wave(t)], chest: [6, 10 * wave(t), 0], head: [46, 0, 0],
    armL: [t * 360 + 180, 0, -14], foreL: [20 + 26 * wave(t), 0, 0], armR: [t * 360, 0, 14], foreR: [20 - 26 * wave(t), 0, 0],
    thighL: [20 * wave(t * 3), 0, -3], shinL: [-16, 0, 0], footL: [-50, 0, 0], thighR: [-20 * wave(t * 3), 0, 3], shinR: [-16, 0, 0], footR: [-50, 0, 0] }) },
  climb: { seconds: 0.9, at: (t) => ({ at: [0.03 * wave(t), 0, 0.02], hips: [0, 0, 7 * wave(t)], chest: [0, 0, -6 * wave(t)], head: [14, 0, 0],
    hands: both((s) => [s * 0.27, 1.38 + 0.26 * s * wave(t), -0.36]), feet: both((s) => [s * 0.19, 0.27 - 0.16 * s * wave(t), -0.2, 12, s * -18]) }) },
  fly: { seconds: 1.6, at: (t) => ({ at: [0, 0.03 * wave(t), 0], hips: [-34, 0, 0], chest: [8, 0, 0], head: [26, 0, 0], ...arms(() => [-22, 34 + 5 * wave(t), 12]),
    thighL: [-8 + 4 * wave(t), 0, -4], shinL: [-22, 0, 0], footL: [-40, 0, 0], thighR: [6 - 4 * wave(t), 0, 4], shinR: [-40, 0, 0], footR: [-40, 0, 0] }) },
  sad: { seconds: 3, at: (t) => ({ at: [0, -0.02, 0], spine: [-9, 0, 0], chest: [-8 + wave(t), 0, 0], head: [-24, 6 * wave(t), 0], ...arms(() => [12, 4, 10]), feet: PLANTED }) },
  // the upper half only, over whatever the legs are doing
  talk: { seconds: 2.2, upper: true, at: (t) => ({ chest: [2, 6 * wave(t), 0], head: [4 * wave(t * 2), 6 * wave(t), 5 * wave(t, 0.2)],
    armR: [30 + 12 * wave(t), 0, 14], foreR: [66 + 22 * wave(t * 2), 0, 12 * wave(t)], handR: [-20, 0, 0], armL: [12 - 10 * wave(t, 0.2), 0, -12], foreL: [44 - 22 * wave(t * 2, 0.2), 0, 0] }) },
  wave: { seconds: 0.7, upper: true, at: (t) => ({ chest: [0, 0, 4], head: [0, 0, -7], armR: [8, 0, 142], foreR: [10, 0, 26 * wave(t)], armL: [2, 0, -11], foreL: [16, 0, 0] }) },
  carry: { seconds: 1, upper: true, at: () => ({ chest: [2, 0, 0], ...arms(() => [0, 160, 8]) }) },
  throw: { seconds: 0.5, once: true, upper: true, at: (t) => ({ chest: [keys(t, [0, 8], [0.25, 14], [0.5, -18], [1, 0]), keys(t, [0, 0], [0.25, -30], [0.5, 32], [1, 0]), 0],
    armR: [keys(t, [0, 170], [0.25, 215], [0.5, 60], [1, 5]), 0, 14], foreR: [keys(t, [0, 40], [0.25, 95], [0.5, 8], [1, 14]), 0, 0], armL: [keys(t, [0, 60], [0.3, 75], [0.6, -25], [1, 2]), 0, -20], foreL: [24, 0, 0] }) },
  swing: { seconds: 0.42, once: true, upper: true, at: (t) => ({ chest: [keys(t, [0, 4], [0.45, -12], [1, 0]), keys(t, [0, -34], [0.45, 38], [1, 0]), 0],
    armR: [keys(t, [0, 130], [0.45, 62], [1, 6]), keys(t, [0, -30], [0.45, 45], [1, 0]), keys(t, [0, 52], [0.45, -8], [1, 11])], foreR: [keys(t, [0, 80], [0.45, 10], [1, 16]), 0, 0], armL: [-18, 0, -26], foreL: [42, 0, 0] }) },
  punch: { seconds: 0.34, once: true, upper: true, at: (t) => ({ chest: [-6, keys(t, [0, -24], [0.4, 34], [1, 0]), 0], armR: [keys(t, [0, -30], [0.4, 88], [1, 20]), 0, 4],
    foreR: [keys(t, [0, 120], [0.4, 4], [1, 50]), 0, 0], armL: [38, 0, -10], foreL: [105, 0, 0] }) },
  shoot: { seconds: 0.3, once: true, upper: true, at: (t) => { const kick = keys(t, [0, 0], [0.15, 1], [1, 0]); return { chest: [2 * kick, 16, 0], armR: [84 + 18 * kick, 14, 0], foreR: [4 + 14 * kick, 0, 0], armL: [66, -34, 0], foreL: [40, 0, 0] }; } },
  use: { seconds: 0.45, once: true, upper: true, at: (t) => { const k = keys(t, [0, 0], [0.4, 1], [1, 0]); return { chest: [-14 * k, 10 * k, 0], armR: [5 + 66 * k, 0, 8], foreR: [16 + 12 * k, 0, 0], armL: [2 - 12 * k, 0, -11], foreL: [16, 0, 0] }; } },
  hit: { seconds: 0.4, once: true, upper: true, at: (t) => { const k = keys(t, [0, 0], [0.2, 1], [1, 0]); return { chest: [20 * k, 14 * k, 0], head: [-14 * k, 0, 10 * k], ...arms(() => [30 * k, 12 + 40 * k, 16 + 60 * k]) }; } },
};

/**
 * The body for something ridden. Everything is measured from `seat`, the spot the bottom (or the soles) rest on.
 * Seated: bars or wheel for the hands, a place for the feet. Standing: a stance.
 */
export const RIDES = {
  drive: { hands: [0.17, 0.4, -0.42], feet: [0.11, -0.1, -0.72, 24], lean: 7, wheel: 0.17 },
  sit: { hands: [0.12, 0.17, -0.3], feet: [0.11, -0.36, -0.42, 0], lean: 3 },
  sled: { hands: [0.23, 0.08, -0.1], feet: [0.13, 0.02, -0.7, 30], lean: 12 },
  bike: { hands: [0.25, 0.29, -0.49], pedals: [0.1, -0.54, -0.14, 0.15], lean: -34 },
  moto: { hands: [0.32, 0.29, -0.56], feet: [0.2, -0.4, 0.02, 0], lean: -30 },
  saddle: { hands: [0.07, 0.24, -0.36], feet: [0.36, -0.52, -0.12, 14, -14], lean: -3, bounce: true },
  board: { side: true, crouch: 0.15, spread: 0.3 },
  surf: { side: true, crouch: 0.22, spread: 0.36, wide: true },
  ski: { crouch: 0.16, lean: -24, hands: [0.36, 0.82, -0.32], feet: [0.12, 0.074, 0, 0] },
  scooter: { crouch: 0.04, lean: -6, hands: [0.25, 1.01, -0.36], stagger: 0.16 },
  stand: { crouch: 0.03, stagger: 0.05 },
};
function rideClip(pose, [sx, sy, sz], shape) {
  const tall = shape.hips[2], ankle = shape.footL[2];
  const r = RIDES[pose];
  const from = (s, [x, y, z, ...rest]) => [sx + s * x, sy + y, sz + z, ...rest];
  if (r.side) {
    // sideways: left foot forward, eyes on where it is going
    return { seconds: 1.7, at: (t) => ({
      face: -90, at: [sx, sy - r.crouch + 0.014 * wave(t), sz + 0.02], hips: [-12, 0, 0], turn: -78, spine: [-6, 8, 0], chest: [4, 12 + 3 * wave(t), 3 * wave(t, 0.2)], head: [6, 56, 0],
      ...arms((s) => [s * -12, (r.wide ? 84 : 66) + 6 * wave(t, s * 0.12), 22]), feet: both((s) => [sx, sy + ankle, sz + s * r.spread, 0, -90 + (s < 0 ? 24 : -6)]) }) };
  }
  const standing = r.crouch !== undefined;
  return { seconds: r.pedals ? 0.7 : r.wheel ? 1 : 1.6, steer: !!r.wheel, at: (t) => {
    const breathe = r.wheel ? 0 : wave(t);
    const hop = r.bounce ? 0.02 * wave(t * 2) : 0;
    const turned = (t * 2 - 1) * 1.1; // steering: the hands go round with the wheel
    return {
      at: standing ? [sx, sy - r.crouch + 0.006 * breathe, sz + (r.lean ? 0.08 : 0)] : [sx, sy + 0.1 - tall + hop, sz],
      hips: [standing ? (r.lean ?? 0) * 0.5 : (r.lean ?? 0) * 0.5, 0, 0], spine: [(r.lean ?? 0) * 0.5, 0, r.pedals ? 2 * wave(t) : 0], chest: [breathe, r.wheel ? (0.5 - t) * -10 : 0, 0],
      head: [-(r.lean ?? 0) * 0.8, r.wheel ? (0.5 - t) * 34 : 0, 0],
      ...arms(() => [2, 14, 18]),
      ...(r.hands && { hands: both((s) => {
        if (!r.wheel) return from(s, r.hands);
        return [sx + s * r.wheel * Math.cos(turned), sy + r.hands[1] - s * r.wheel * Math.sin(turned) * 0.9, sz + r.hands[2] + s * r.wheel * Math.sin(turned) * 0.35];
      }) }),
      feet: both((s) => {
        if (r.pedals) {
          const [x, y, z, crank] = r.pedals, a = (t + (s < 0 ? 0.5 : 0)) * TAU;
          return from(s, [x, y + Math.cos(a) * crank + 0.06, z - Math.sin(a) * crank, -8 + 10 * Math.sin(a), 0]);
        }
        if (r.stagger !== undefined) return [sx + s * (r.stagger > 0.1 ? 0.06 : 0.15), sy + ankle, sz + s * r.stagger, 0, s * -14];
        return from(s, r.feet);
      }),
    };
  } };
}

const FRAMES = 36;
function bake(THREE, shape, clip, real = false) {
  // the movements are written for a small body, hips at 0.66 and ankles at 0.09: they grow with this one
  const k0 = real ? 1 : shape.hips[2] / 0.66, wide = real ? 1 : 0.8, ankle = shape.footL[2];
  const grow = (a) => [a[0] * k0, a[1] * k0, a[2] * k0];
  const hand = (a) => (real ? a : [a[0] * k0 * wide, a[1] * k0, a[2] * k0]);
  const sole = (a) => (real ? a : [a[0] * k0 * wide, ankle + (a[1] - 0.09) * k0, a[2] * k0, a[3], a[4]]);
  const names = Object.keys(shape), n = names.length, rows = clip.once || clip.hold || clip.steer ? FRAMES + 1 : FRAMES;
  const table = new Float32Array(rows * (n * 4 + 3));
  const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const Q = (a) => new THREE.Quaternion().setFromEuler(new THREE.Euler(a[0] * RAD, a[1] * RAD, a[2] * RAD));
  const rest = Object.fromEntries(names.map((k) => [k, V(shape[k].slice(1))]));
  const basis = new THREE.Matrix4();
  for (let f = 0; f < rows; f++) {
    const p = clip.at(f / FRAMES);
    const local = {}, turn = {}, at = {};
    const place = (k) => {
      const parent = shape[k][0];
      if (!parent) {
        turn[k] = local[k];
        at[k] = rest[k].clone().add(V(grow(p.at ?? [0, 0, 0])));
      } else {
        turn[k] = turn[parent].clone().multiply(local[k]);
        at[k] = rest[k].clone().sub(rest[parent]).applyQuaternion(turn[parent]).add(at[parent]);
      }
    };
    // bends a two-bone limb so its end is at `goal`; the joint points toward `pole`
    const reach = (a, b, end, goal, pole, knee) => {
      const l1 = rest[a].distanceTo(rest[b]), l2 = rest[b].distanceTo(rest[end]);
      place(a);
      const way = goal.clone().sub(at[a]);
      const d = clamp(way.length(), 0.05, (l1 + l2) * 0.999);
      way.normalize();
      const out = pole.clone().addScaledVector(way, -pole.dot(way)).normalize();
      const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
      const joint = at[a].clone().addScaledVector(way, along).addScaledVector(out, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
      const tip = at[a].clone().addScaledVector(way, d);
      const x = knee ? way.clone().cross(out).normalize() : out.clone().cross(way).normalize();
      for (const [bone, start, stop, parent] of [[a, at[a], joint, shape[a][0]], [b, joint, tip, a]]) {
        const y = start.clone().sub(stop).normalize();
        basis.makeBasis(x, y, x.clone().cross(y).normalize());
        turn[bone] = new THREE.Quaternion().setFromRotationMatrix(basis);
        local[bone] = turn[parent].clone().invert().multiply(turn[bone]);
        at[bone] = start.clone();
      }
    };
    for (const k of names) local[k] = Q(p[k] ?? [0, 0, 0]);
    if (p.turn) local.hips = Q([0, p.turn, 0]).multiply(local.hips);
    for (const k of ['hips', 'spine', 'chest', 'neck', 'head']) place(k);
    const facing = Q([0, p.face ?? 0, 0]);
    for (const [s, side] of SIDES) {
      if (p.hands) reach(`arm${s}`, `fore${s}`, `hand${s}`, V(hand(p.hands[s])), new THREE.Vector3(side * 0.55, -0.75, 0.55).applyQuaternion(facing), false);
      if (p.feet && shape.footL) {
        const goal = sole(p.feet[s]);
        reach(`thigh${s}`, `shin${s}`, `foot${s}`, V(goal), new THREE.Vector3(side * 0.18, 0.8, -1).applyQuaternion(facing), true);
        local[`foot${s}`] = turn[`shin${s}`].clone().invert().multiply(Q([0, goal[4] ?? 0, 0]).multiply(Q([goal[3] ?? 0, 0, 0])));
      }
    }
    const row = f * (n * 4 + 3);
    names.forEach((k, i) => local[k].normalize().toArray(table, row + i * 4));
    table.set(grow(p.at ?? [0, 0, 0]), row + n * 4);
  }
  return { table, rows, n, seconds: clip.seconds, loop: rows === FRAMES, once: !!clip.once, upper: !!clip.upper };
}

/** One body: bones, a skinned mesh around them, and the animator that moves them. */
export function createRig(THREE, style, body, { material = style.painted, outline = 0.008, cast = true } = {}) {
  const { geometry, shape, own } = body;
  const names = Object.keys(shape), n = names.length;
  const root = new THREE.Group();
  const bones = {};
  for (const k of names) {
    const [parent, x, y, z] = shape[k];
    const b = (bones[k] = new THREE.Bone());
    b.name = k;
    b.position.set(x, y, z);
    if (parent) {
      b.position.sub(new THREE.Vector3(...shape[parent].slice(1)));
      bones[parent].add(b);
    } else root.add(b);
  }
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(names.map((k) => bones[k]), body.inverses);
  const skin = (material) => {
    const m = new THREE.SkinnedMesh(geometry, material);
    m.bind(skeleton, new THREE.Matrix4());
    // set by hand: measuring a skinned body walks every vertex
    m.boundingBox = new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.45), new THREE.Vector3(0.5, 1.85, 0.45));
    m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.7);
    return m;
  };
  const mesh = skin(material);
  mesh.castShadow = cast;
  const shell = skin(style.line(outline));
  shell.name = 'outline';
  shell.raycast = () => {};
  mesh.add(shell);
  root.add(mesh);

  const has = (name) => Object.hasOwn(HUMAN, name) || Object.hasOwn(own, name);
  const clip = (name, ride) => {
    if (!ride && own[name]) return own[name];
    const key = ride ? `${name}@${ride.join()}` : name;
    let c = body.baked.get(key);
    if (!c) {
      if (ride && body.baked.size > 400) body.baked.clear();
      body.baked.set(key, (c = ride ? bake(THREE, shape, rideClip(name, ride, shape), true) : bake(THREE, shape, HUMAN[name])));
    }
    return c;
  };

  const pose = new Float32Array(n * 4 + 3), sample = new Float32Array(n * 4 + 3);
  const UPPER_FROM = names.indexOf('chest'), UPPER_TO = names.indexOf('handR');
  /** Adds clip c at time t (0..1) into `pose`; `share` is its part of the result so far. */
  function mix(c, t, share, upper = false) {
    if (share <= 0) return;
    const size = c.n * 4 + 3;
    const f = c.loop ? (t - Math.floor(t)) * c.rows : clamp(t, 0, 1) * (c.rows - 1);
    const a = Math.floor(f) % c.rows, b = c.loop ? (a + 1) % c.rows : Math.min(c.rows - 1, a + 1), k = f - Math.floor(f);
    for (let i = 0; i < size; i++) sample[i] = c.table[a * size + i];
    for (let i = 0; i < c.n; i++) near(sample, i * 4, c.table, b * size + i * 4, k);
    for (let i = 0; i < 3; i++) sample[c.n * 4 + i] += (c.table[b * size + c.n * 4 + i] - sample[c.n * 4 + i]) * k;
    for (let i = upper ? UPPER_FROM : 0; i < (upper ? UPPER_TO + 1 : c.n); i++) near(pose, i * 4, sample, i * 4, share);
    if (!upper) for (let i = c.n * 4; i < size; i++) pose[i] += (sample[i] - pose[i]) * share;
  }
  /** Turns out[o..] toward q[p..] by k, the short way round. */
  function near(out, o, q, p, k) {
    const s = out[o] * q[p] + out[o + 1] * q[p + 1] + out[o + 2] * q[p + 2] + out[o + 3] * q[p + 3] < 0 ? -k : k;
    let len = 0;
    for (let i = 0; i < 4; i++) { out[o + i] = out[o + i] * (1 - k) + q[p + i] * s; len += out[o + i] ** 2; }
    len = Math.sqrt(len) || 1;
    for (let i = 0; i < 4; i++) out[o + i] /= len;
  }

  const layers = new Map(); // key -> { c, t, w }: the clips fading in and out
  let shot = null; // { c, t }: one swing of the arm, one landing
  let over = null, overWeight = 0; // the upper half's own clip
  let gait = Math.random();
  let enhanced = false, locomoting = false, matches = 0, footWeight = 0;
  const footPlacement = createFootPlacement(THREE, root, bones, shape);
  const handPlacement = createHandPlacement(THREE, root, bones);
  const matchJoints = ['hips','thighL','shinL','footL','thighR','shinR','footR'].map(k=>names.indexOf(k));
  // A game may turn an arm or a leg itself. What it sets in a frame stays for that frame, axis by axis.
  const limbs = SIDES.map(([s, side]) => ({ leg: bones[`thigh${s}`], arm: bones[`arm${s}`], side }));
  const watched = new Map();
  for (const b of limbs.flatMap((l) => [l.leg, l.arm])) {
    const w = { touched: false, mine: new THREE.Euler(), own: [false, false, false] };
    b.rotation._onChange(() => { b.quaternion.setFromEuler(b.rotation, false); w.touched = true; });
    watched.set(b, w);
  }
  const q = new THREE.Quaternion(), e = new THREE.Euler(), spin = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);

  function write() {
    names.forEach((k, i) => {
      const b = bones[k];
      q.fromArray(pose, i * 4);
      const w = watched.get(b);
      if (w?.touched) {
        e.setFromQuaternion(q);
        ['x', 'y', 'z'].forEach((axis, j) => {
          if (w.own[j] || Math.abs(b.rotation[axis] - w.mine[axis]) > 1e-6) { w.own[j] = true; e[axis] = b.rotation[axis]; }
        });
        q.setFromEuler(e);
      } else w?.own.fill(false);
      b.quaternion.copy(q);
      if (w) { w.touched = false; w.mine.copy(b.rotation); }
    });
    const o = shape.hips;
    bones.hips.position.set(o[1] + pose[n * 4], o[2] + pose[n * 4 + 1], o[3] + pose[n * 4 + 2]);
  }

  /** wanted: { clipName: weight }; o: { speed, dir, ride, steer, over, slope, rate } */
  function update(dt, wanted, o = {}) {
    const speed = o.speed ?? 0;
    const config = o.locomotion;
    if(config?.enabled&&!enhanced)gait=0;
    enhanced=!!config?.enabled;
    const walking = !!config?.enabled && !o.ride && Object.keys(wanted).length > 0 && Object.keys(wanted).every(k=>k==='idle'||k==='walk'||k==='run') && o.over!=='wave';
    let weights;
    if(walking) {
      weights = locomotionBlend(speed,config);
      const moving=weights.walk+weights.run>.02;
      if(moving&&!locomoting&&config.motionMatch) {
        gait=matchLocomotionPhase(pose,clip('walk'),clip('run'),weights,matchJoints);
        matches++;
      }
      locomoting=moving;
      gait=(gait + dt*(o.backward?-1:1)*strideFrequency(speed,weights,config))%1;
      wanted=Object.fromEntries(Object.entries(weights).filter(([,v])=>v>0));
    } else {
      locomoting=false;
      gait += dt * (o.backward ? -1 : 1) * (speed < 3 ? Math.max(0.6, speed / 1.5) : Math.min(2.6, 1.05 + speed * 0.12));
    }
    let ride = null;
    if (o.ride) {
      ride = `${o.ride.pose}@${o.ride.seat.join()}`;
      wanted = { [ride]: 1 };
    }
    for (const k of Object.keys(wanted)) if (!layers.has(k)) layers.set(k, { c: k === ride ? clip(o.ride.pose, o.ride.seat) : clip(k), t: 0, w: layers.size ? 0 : 1 });
    const ease = 1 - Math.exp(-dt * (o.rate ?? 13));
    let sum = 0;
    for (const [k, l] of layers) {
      const goal = wanted[k] ?? 0;
      l.w += (goal - l.w) * ease;
      if (!goal && l.w < 0.01) { layers.delete(k); continue; }
      l.t = k === 'walk' || k === 'run' ? gait : l.c.steer ? 0.5 - clamp(o.steer ?? 0, -1, 1) * 0.5 : l.t + dt * (k === ride ? o.ride.pace ?? 1 : o.pace ?? 1) / l.c.seconds;
      sum += l.w;
      mix(l.c, l.t, sum === l.w ? 1 : l.w / sum);
    }
    if (o.over) { if (over?.name !== o.over) over = { name: o.over, c: clip(o.over), t: 0 }; }
    overWeight += ((o.over ? 1 : 0) - overWeight) * ease;
    if (over && overWeight > 0.01) { over.t += dt / over.c.seconds; mix(over.c, over.t, overWeight, true); } else if (!o.over) over = null;
    if (shot) {
      shot.t += dt / shot.c.seconds;
      if (shot.t >= 1) shot = null;
      else mix(shot.c, shot.t, smooth(0, 0.12, shot.t) * (1 - smooth(0.7, 1, shot.t)), shot.c.upper);
    }
    write();
    // walking sideways: the hips follow the feet, the chest keeps looking ahead
    if (o.dir) {
      bones.hips.quaternion.premultiply(spin.setFromAxisAngle(UP, o.dir));
      bones.spine.quaternion.premultiply(spin.setFromAxisAngle(UP, -o.dir * 0.8));
    }
    if (o.slope) for (const l of limbs) if (!watched.get(l.leg).own[0]) { l.leg.quaternion.premultiply(spin.setFromAxisAngle(RIGHT, o.slope)); const w = watched.get(l.leg); w.touched = false; w.mine.copy(l.leg.rotation); }
    if(walking && config.footIK && o.footIK!==false && !shot && !o.slope) {
      footWeight=footPlacement.apply(dt,{sample:o.terrain,phase:gait,weights,settings:config,grounded:o.grounded!==false,allowLeg:side=>!watched.get(bones['thigh'+side])?.own.some(Boolean)});
      for(const l of limbs){const w=watched.get(l.leg);w.touched=false;w.mine.copy(l.leg.rotation);}
    } else {footPlacement.reset();footWeight=0;}
    // Explicit hand goals are a visual layer on the grounded/on-foot rig. They
    // never override a game-owned arm or a built-in riding pose.
    if (!o.ride && o.handIK !== false) {
      handPlacement.apply(dt,o.handTargets,side=>!watched.get(bones['arm'+side])?.own.some(Boolean));
      for(const l of limbs){const w=watched.get(l.arm);w.touched=false;w.mine.copy(l.arm.rotation);}
    } else handPlacement.reset();
  }
  function play(name) {
    if (!has(name) || !clip(name).once) return false;
    shot = { c: clip(name), t: 0 };
    return true;
  }
  /** Freezes one moment of a clip. */
  function still(name, t = 0, seat) {
    layers.clear();
    locomoting=false;footPlacement.reset();footWeight=0;handPlacement.reset();
    shot = over = null;
    if (!seat && clip(name).upper) mix(clip('idle'), 0, 1);
    const c = clip(name, seat);
    mix(c, t, 1, c.upper);
    write();
  }
  /** Standing straight with hanging arms, as the bones were made. */
  function rest() {
    pose.fill(0); for (let i = 0; i < n; i++) pose[i * 4 + 3] = 1;
    write();
  }
  rest();
  still('idle');
  return { root, mesh, bones, limbs, update, play, still, rest, has, seconds: (name) => clip(name).seconds, reachStatus:handPlacement.status, locomotionStatus:()=>({enabled:enhanced,phase:((gait%1)+1)%1,matches,footWeight}), clips: [...new Set([...Object.keys(HUMAN), ...Object.keys(own)])], dispose: () => skeleton.dispose() };
}

/** Which clips suit how a person is moving. */
export function gaitOf(speed) {
  const walking = smooth(0.15, 1, speed), running = smooth(3, 5.2, speed);
  const out = {};
  if (walking < 1) out.idle = 1 - walking;
  if (walking > 0 && running < 1) out.walk = walking * (1 - running);
  if (running > 0) out.run = running;
  return out;
}
