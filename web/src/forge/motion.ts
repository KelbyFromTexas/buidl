// Skeletons and movements: posing, reaching, copying a movement to another body, and finding what is wrong with either.
import * as THREE from 'three';
import { clipFromKeys, FEET, fitRig, makeClip, readSkeleton, RIGS, roleOf, skinWeights } from '../../../engine/forge.js';
import type { Clip, Doc, Rig, RJoint, Track } from './doc.ts';
import { seen, uid } from './doc.ts';
import * as M from './mesh.ts';
import type { Mesh, V3 } from './mesh.ts';
import { MeshBVH } from 'three-mesh-bvh';

const Q = THREE.Quaternion, V = THREE.Vector3;
export type Pose = Map<string, { turn?: THREE.Quaternion; move?: THREE.Vector3 }>;
const restOf = (j: RJoint) => new Q(...(j.rest ?? [0, 0, 0, 1]));
export const parentOf = (rig: Rig, j: RJoint) => (j.parent ? rig.joints.find((k) => k.name === j.parent) ?? null : null);
/** How a joint sits in its parent when nothing moves it. */
export function restLocal(rig: Rig, j: RJoint): { turn: THREE.Quaternion; move: THREE.Vector3 } {
  const p = parentOf(rig, j);
  if (!p) return { turn: restOf(j), move: new V(...j.at) };
  const inv = restOf(p).invert();
  return { turn: inv.clone().multiply(restOf(j)), move: new V(...j.at).sub(new V(...p.at)).applyQuaternion(inv) };
}
const skeletonOf = (rig: Rig) => readSkeleton(THREE, rig.joints.map((j) => ({ name: j.name, parent: rig.joints.findIndex((k) => k.name === j.parent), position: j.at, quaternion: j.rest ?? [0, 0, 0, 1] })));

// ---------------------------------------------------------------- movements
export function valueAt(t: Track, time: number): number[] {
  const n = t.what === 'turn' ? 4 : 3, last = t.times.length - 1;
  let i = 0; while (i < last && time >= t.times[i + 1]!) i++;
  const a = t.values.slice(i * n, i * n + n);
  if (i === last || time <= t.times[i]! || t.curve === 'step') return a;
  let k = (time - t.times[i]!) / (t.times[i + 1]! - t.times[i]!); if (t.curve === 'smooth') k = k * k * (3 - 2 * k);
  const b = t.values.slice(i * n + n, i * n + n * 2);
  return n === 4 ? new Q(...a as [number, number, number, number]).slerp(new Q(...b as [number, number, number, number]), k).toArray() : a.map((v, q) => v + (b[q]! - v) * k);
}
export function poseOf(clip: Clip | null, time: number): Pose {
  const p: Pose = new Map();
  for (const t of clip?.tracks ?? []) { const v = valueAt(t, time), e = p.get(t.joint) ?? {}; if (t.what === 'turn') e.turn = new Q().fromArray(v); else e.move = new V().fromArray(v); p.set(t.joint, e); }
  return p;
}
export type Placed = { at: THREE.Vector3; turn: THREE.Quaternion }[];
/** Where every joint is in a pose. */
export function placeJoints(rig: Rig, pose: Pose): Placed {
  const out: Placed = [], index = new Map(rig.joints.map((j, i) => [j.name, i]));
  const go = (i: number): Placed[number] => {
    if (out[i]) return out[i]!;
    const j = rig.joints[i]!, r = restLocal(rig, j), p = pose.get(j.name), turn = p?.turn ?? r.turn, move = p?.move ?? r.move, up = j.parent !== null && index.has(j.parent) ? go(index.get(j.parent)!) : null;
    return (out[i] = up ? { at: move.clone().applyQuaternion(up.turn).add(up.at), turn: up.turn.clone().multiply(turn) } : { at: move.clone(), turn: turn.clone() });
  };
  rig.joints.forEach((_, i) => go(i));
  return out;
}
export function skinned(m: Mesh, rig: Rig, placed: Placed): Float32Array {
  if (!m.skinIndex) return m.position;
  const mats = rig.joints.map((j, i) => new THREE.Matrix4().compose(placed[i]!.at, placed[i]!.turn, new V(1, 1, 1)).multiply(new THREE.Matrix4().compose(new V(...j.at), restOf(j), new V(1, 1, 1)).invert()).elements);
  const out = new Float32Array(m.position.length);
  for (let i = 0; i < out.length / 3; i++) { const x = m.position[i * 3]!, y = m.position[i * 3 + 1]!, z = m.position[i * 3 + 2]!; for (let q = 0; q < 4; q++) { const w = m.skinWeight![i * 4 + q]!; if (!w) continue; const e = mats[m.skinIndex[i * 4 + q]!]!; for (let r = 0; r < 3; r++) out[i * 3 + r]! += (e[r]! * x + e[r + 4]! * y + e[r + 8]! * z + e[r + 12]!) * w; } }
  return out;
}
/** Leaves out keys the others already explain. */
export function thin(t: Track, degrees = 0.6): Track {
  const n = t.what === 'turn' ? 4 : 3, keep = new Set([0, t.times.length - 1]), limit = degrees * Math.PI / 180;
  if (t.times.length < 3) return t;
  const at = (i: number) => t.values.slice(i * n, i * n + n);
  const go = (a: number, b: number) => {
    let worst = 0, w = -1;
    for (let i = a + 1; i < b; i++) { const k = (t.times[i]! - t.times[a]!) / (t.times[b]! - t.times[a]!), x = at(a), y = at(b), z = at(i); const e = n === 4 ? new Q().fromArray(x).slerp(new Q().fromArray(y), k).angleTo(new Q().fromArray(z)) : Math.hypot(...z.map((v, q) => v - x[q]! - (y[q]! - x[q]!) * k)) * 3; if (e > worst) { worst = e; w = i; } }
    if (worst > limit) { keep.add(w); go(a, w); go(w, b); }
  };
  go(0, t.times.length - 1);
  const list = [...keep].sort((a, b) => a - b);
  return { ...t, times: list.map((i) => t.times[i]!), values: list.flatMap(at) };
}
export function fromThree(c: THREE.AnimationClip, o: Partial<Clip> = {}): Clip {
  const tracks = c.tracks.flatMap((t): Track[] => {
    const cutAt = t.name.lastIndexOf('.'), joint = t.name.slice(0, cutAt), prop = t.name.slice(cutAt + 1);
    if (prop !== 'quaternion' && prop !== 'position') return [];
    return [thin({ joint, what: prop === 'quaternion' ? 'turn' : 'move', times: [...t.times], values: [...t.values], curve: 'linear' })];
  });
  const u = c.userData as { speed?: number; loop?: boolean };
  return { id: uid('c'), name: c.name, seconds: c.duration, loop: u?.loop ?? true, speed: u?.speed ?? 0, tracks, events: [], ...o };
}
/** For playing and for files. Eased keys are written out as more keys, which every player understands. */
export function toThree(c: Clip): THREE.AnimationClip {
  const clip = new THREE.AnimationClip(c.name, c.seconds, c.tracks.map((t) => {
    let { times, values } = t;
    if (t.curve === 'smooth') { times = t.times.flatMap((a, i) => (i === t.times.length - 1 ? [a] : [0, 0.2, 0.4, 0.6, 0.8].map((k) => a + (t.times[i + 1]! - a) * k))); values = times.flatMap((x) => valueAt(t, x)); }
    const track = t.what === 'turn' ? new THREE.QuaternionKeyframeTrack(`${t.joint}.quaternion`, times, values) : new THREE.VectorKeyframeTrack(`${t.joint}.position`, times, values);
    if (t.curve === 'step') track.setInterpolation(THREE.InterpolateDiscrete);
    return track;
  }));
  clip.userData = { speed: c.speed, loop: c.loop };
  return clip;
}
export const preset = (rig: Rig, name: string, o: { rootMotion?: boolean } = {}): Clip => fromThree(makeClip(THREE, skeletonOf(rig), rig.kind, name, o), { preset: name, ...(o.rootMotion ? { rootMotion: true } : {}) });
export const written = (rig: Rig, motion: unknown, name: string, prompt: string): Clip => fromThree(clipFromKeys(THREE, skeletonOf(rig), motion, name), { prompt });

export function setKey(c: Clip, joint: string, what: 'turn' | 'move', time: number, value: number[]): Clip {
  const n = what === 'turn' ? 4 : 3, old = c.tracks.find((t) => t.joint === joint && t.what === what) ?? { joint, what, times: [], values: [], curve: 'linear' as const };
  const at = old.times.findIndex((t) => Math.abs(t - time) < 0.008), times = old.times.slice(), values = old.values.slice();
  if (at >= 0) values.splice(at * n, n, ...value); else { let i = times.findIndex((t) => t > time); if (i < 0) i = times.length; times.splice(i, 0, time); values.splice(i * n, 0, ...value); }
  const next = { ...old, times, values };
  return { ...c, tracks: c.tracks.some((t) => t.joint === joint && t.what === what) ? c.tracks.map((t) => (t.joint === joint && t.what === what ? next : t)) : [...c.tracks, next] };
}
export function moveKey(c: Clip, joint: string, what: 'turn' | 'move', i: number, time: number | null): Clip {
  return { ...c, tracks: c.tracks.flatMap((t) => {
    if (t.joint !== joint || t.what !== what) return [t];
    const n = what === 'turn' ? 4 : 3, keys = t.times.map((x, k) => ({ x: k === i && time !== null ? Math.max(0, Math.min(c.seconds, time)) : x, v: t.values.slice(k * n, k * n + n), k })).filter((k) => time !== null || k.k !== i).sort((a, b) => a.x - b.x).filter((k, q, l) => !q || k.x - l[q - 1]!.x > 0.004);
    return keys.length ? [{ ...t, times: keys.map((k) => k.x), values: keys.flatMap((k) => k.v) }] : [];
  }) };
}
/** Another length, with the same keys. */
export const stretch = (c: Clip, seconds: number): Clip => ({ ...c, seconds, speed: c.speed * c.seconds / seconds, events: c.events.map((e) => ({ ...e, at: e.at * seconds / c.seconds })), tracks: c.tracks.map((t) => ({ ...t, times: t.times.map((x) => x * seconds / c.seconds) })) });
/** One movement flowing into another over `over` seconds. */
export function blend(rig: Rig, a: Clip, b: Clip, over = 0.3): Clip {
  const seconds = a.seconds + b.seconds, n = Math.ceil(seconds * 24), out = new Map<string, Track>();
  for (let i = 0; i <= n; i++) {
    const t = i / n * seconds, k = Math.min(1, Math.max(0, (t - a.seconds + over / 2) / over)), pa = poseOf(a, a.loop ? t % a.seconds : Math.min(t, a.seconds)), pb = poseOf(b, Math.max(0, Math.min(b.seconds, t - a.seconds)));
    for (const j of rig.joints) {
      const x = pa.get(j.name), y = pb.get(j.name); if (!x && !y) continue; const r = restLocal(rig, j);
      const add = (what: 'turn' | 'move', v: number[]) => { const key = j.name + what, tr = out.get(key) ?? { joint: j.name, what, times: [], values: [], curve: 'linear' as const }; tr.times.push(t); tr.values.push(...v); out.set(key, tr); };
      if (x?.turn || y?.turn) add('turn', (x?.turn ?? r.turn).clone().slerp(y?.turn ?? r.turn, k).toArray());
      if (x?.move || y?.move) add('move', (x?.move ?? r.move).clone().lerp(y?.move ?? r.move, k).toArray());
    }
  }
  return { id: uid('c'), name: `${a.name} to ${b.name}`.slice(0, 40), seconds, loop: false, speed: 0, events: [], tracks: [...out.values()].map((t) => thin(t)) };
}
/** The travel of the body taken out (played on the spot), or put in from the clip's own speed. */
export function rootMotion(rig: Rig, c: Clip, on: boolean): Clip {
  const root = rig.joints.find((j) => !j.parent)!, rest = restLocal(rig, root).move, t = c.tracks.find((x) => x.joint === root.name && x.what === 'move') ?? { joint: root.name, what: 'move' as const, times: [0, c.seconds], values: [...rest.toArray(), ...rest.toArray()], curve: 'linear' as const };
  const values = t.values.slice(), last = values.length - 3, dx = values[last]! - values[0]!, dz = values[last + 2]! - values[2]!, gone = Math.hypot(dx, dz);
  const speed = gone > 0.01 ? gone / c.seconds : c.speed;
  for (let i = 0; i < t.times.length; i++) { const k = t.times[i]! / c.seconds; values[i * 3]! -= dx * k; values[i * 3 + 2]! += (on ? speed * c.seconds : 0) * k - dz * k; }
  return { ...c, speed, rootMotion: on, tracks: [...c.tracks.filter((x) => !(x.joint === t.joint && x.what === 'move')), { ...t, values }] };
}
/** Tails, ears and other chains trail behind what they hang from. */
export function followThrough(rig: Rig, c: Clip, delay = 0.08, strength = 0.5): { clip: Clip; joints: string[] } {
  const chain = rig.joints.filter((j) => /^(tail\d|ear|feeler|wingtip|body\d)/.test(j.name) || /hair|cape|strap|rope/i.test(j.name));
  let out = c;
  const n = Math.max(8, Math.ceil(c.seconds * 24)), wrap = (t: number) => (c.loop ? ((t % c.seconds) + c.seconds) % c.seconds : Math.max(0, t));
  const world = Array.from({ length: n + 1 }, (_, i) => placeJoints(rig, poseOf(c, wrap(i / n * c.seconds - delay)))), now = Array.from({ length: n + 1 }, (_, i) => placeJoints(rig, poseOf(c, c.loop && i === n ? 0 : i / n * c.seconds)));
  for (const j of chain) {
    const p = parentOf(rig, j); if (!p) continue; const pi = rig.joints.indexOf(p), r = restLocal(rig, j), t: Track = { joint: j.name, what: 'turn', times: [], values: [], curve: 'linear' };
    for (let i = 0; i <= n; i++) { const own = poseOf(c, c.loop && i === n ? 0 : i / n * c.seconds).get(j.name)?.turn ?? r.turn, lag = now[i]![pi]!.turn.clone().invert().multiply(world[i]![pi]!.turn); t.times.push(i / n * c.seconds); t.values.push(...new Q().slerp(lag, strength).multiply(own).toArray()); }
    out = { ...out, tracks: [...out.tracks.filter((x) => !(x.joint === j.name && x.what === 'turn')), thin(t)] };
  }
  return { clip: out, joints: chain.map((j) => j.name) };
}

/** A movement of one body on another: turns are carried over by what the joints are, not what they are called. */
export function retarget(from: Rig, c: Clip, to: Rig): Clip {
  const S = skeletonOf(from), D = skeletonOf(to), n = Math.max(2, Math.ceil(c.seconds * 24)), k = D.height / S.height, tracks = new Map<string, Track>();
  if (![...D.by.keys()].some((r) => r !== 'hips' && S.by.has(r))) throw new Error('These two skeletons have no joints in common');
  for (let i = 0; i <= n; i++) {
    const t = i / n * c.seconds, src = placeJoints(from, poseOf(c, t)), world: THREE.Quaternion[] = [];
    for (const b of D.bones) {
      const s = b.role ? S.by.get(b.role) : null, up = D.bones[b.parent], local = up ? up.rest.clone().invert().multiply(b.rest) : b.rest.clone();
      world[b.index] = s ? src[s.index]!.turn.clone().multiply(s.rest.clone().invert()).multiply(s.lean.clone().invert()).multiply(b.lean).multiply(b.rest) : up ? world[up.index]!.clone().multiply(local) : local;
      if (s) { const q = up ? world[up.index]!.clone().invert().multiply(world[b.index]!) : world[b.index]!, tr = tracks.get(b.name) ?? { joint: b.name, what: 'turn', times: [], values: [], curve: 'linear' }; tr.times.push(t); tr.values.push(...q.toArray()); tracks.set(b.name, tr); }
      if (b.role === 'hips' && s) { const d = src[s.index]!.at.clone().sub(s.at).multiplyScalar(k), p = b.at.clone().add(d); if (up) p.sub(up.at).applyQuaternion(up.rest.clone().invert()); const tr = tracks.get('^') ?? { joint: b.name, what: 'move', times: [], values: [], curve: 'linear' }; tr.times.push(t); tr.values.push(...p.toArray()); tracks.set('^', tr); }
    }
  }
  return { ...c, id: uid('c'), speed: c.speed * k, tracks: [...tracks.values()].map((t) => thin(t)) };
}

// ---------------------------------------------------------------- posing
const LIMITS: [RegExp, V3, V3][] = [[/^shin[LR]$/, [-5, -15, -10], [150, 15, 10]], [/^fore[LR]$/, [-155, -110, -90], [5, 110, 90]], [/^thigh[LR]$/, [-130, -50, -50], [60, 50, 50]], [/^arm[LR]$/, [-190, -95, -120], [70, 95, 120]], [/^(foot|toe)[LR]$/, [-65, -30, -30], [65, 30, 30]], [/^(spine|chest)$/, [-35, -50, -30], [50, 50, 30]], [/^(neck|head)$/, [-55, -80, -45], [55, 80, 45]], [/^(forearm)[LR]$/, [-10, -20, -20], [110, 20, 20]], [/^foreleg[LR]$/, [-85, -30, -40], [70, 30, 40]], [/^jaw$/, [-40, -10, -10], [50, 10, 10]]];
/** How far a joint may turn, in degrees: its own limits, or what is usual for that part of a body. */
export function limitsOf(j: RJoint): { min: V3; max: V3 } | null { if (j.min && j.max) return { min: j.min, max: j.max }; const r = roleOf(j.name), l = r && LIMITS.find(([k]) => k.test(r)); return l ? { min: l[1], max: l[2] } : null; }
const DEG = 180 / Math.PI;
/** The turn of a joint away from rest, in degrees. */
export function degrees(rig: Rig, j: RJoint, turn?: THREE.Quaternion): V3 { const r = restLocal(rig, j).turn, own = restOf(j), d = own.clone().multiply(r.clone().invert().multiply(turn ?? r)).multiply(own.clone().invert()), e = new THREE.Euler().setFromQuaternion(d, 'YXZ'), v: V3 = [e.x * DEG, e.y * DEG, e.z * DEG];
  // past a right angle the same turn is told as two half turns: say it as the one bend it is
  return Math.abs(v[1]) > 90 && Math.abs(v[2]) > 90 ? [(v[0] < 0 ? -180 : 180) - v[0], v[1] - Math.sign(v[1]) * 180, v[2] - Math.sign(v[2]) * 180] : v; }
export function turnFrom(rig: Rig, j: RJoint, deg: V3): THREE.Quaternion { const own = restOf(j); return restLocal(rig, j).turn.clone().multiply(own.clone().invert()).multiply(new Q().setFromEuler(new THREE.Euler(deg[0] / DEG, deg[1] / DEG, deg[2] / DEG, 'YXZ'))).multiply(own); }
export function limited(rig: Rig, j: RJoint, turn: THREE.Quaternion): THREE.Quaternion {
  const l = limitsOf(j); if (!l) return turn;
  const d = degrees(rig, j, turn), c = d.map((v, i) => Math.max(l.min[i]!, Math.min(l.max[i]!, v))) as V3;
  return c.some((v, i) => Math.abs(v - d[i]!) > 0.01) ? turnFrom(rig, j, c) : turn;
}
/** Turns the joints above `end` until it reaches `target`. Returns only the turns that changed. */
export function reach(rig: Rig, pose: Pose, end: string, target: V3, length = 2, keepLimits = true): Pose {
  const out: Pose = new Map(pose), chain: RJoint[] = []; let j = rig.joints.find((x) => x.name === end)!;
  while (chain.length < length) { const p = parentOf(rig, j); if (!p || !p.parent) break; chain.push(p); j = p; }
  const goal = new V(...target), e = rig.joints.findIndex((x) => x.name === end), changed: Pose = new Map();
  // a straight limb cannot start to bend by itself
  const mid = chain[0]; if (mid && chain.length > 1) { const l = limitsOf(mid), p = out.get(mid.name)?.turn; if (l && Math.abs(degrees(rig, mid, p)[0]) < 3) out.set(mid.name, { ...out.get(mid.name), turn: turnFrom(rig, mid, [l.max[0] > 60 ? 8 : -8, 0, 0]) }); }
  for (let go = 0; go < 40; go++) {
    for (const c of chain) {
      const w = placeJoints(rig, out), i = rig.joints.indexOf(c), at = w[i]!.at, a = w[e]!.at.clone().sub(at).normalize(), b = goal.clone().sub(at).normalize();
      if (w[e]!.at.distanceTo(goal) < 1e-3) { go = 99; break; }
      const p = parentOf(rig, c), pw = p ? w[rig.joints.indexOf(p)]!.turn : new Q(), next = pw.clone().invert().multiply(new Q().setFromUnitVectors(a, b)).multiply(w[i]!.turn).normalize();
      const v = { ...out.get(c.name), turn: keepLimits ? limited(rig, c, next) : next }; out.set(c.name, v); changed.set(c.name, v);
    }
  }
  return changed;
}

// ---------------------------------------------------------------- fitting a skeleton
/** A skeleton placed by the shape itself: hands where the arms end, feet where it stands. */
export function autoRig(kind: string, meshes: Mesh[]): Rig {
  const b = M.bounds(meshes), size = b.max.map((v, i) => v - b.min[i]!) as V3, mid = (b.min[0] + b.max[0]) / 2, joints = fitRig(kind, b).map((j) => ({ ...j, at: [...j.at] as V3 })), by = new Map(joints.map((j) => [j.name, j]));
  const average = (test: (x: number, y: number, z: number) => boolean): V3 | null => { const s: V3 = [0, 0, 0]; let n = 0; for (const m of meshes) for (let i = 0; i < m.position.length; i += 3) { const x = m.position[i]!, y = m.position[i + 1]!, z = m.position[i + 2]!; if (test(x, y, z)) { s[0] += x; s[1] += y; s[2] += z; n++; } } return n ? s.map((v) => v / n) as V3 : null; };
  const put = (n: string, at: V3) => { const j = by.get(n); if (j) j.at = at; }, lerp = (a: V3, c: V3, k: number) => a.map((v, i) => v + (c[i]! - v) * k) as V3;
  if (RIGS[kind]?.moves === 'biped') for (const [s, d] of [['L', 1], ['R', -1]] as const) {
    const tip = average((x) => (x - mid) * d > size[0] * 0.5 * 0.94), foot = average((x, y) => (x - mid) * d > size[0] * 0.02 && y < b.min[1] + size[1] * 0.05);
    if (tip && size[0] > size[1] * 0.35) { // the arms are away from the body
      const arm = by.get(`arm${s}`)!, shoulder: V3 = [mid + d * Math.min(size[1] * 0.1, size[0] * 0.2), b.min[1] + size[1] * 0.8, average((x, y) => Math.abs(x - mid) < size[0] * 0.2 && Math.abs(y - b.min[1] - size[1] * 0.78) < size[1] * 0.05)?.[2] ?? arm.at[2]];
      arm.at = shoulder; put(`shoulder${s}`, lerp([mid, shoulder[1], shoulder[2]], shoulder, 0.35)); put(`fore${s}`, lerp(shoulder, tip, 0.47)); put(`hand${s}`, lerp(shoulder, tip, 0.86)); put(`grip${s}`, lerp(shoulder, tip, 0.97));
      // elbows sit in the middle of the arm
      for (const n of [`fore${s}`, `hand${s}`]) { const j = by.get(n)!, a = average((x, y) => Math.abs(x - j.at[0]) < size[0] * 0.03 && Math.abs(y - j.at[1]) < size[1] * 0.08); if (a) j.at = [j.at[0], a[1], a[2]]; }
    }
    if (foot) { const heel = b.min[1] + size[1] * 0.045, hip = by.get(`thigh${s}`)!; hip.at = [mid + (foot[0] - mid) * 0.85, hip.at[1], hip.at[2]]; put(`foot${s}`, [foot[0], heel, foot[2] - size[1] * 0.02]); put(`toe${s}`, [foot[0], b.min[1] + size[1] * 0.012, foot[2] + size[1] * 0.05]); put(`shin${s}`, [mid + (foot[0] - mid) * 0.95, b.min[1] + size[1] * 0.28, average((x, y) => (x - mid) * d > 0 && Math.abs(y - b.min[1] - size[1] * 0.28) < size[1] * 0.03)?.[2] ?? 0]); }
  }
  if (RIGS[kind]?.moves === 'beast') for (const [s, d] of [['L', 1], ['R', -1]] as const) for (const [paw, knee, hip, front] of [['forepaw', 'forearm', 'foreleg', 1], ['foot', 'shin', 'thigh', -1]] as const) {
    const zMid = (b.min[2] + b.max[2]) / 2, f = average((x, y, z) => (x - mid) * d > 0 && (z - zMid) * front > 0 && y < b.min[1] + size[1] * 0.07);
    if (!f) continue;
    const dx = f[0] - by.get(paw + s)!.at[0], dz = f[2] - by.get(paw + s)!.at[2]; for (const n of [paw, knee, hip]) { const j = by.get(n + s)!, k = n === hip ? 0.8 : 1; j.at = [j.at[0] + dx * k, j.at[1], j.at[2] + dz * k]; }
  }
  return { kind, rigid: !!RIGS[kind]?.rigid, joints };
}
export function autoWeights(d: Doc, rig: Rig, ids?: Set<string>): Doc {
  return { ...d, rig, nodes: d.nodes.map((n) => { if (ids && !ids.has(n.id) && n.mesh.skinIndex) return n; const put = (m: Mesh) => ({ ...m, ...skinWeights(m.position, rig.joints, { rigid: rig.rigid, only: n.bone && rig.joints.some((j) => j.name === n.bone) ? n.bone : null, index: m.index }) }); return { ...n, mesh: put(n.mesh), ...(n.shown ? { shown: put(n.shown) } : {}) }; }) };
}
/** Adds to, takes from or evens out one joint's hold on the points near `at`. */
export function paintWeights(m: Mesh, joint: number, at: V3, radius: number, strength: number, mode: 'add' | 'take' | 'even'): Mesh {
  if (!m.skinIndex) return m;
  const { of } = M.placesOf(m), index = m.skinIndex.slice(), weight = m.skinWeight!.slice(), near: number[] = [], sum = new Map<number, number>();
  for (let i = 0; i < of.length; i++) { const d = Math.hypot(m.position[i * 3]! - at[0], m.position[i * 3 + 1]! - at[1], m.position[i * 3 + 2]! - at[2]); if (d < radius) near.push(i); }
  if (mode === 'even') for (const i of near) for (let q = 0; q < 4; q++) sum.set(index[i * 4 + q]!, (sum.get(index[i * 4 + q]!) ?? 0) + weight[i * 4 + q]! / near.length);
  for (const i of near) {
    const d = Math.hypot(m.position[i * 3]! - at[0], m.position[i * 3 + 1]! - at[1], m.position[i * 3 + 2]! - at[2]), k = strength * (1 - (d / radius) ** 2), w = new Map<number, number>();
    for (let q = 0; q < 4; q++) if (weight[i * 4 + q]!) w.set(index[i * 4 + q]!, (w.get(index[i * 4 + q]!) ?? 0) + weight[i * 4 + q]!);
    if (mode === 'even') { for (const j of new Set([...w.keys(), ...sum.keys()])) w.set(j, (w.get(j) ?? 0) * (1 - k) + (sum.get(j) ?? 0) * k); }
    else { const old = w.get(joint) ?? 0, next = Math.max(0, Math.min(1, old + (mode === 'add' ? k : -k))), rest = 1 - old; if (rest < 1e-6 && mode === 'take') continue; for (const [j, v] of w) if (j !== joint) w.set(j, rest > 1e-6 ? v * (1 - next) / rest : 0); w.set(joint, next); }
    const top = [...w].filter((x) => x[1] > 0.004).sort((a, b) => b[1] - a[1]).slice(0, 4), all = top.reduce((s, x) => s + x[1], 0) || 1;
    for (let q = 0; q < 4; q++) { index[i * 4 + q] = top[q]?.[0] ?? 0; weight[i * 4 + q] = (top[q]?.[1] ?? 0) / all; }
  }
  return { ...m, skinIndex: index, skinWeight: weight };
}
/** Joints with one taken out: its children and its hold on the skin go to its parent. */
export function dropJoint(d: Doc, name: string): Doc {
  const rig = d.rig!, j = rig.joints.find((x) => x.name === name), at = rig.joints.findIndex((x) => x.name === name); if (!j?.parent) return d;
  const up = rig.joints.findIndex((x) => x.name === j.parent), to = rig.joints.map((_, i) => { const k = i === at ? up : i; return k > at ? k - 1 : k; }), fix = (m: Mesh): Mesh => (m.skinIndex ? { ...m, skinIndex: m.skinIndex.map((i) => to[i]!) } : m);
  return { ...d, rig: { ...rig, joints: rig.joints.filter((x) => x !== j).map((x) => (x.parent === name ? { ...x, parent: j.parent } : x)) }, clips: d.clips.map((c) => ({ ...c, tracks: c.tracks.filter((t) => t.joint !== name) })), nodes: d.nodes.map((n) => ({ ...n, mesh: fix(n.mesh), ...(n.shown ? { shown: fix(n.shown) } : {}) })) };
}

// ---------------------------------------------------------------- finding faults
export type Fault = { what: string; where: string; at?: number; amount: number };
/** Edges of a posed mesh that go through another part of it. */
function crossings(m: Mesh, position: Float32Array, most = 2500): Set<number> {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(position.slice(), 3)); g.setIndex(new THREE.BufferAttribute(m.index.slice(), 1));
  const bvh = new MeshBVH(g), out = new Set<number>(), n = M.faceCount(m), stepBy = Math.max(1, Math.floor(n / most)), a = new V(), b = new V(), ray = new THREE.Ray(), of = M.placesOf(m).of, idx = g.index!;
  for (let f = 0; f < n; f += stepBy) { const i = m.index[f * 3]!, j = m.index[f * 3 + 1]!; a.fromArray(position, i * 3); b.fromArray(position, j * 3); const l = a.distanceTo(b); if (l < 1e-5) continue; ray.origin.copy(a); ray.direction.copy(b).sub(a).divideScalar(l); const hit = bvh.raycastFirst(ray, THREE.DoubleSide, l * 0.02, l * 0.98); if (hit) { const c = [0, 1, 2].map((q) => of[idx.getX(hit.faceIndex! * 3 + q)]); if (!c.includes(of[i]) && !c.includes(of[j])) out.add(f); } }
  return out;
}
/** Bends every joint as far as it goes and measures what that does to the skin. */
export function stressRig(d: Doc): Fault[] {
  const rig = d.rig; if (!rig) return []; const out: Fault[] = [];
  for (const n of d.nodes) {
    const m = seen(n); if (!m.skinIndex) { out.push({ what: 'no joint holds it', where: n.name, amount: 1 }); continue; }
    let none = 0; for (let i = 0; i < m.skinWeight!.length; i += 4) if (Math.abs(m.skinWeight![i]! + m.skinWeight![i + 1]! + m.skinWeight![i + 2]! + m.skinWeight![i + 3]! - 1) > 0.01) none++;
    if (none) out.push({ what: 'points without a full hold', where: n.name, amount: none });
  }
  const rest = d.nodes.map((n) => { const m = seen(n); return { m, name: n.name, cross: crossings(m, m.position), rigid: !!n.bone }; }), all = M.bounds(rest.map((r) => r.m)), size = Math.hypot(...all.max.map((v, i) => v - all.min[i]!));
  for (const j of rig.joints) {
    if (!j.parent || /^(eye|grip|saddle|seat)/.test(j.name)) continue;
    const l = limitsOf(j), poses: V3[] = l ? [[l.min[0] * 0.8, 0, 0], [l.max[0] * 0.8, 0, 0], [0, 0, l.min[2] * 0.6], [0, 0, l.max[2] * 0.6]] : [[45, 0, 0], [-45, 0, 0], [0, 0, 45], [0, 0, -45]], i = rig.joints.indexOf(j);
    const bad = { flat: 0, long: 0, cross: 0, torn: 0 }; let touched = 0;
    for (const p of poses) {
      if (Math.hypot(...p) < 12) continue;
      const placed = placeJoints(rig, new Map([[j.name, { turn: turnFrom(rig, j, p) }]]));
      for (const r of rest) {
        const m = r.m; if (!m.skinIndex) continue; let any = false; for (let q = 0; q < m.skinIndex.length && !any; q++) any = m.skinIndex[q] === i && m.skinWeight![q]! > 0.3; if (!any) continue;
        const at = skinned(m, rig, placed), now = { ...m, position: at }; touched += M.faceCount(m); let flat = 0, long = 0, torn = 0;
        for (let f = 0; f < M.faceCount(m); f++) {
          const a0 = Math.hypot(...M.faceNormal(m, f)), a1 = Math.hypot(...M.faceNormal(now, f)); if (a0 > size * size * 1e-7 && a1 < a0 * 0.06) flat++;
          const [x, y] = [m.index[f * 3]!, m.index[f * 3 + 1]!], len = (q: ArrayLike<number>) => Math.hypot(q[x * 3]! - q[y * 3]!, q[x * 3 + 1]! - q[y * 3 + 1]!, q[x * 3 + 2]! - q[y * 3 + 2]!), was = len(m.position), is = len(at);
          if (is > was * 3.2 && is - was > size * 0.02) { long++; if (is - was > size * 0.12) torn++; }
        }
        let cross = 0; for (const f of crossings(m, at)) if (!r.cross.has(f)) cross++;
        bad.flat = Math.max(bad.flat, flat / M.faceCount(m)); bad.long = Math.max(bad.long, long / M.faceCount(m)); bad.cross = Math.max(bad.cross, cross / Math.min(2500, M.faceCount(m))); bad.torn = Math.max(bad.torn, torn / M.faceCount(m));
      }
    }
    if (!touched && roleOf(j.name) && !/^(jaw|ear|feeler|toe|shoulder)/.test(j.name)) out.push({ what: 'holds no skin', where: j.name, amount: 1 });
    if (bad.torn > 0.002) out.push({ what: 'pulls loose or wrongly held skin along', where: j.name, amount: bad.torn }); else if (bad.long > 0.01) out.push({ what: 'stretches the skin', where: j.name, amount: bad.long });
    if (bad.flat > 0.012) out.push({ what: 'makes the skin collapse', where: j.name, amount: bad.flat });
    if (bad.cross > 0.03) out.push({ what: 'pushes the skin through itself', where: j.name, amount: bad.cross });
  }
  return out.sort((a, b) => b.amount - a.amount);
}
export function inspectClip(d: Doc, c: Clip): Fault[] {
  const rig = d.rig; if (!rig) return []; const out: Fault[] = [], n = Math.max(12, Math.ceil(c.seconds * 30)), S = skeletonOf(rig), size = S.height, rest = placeJoints(rig, new Map());
  const frames = Array.from({ length: n + 1 }, (_, i) => placeJoints(rig, poseOf(c, i / n * c.seconds))), dt = c.seconds / n, feet = S.bones.filter((b) => b.role && FEET.test(b.role)), lying = /death|die|swim|fly|glide|jump|fall|climb/i.test(c.name + (c.preset ?? ''));
  let slide = 0, slideAt = 0, slideWho = '';
  for (const f of feet) for (let i = 1; i <= n; i++) {
    const a = frames[i - 1]![f.index]!.at, b = frames[i]![f.index]!.at, low = Math.min(0, ...feet.map((x) => frames[i]![x.index]!.at.y - x.at.y)); // in the air nothing stands
    if (b.y - f.at.y > low + size * 0.012 || a.y - f.at.y > low + size * 0.03) continue;
    const v = Math.hypot(b.x - a.x, b.z - a.z + (c.rootMotion ? 0 : c.speed * dt)) / dt; if (v > slide) { slide = v; slideAt = i * dt; slideWho = f.name; }
  }
  if (!lying && slide > Math.max(size * 0.45, c.speed * 0.6)) out.push({ what: `slides at ${slide.toFixed(1)} m/s while it stands`, where: slideWho, at: slideAt, amount: slide / size });
  let deep = 0, deepAt = 0, who = ''; rig.joints.forEach((j, q) => frames.forEach((f, i) => { const v = Math.min(...rest.map((r) => r.at.y)) - f[q]!.at.y; if (v > deep) { deep = v; deepAt = i * dt; who = j.name; } }));
  if (deep > size * 0.03) out.push({ what: `goes ${(deep * 100).toFixed(0)} cm into the ground`, where: who, at: deepAt, amount: deep / size });
  for (const j of rig.joints) {
    const t = c.tracks.find((x) => x.joint === j.name && x.what === 'turn'); if (!t) continue; const l = limitsOf(j); let over = 0, overAt = 0, fast = 0, fastAt = 0, last: THREE.Quaternion | null = null;
    for (let i = 0; i <= n; i++) { const q = new Q().fromArray(valueAt(t, i * dt)); if (l) { const g = degrees(rig, j, q); g.forEach((v, a) => { const o = Math.max(l.min[a]! - v, v - l.max[a]!); if (o > over && (a === 0 || Math.abs(g[0]!) < 80)) { over = o; overAt = i * dt; } }); } if (last) { const v = last.angleTo(q) * DEG / dt; if (v > fast) { fast = v; fastAt = i * dt; } } last = q; }
    if (over > 25) out.push({ what: `bends ${over.toFixed(0)}° further than a body can`, where: j.name, at: overAt, amount: over / 90 });
    if (fast > 2600 && !/wheel/.test(j.name)) out.push({ what: 'jumps from one pose to another', where: j.name, at: fastAt, amount: fast / 5000 });
    if (c.loop && !/wheel/.test(j.name)) { const gap = new Q().fromArray(valueAt(t, 0)).angleTo(new Q().fromArray(valueAt(t, c.seconds))) * DEG; if (gap > 4) out.push({ what: `does not end where it starts (${gap.toFixed(0)}°)`, where: j.name, at: c.seconds, amount: gap / 90 }); }
  }
  const big = d.nodes.filter((x) => !x.hidden && seen(x).skinIndex).sort((a, b) => M.faceCount(seen(b)) - M.faceCount(seen(a)))[0];
  if (big) { const m = seen(big), base = crossings(m, m.position, 1200); let worst = 0, at = 0; for (let i = 0; i < 6; i++) { const k = Math.round(i / 6 * n), hit = [...crossings(m, skinned(m, rig, frames[k]!), 1200)].filter((f) => !base.has(f)).length; if (hit > worst) { worst = hit; at = k * dt; } } if (worst > Math.min(1200, M.faceCount(m)) * 0.05) out.push({ what: 'the skin goes through itself', where: big.name, at, amount: worst / 1200 }); }
  return out.sort((a, b) => b.amount - a.amount);
}
/** Feet that go below where they stand are lifted back, by bending the leg. */
export function plantFeet(rig: Rig, c: Clip): { clip: Clip; fixed: number } {
  const S = skeletonOf(rig), feet = S.bones.filter((b) => b.role && /^(foot|forepaw)[LR]$/.test(b.role)), n = Math.max(8, Math.ceil(c.seconds * 24)); let out = c, fixed = 0;
  for (const f of feet) {
    const low = f.at.y - S.height * 0.004, bad: number[] = [], places = Array.from({ length: n + 1 }, (_, i) => placeJoints(rig, poseOf(c, i / n * c.seconds))[f.index]!.at);
    places.forEach((p, i) => { if (p.y < low) bad.push(i); }); if (!bad.length) continue;
    // every moment gets a key on this leg, so nothing moves between the ones that are mended
    const legs = new Map<string, number[][]>();
    for (let i = 0; i <= n; i++) { const pose = poseOf(c, i / n * c.seconds), p = places[i]!, fix = bad.includes(i) ? reach(rig, pose, f.name, [p.x, f.at.y, p.z]) : null; for (const j of [parentOf(rig, rig.joints[f.index]!), parentOf(rig, parentOf(rig, rig.joints[f.index]!) ?? rig.joints[f.index]!)]) if (j?.parent) { const l = legs.get(j.name) ?? []; l.push((fix?.get(j.name)?.turn ?? pose.get(j.name)?.turn ?? restLocal(rig, j).turn).toArray()); legs.set(j.name, l); } }
    for (const [joint, l] of legs) out = { ...out, tracks: [...out.tracks.filter((t) => !(t.joint === joint && t.what === 'turn')), thin({ joint, what: 'turn', times: l.map((_, i) => i / n * c.seconds), values: l.flat(), curve: 'linear' }, 0.3)] };
    fixed += bad.length;
  }
  return { clip: out, fixed };
}
