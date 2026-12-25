// Editing meshes: plain arrays in, new arrays out, so every step can be undone and tested without a screen.
// Points at the same place count as one point whatever their texture seams, so edits never tear a model open.
import * as THREE from 'three';
// @ts-expect-error it has no types
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION } from 'three-bvh-csg';

export type Mesh = { position: Float32Array; index: Uint32Array; normal?: Float32Array; uv?: Float32Array; color?: Float32Array; skinIndex?: Uint16Array; skinWeight?: Float32Array };
export type V3 = [number, number, number];
export type Faces = ReadonlySet<number>;
const WIDTH = { position: 3, normal: 3, uv: 2, color: 3, skinIndex: 4, skinWeight: 4 } as const;
type Attr = keyof typeof WIDTH;
const attrs = (m: Mesh) => (Object.keys(WIDTH) as Attr[]).filter((k) => m[k]);
export const faceCount = (m: Mesh) => m.index.length / 3;
export const pointCount = (m: Mesh) => m.position.length / 3;

type Places = { of: Uint32Array; count: number; at: Float32Array };
const places = new WeakMap<Float32Array, Places>();
/** Which place each vertex is at. */
export function placesOf(m: Mesh): Places {
  let p = places.get(m.position);
  if (p) return p;
  const n = pointCount(m), of = new Uint32Array(n), at: number[] = [], seen = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [m.position[i * 3]!, m.position[i * 3 + 1]!, m.position[i * 3 + 2]!], k = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    let g = seen.get(k);
    if (g === undefined) { seen.set(k, g = seen.size); at.push(x, y, z); }
    of[i] = g;
  }
  places.set(m.position, p = { of, count: seen.size, at: new Float32Array(at) });
  return p;
}
const cornersOf = (m: Mesh, f: number): V3 => [m.index[f * 3]!, m.index[f * 3 + 1]!, m.index[f * 3 + 2]!];
const point = (a: ArrayLike<number>, i: number): V3 => [a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export function faceNormal(m: Mesh, f: number): V3 { const [a, b, c] = cornersOf(m, f).map((i) => point(m.position, i)) as [V3, V3, V3]; return cross(sub(b, a), sub(c, a)); }

/** Collects vertices for a new mesh from an old one. */
class Build {
  out: Partial<Record<Attr, number[]>> = {};
  index: number[] = [];
  count = 0;
  keys: Attr[];
  from: Mesh;
  constructor(from: Mesh) { this.from = from; this.keys = attrs(from).filter((k) => k !== 'normal'); for (const k of this.keys) this.out[k] = []; }
  copy(i: number, at?: V3): number {
    for (const k of this.keys) { const w = WIDTH[k], src = this.from[k]!; for (let q = 0; q < w; q++) this.out[k]!.push(k === 'position' && at ? at[q]! : src[i * w + q]!); }
    return this.count++;
  }
  mix(a: number, b: number, t: number): number {
    for (const k of this.keys) {
      if (k === 'skinIndex' || k === 'skinWeight') continue;
      const w = WIDTH[k], src = this.from[k]!;
      for (let q = 0; q < w; q++) this.out[k]!.push(src[a * w + q]! + (src[b * w + q]! - src[a * w + q]!) * t);
    }
    if (this.from.skinIndex) {
      const sum = new Map<number, number>();
      for (const [v, s] of [[a, 1 - t], [b, t]] as const) for (let q = 0; q < 4; q++) { const j = this.from.skinIndex[v * 4 + q]!; sum.set(j, (sum.get(j) ?? 0) + this.from.skinWeight![v * 4 + q]! * s); }
      const top = [...sum].sort((x, y) => y[1] - x[1]).slice(0, 4), all = top.reduce((s, x) => s + x[1], 0) || 1;
      for (let q = 0; q < 4; q++) { this.out.skinIndex!.push(top[q]?.[0] ?? 0); this.out.skinWeight!.push((top[q]?.[1] ?? 0) / all); }
    }
    return this.count++;
  }
  all() { for (let i = 0; i < pointCount(this.from); i++) this.copy(i); }
  done(): Mesh { return compact(make(this.out, this.index)); }
}
function make(o: Partial<Record<Attr, ArrayLike<number>>>, index: ArrayLike<number>): Mesh {
  const m = { index: Uint32Array.from(index) } as Mesh;
  for (const k of Object.keys(o) as Attr[]) if (o[k]) (m as any)[k] = k === 'skinIndex' ? Uint16Array.from(o[k]!) : Float32Array.from(o[k]!);
  return m;
}
/** Without unused vertices and without triangles that have no area left. */
export function compact(m: Mesh): Mesh {
  const g = placesOf(m).of, to = new Int32Array(pointCount(m)).fill(-1), index: number[] = [], order: number[] = [];
  for (let f = 0; f < m.index.length; f += 3) {
    const [a, b, c] = [m.index[f]!, m.index[f + 1]!, m.index[f + 2]!];
    if (g[a] === g[b] || g[b] === g[c] || g[a] === g[c]) continue;
    for (const v of [a, b, c]) { if (to[v]! < 0) { to[v] = order.length; order.push(v); } index.push(to[v]!); }
  }
  return pick(m, order, index);
}
function pick(m: Mesh, order: ArrayLike<number>, index: ArrayLike<number>): Mesh {
  const out = { index: Uint32Array.from(index) } as Mesh;
  for (const k of attrs(m)) {
    const w = WIDTH[k], src = m[k]!, a = k === 'skinIndex' ? new Uint16Array(order.length * w) : new Float32Array(order.length * w);
    for (let i = 0; i < order.length; i++) for (let q = 0; q < w; q++) a[i * w + q] = src[order[i]! * w + q]!;
    (out as any)[k] = a;
  }
  return out;
}

/** Normals again: faces meeting at more than `angle` degrees get a hard edge. */
export function shade(m: Mesh, angle = 38): Mesh {
  const { of, count } = placesOf(m), n = faceCount(m), limit = Math.cos(angle * Math.PI / 180);
  const face = new Float32Array(n * 3), start = new Uint32Array(count + 1);
  for (let f = 0; f < n; f++) { face.set(faceNormal(m, f), f * 3); for (const v of cornersOf(m, f)) start[of[v]! + 1]!++; }
  for (let i = 1; i <= count; i++) start[i]! += start[i - 1]!;
  const fill = start.slice(), list = new Uint32Array(m.index.length);
  for (let f = 0; f < n; f++) for (const v of cornersOf(m, f)) list[fill[of[v]!]!++] = f;
  const len = new Float32Array(n);
  for (let f = 0; f < n; f++) len[f] = Math.hypot(face[f * 3]!, face[f * 3 + 1]!, face[f * 3 + 2]!);
  const seen = new Map<string, number>(), order: number[] = [], normal: number[] = [], index = new Uint32Array(m.index.length);
  for (let c = 0; c < m.index.length; c++) {
    const f = (c / 3) | 0, v = m.index[c]!, g = of[v]!;
    let x = 0, y = 0, z = 0;
    for (let q = start[g]!; q < start[g + 1]!; q++) {
      const o = list[q]!;
      if (o !== f && (face[f * 3]! * face[o * 3]! + face[f * 3 + 1]! * face[o * 3 + 1]! + face[f * 3 + 2]! * face[o * 3 + 2]!) < limit * len[f]! * len[o]!) continue;
      x += face[o * 3]!; y += face[o * 3 + 1]!; z += face[o * 3 + 2]!;
    }
    const l = Math.hypot(x, y, z) || 1, k = `${v}|${Math.round(x / l * 60)}|${Math.round(y / l * 60)}|${Math.round(z / l * 60)}`;
    let to = seen.get(k);
    if (to === undefined) { seen.set(k, to = order.length); order.push(v); normal.push(x / l, y / l, z / l); }
    index[c] = to;
  }
  return { ...pick({ ...m, normal: undefined }, order, index), normal: Float32Array.from(normal) };
}
/** Vertices that differ in nothing become one. */
export function join(m: Mesh, ignore: Attr[] = []): Mesh {
  const { of } = placesOf(m), keys = attrs(m).filter((k) => k !== 'position' && !ignore.includes(k)), seen = new Map<string, number>(), order: number[] = [], to = new Uint32Array(pointCount(m));
  for (let i = 0; i < to.length; i++) {
    let k = `${of[i]}`;
    for (const a of keys) for (let q = 0; q < WIDTH[a]; q++) k += `|${Math.round(m[a]![i * WIDTH[a] + q]! * 2000)}`;
    let g = seen.get(k);
    if (g === undefined) { seen.set(k, g = order.length); order.push(i); }
    to[i] = g;
  }
  const clean = { ...m };
  for (const k of ignore) delete (clean as any)[k];
  return pick(clean, order, m.index.map((v) => to[v]!));
}

// ---------------------------------------------------------------- choosing
type Edges = Map<number, number[]>;
const edgeCache = new WeakMap<Uint32Array, Edges>();
const edgeKey = (n: number, a: number, b: number) => (a < b ? a * n + b : b * n + a);
/** Faces at each edge, by place. */
function edgesOf(m: Mesh): Edges {
  let e = edgeCache.get(m.index);
  if (e) return e;
  const { of, count } = placesOf(m);
  e = new Map();
  for (let f = 0; f < faceCount(m); f++) { const c = cornersOf(m, f).map((v) => of[v]!); for (let q = 0; q < 3; q++) { const k = edgeKey(count, c[q]!, c[(q + 1) % 3]!); const l = e.get(k); if (l) l.push(f); else e.set(k, [f]); } }
  edgeCache.set(m.index, e);
  return e;
}
/** The flat or gently bent area around a face. 180: everything connected to it. */
export function region(m: Mesh, from: number, angle = 12): Set<number> {
  const e = edgesOf(m), { of, count } = placesOf(m), out = new Set([from]), todo = [from], limit = Math.cos(angle * Math.PI / 180), start = unit(faceNormal(m, from));
  while (todo.length) {
    const f = todo.pop()!, c = cornersOf(m, f).map((v) => of[v]!);
    for (let q = 0; q < 3; q++) for (const g of e.get(edgeKey(count, c[q]!, c[(q + 1) % 3]!))!) if (!out.has(g) && (angle >= 180 || dot(start, unit(faceNormal(m, g))) >= limit)) { out.add(g); todo.push(g); }
  }
  return out;
}
export function looseParts(m: Mesh): Set<number>[] {
  const left = new Set(Array.from({ length: faceCount(m) }, (_, i) => i)), out: Set<number>[] = [];
  while (left.size) { const part = region(m, left.values().next().value!, 180); for (const f of part) left.delete(f); out.push(part); }
  return out;
}
export function grow(m: Mesh, faces: Faces): Set<number> {
  const { of } = placesOf(m), at = placesIn(m, faces), out = new Set(faces);
  for (let f = 0; f < faceCount(m); f++) if (cornersOf(m, f).some((v) => at.has(of[v]!))) out.add(f);
  return out;
}
export function placesIn(m: Mesh, faces: Faces): Set<number> { const { of } = placesOf(m), out = new Set<number>(); for (const f of faces) for (const v of cornersOf(m, f)) out.add(of[v]!); return out; }

// ---------------------------------------------------------------- moving points
/** Moves places by their weight (0 to 1). Weights of skin and texture stay as they are. */
export function movePlaces(m: Mesh, weight: (place: number, at: V3) => number, to: (at: V3) => V3): Mesh {
  const { of, count, at } = placesOf(m), next = new Float32Array(count * 3);
  for (let g = 0; g < count; g++) { const p = point(at, g), w = weight(g, p); if (w > 0) { const q = to(p); for (let i = 0; i < 3; i++) next[g * 3 + i] = p[i]! + (q[i]! - p[i]!) * w; } else next.set(p, g * 3); }
  const position = new Float32Array(m.position.length);
  for (let i = 0; i < of.length; i++) for (let q = 0; q < 3; q++) position[i * 3 + q] = next[of[i]! * 3 + q]!;
  return { ...m, position };
}
export function transform(m: Mesh, matrix: THREE.Matrix4, only?: ReadonlySet<number>, soft = 0): Mesh {
  const v = new THREE.Vector3(), move = (p: V3): V3 => { v.set(...p).applyMatrix4(matrix); return [v.x, v.y, v.z]; };
  if (only) { const w = falloff(m, only, soft); return movePlaces(m, (g) => w(g), move); }
  const out = movePlaces(m, () => 1, move);
  if (m.normal) { const n = new Float32Array(m.normal.length), nm = new THREE.Matrix3().getNormalMatrix(matrix); for (let i = 0; i < n.length; i += 3) { v.fromArray(m.normal, i).applyMatrix3(nm).normalize().toArray(n, i); } out.normal = n; }
  if (matrix.determinant() < 0) { out.index = out.index.slice(); for (let f = 0; f < out.index.length; f += 3) { const t = out.index[f + 1]!; out.index[f + 1] = out.index[f + 2]!; out.index[f + 2] = t; } }
  return out;
}
/** 1 for the chosen places, fading to 0 over `soft` metres around them. */
export function falloff(m: Mesh, only: ReadonlySet<number>, soft: number): (place: number) => number {
  if (!soft) return (g) => (only.has(g) ? 1 : 0);
  const { at, count } = placesOf(m), cell = soft, grid = new Map<string, number[]>(), key = (p: V3) => p.map((v) => Math.floor(v / cell));
  for (const g of only) { const k = key(point(at, g)).join(); const l = grid.get(k); if (l) l.push(g); else grid.set(k, [g]); }
  const w = new Float32Array(count);
  for (let g = 0; g < count; g++) {
    if (only.has(g)) { w[g] = 1; continue; }
    const p = point(at, g), [x, y, z] = key(p) as V3;
    let d = soft;
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const o of grid.get([x + i, y + j, z + k].join()) ?? []) d = Math.min(d, Math.hypot(...sub(p, point(at, o))));
    const t = 1 - d / soft; w[g] = t * t * (3 - 2 * t);
  }
  return (g) => w[g]!;
}
function neighbours(m: Mesh): number[][] {
  const { of, count } = placesOf(m), out: Set<number>[] = Array.from({ length: count }, () => new Set());
  for (let f = 0; f < faceCount(m); f++) { const [a, b, c] = cornersOf(m, f).map((v) => of[v]!) as V3; out[a]!.add(b).add(c); out[b]!.add(a).add(c); out[c]!.add(a).add(b); }
  return out.map((s) => [...s]);
}
/** Taubin smoothing: evens the surface out without shrinking it. */
export function smooth(m: Mesh, times = 3, weight: (place: number, at: V3) => number = () => 1): Mesh {
  const near = neighbours(m), { at, count } = placesOf(m);
  let p = Float64Array.from(at);
  for (let go = 0; go < times * 2; go++) {
    const k = go % 2 ? -0.53 : 0.5, next = p.slice();
    for (let g = 0; g < count; g++) { const w = weight(g, point(at, g)); if (!w || !near[g]!.length) continue; for (let q = 0; q < 3; q++) { let s = 0; for (const o of near[g]!) s += p[o * 3 + q]!; next[g * 3 + q] = p[g * 3 + q]! + (s / near[g]!.length - p[g * 3 + q]!) * k * w; } }
    p = next;
  }
  return movePlaces(m, () => 1, ((i) => () => { const g = i++; return point(p, g); })(0));
}
/** The opposite: what differs from the smooth shape is made stronger. */
export function sharpen(m: Mesh, amount = 0.5, weight: (place: number, at: V3) => number = () => 1): Mesh {
  const soft = placesOf(smooth(m, 6)), at = placesOf(m).at;
  // both are in the same order, unless smoothing brought two places together
  if (soft.count * 3 !== at.length) return m;
  let i = 0;
  return movePlaces(m, weight, (p) => { while (point(at, i).some((v, q) => v !== p[q])) i++; const s = point(soft.at, i); return [0, 1, 2].map((q) => p[q]! + (p[q]! - s[q]!) * amount * 2) as V3; });
}
export function placeNormals(m: Mesh): Float32Array {
  const { of, count } = placesOf(m), n = new Float32Array(count * 3);
  for (let f = 0; f < faceCount(m); f++) { const v = faceNormal(m, f); for (const c of cornersOf(m, f)) for (let q = 0; q < 3; q++) n[of[c]! * 3 + q]! += v[q]!; }
  for (let g = 0; g < count; g++) n.set(unit(point(n, g)), g * 3);
  return n;
}
export function inflate(m: Mesh, by: number, weight: (place: number, at: V3) => number = () => 1): Mesh {
  const n = placeNormals(m); let g = 0; const order: number[] = [];
  const w = Array.from({ length: placesOf(m).count }, (_, i) => weight(i, point(placesOf(m).at, i)));
  w.forEach((x, i) => { if (x > 0) order.push(i); });
  return movePlaces(m, (i) => w[i]!, (p) => { const i = order[g++]!; return [0, 1, 2].map((q) => p[q]! + n[i * 3 + q]! * by) as V3; });
}

// ---------------------------------------------------------------- changing the faces
/** The rim of an area: edges with the area on one side only, in the direction its faces walk them. */
function rim(m: Mesh, faces: Faces): { a: number; b: number; f: number }[] {
  const { of, count } = placesOf(m), n = new Map<number, number>(), out: { a: number; b: number; f: number }[] = [];
  const each = (go: (a: number, b: number, f: number) => void) => { for (const f of faces) { const c = cornersOf(m, f); for (let q = 0; q < 3; q++) go(c[q]!, c[(q + 1) % 3]!, f); } };
  each((a, b) => { const k = edgeKey(count, of[a]!, of[b]!); n.set(k, (n.get(k) ?? 0) + 1); });
  each((a, b, f) => { if (n.get(edgeKey(count, of[a]!, of[b]!)) === 1) out.push({ a, b, f }); });
  return out;
}
/** Lifts an area to new places and closes the gap with a band. Returns the mesh and where the area is now. */
function lift(m: Mesh, faces: Faces, place: (vertex: number) => V3, low?: (vertex: number) => V3): { mesh: Mesh; faces: Set<number> } {
  const b = new Build(m), top = new Map<number, number>(), { of } = placesOf(m), drop = new Map<number, V3>();
  const edges = rim(m, faces);
  if (low) for (const e of edges) for (const v of [e.a, e.b]) drop.set(of[v]!, low(v));
  for (let i = 0; i < pointCount(m); i++) b.copy(i, drop.get(of[i]!));
  const up = (v: number) => { let t = top.get(v); if (t === undefined) top.set(v, t = b.copy(v, place(v))); return t; };
  const chosen = new Set<number>();
  for (let f = 0; f < faceCount(m); f++) { const c = cornersOf(m, f); if (faces.has(f)) { chosen.add(b.index.length / 3); b.index.push(...c.map(up)); } else b.index.push(...c); }
  for (const e of edges) b.index.push(e.a, e.b, up(e.b), e.a, up(e.b), up(e.a));
  const made = make(b.out, b.index);
  const { mesh, faces: now } = keepFaces(made, chosen);
  return { mesh, faces: now };
}
/** compact(), and where the chosen faces went. */
function keepFaces(m: Mesh, chosen: Faces): { mesh: Mesh; faces: Set<number> } {
  const g = placesOf(m).of, now = new Set<number>();
  let n = 0;
  for (let f = 0; f < faceCount(m); f++) { const [a, b, c] = cornersOf(m, f).map((v) => g[v]!) as V3; if (a === b || b === c || a === c) continue; if (chosen.has(f)) now.add(n); n++; }
  return { mesh: compact(m), faces: now };
}
function areaNormals(m: Mesh, faces: Faces): Map<number, V3> { // at each place, so that every face of the area moves by the same distance
  const { of } = placesOf(m), sum = new Map<number, V3[]>();
  for (const f of faces) { const n = unit(faceNormal(m, f)); for (const v of cornersOf(m, f)) { const l = sum.get(of[v]!) ?? []; if (!l.some((o) => dot(o, n) > 0.999)) l.push(n); sum.set(of[v]!, l); } }
  return new Map([...sum].map(([g, l]) => { const n = unit(l.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0] as V3)), k = Math.max(0.4, Math.min(...l.map((o) => dot(o, n)))); return [g, [n[0] / k, n[1] / k, n[2] / k] as V3]; }));
}
export function extrude(m: Mesh, faces: Faces, by: number) {
  const n = areaNormals(m, faces), { of } = placesOf(m);
  return lift(m, faces, (v) => { const p = point(m.position, v), d = n.get(of[v]!)!; return [p[0] + d[0] * by, p[1] + d[1] * by, p[2] + d[2] * by]; });
}
function inward(m: Mesh, faces: Faces): Map<number, V3> {
  const { of } = placesOf(m), at = new Map<number, V3[]>();
  for (const e of rim(m, faces)) { const d = unit(cross(unit(faceNormal(m, e.f)), sub(point(m.position, e.b), point(m.position, e.a)))); for (const v of [e.a, e.b]) at.set(of[v]!, [...(at.get(of[v]!) ?? []), d]); }
  return new Map([...at].map(([g, l]) => { const s = l.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [0, 0, 0] as V3), k = Math.max(0.3, 1 + (l.length > 1 ? dot(l[0]!, l[1]!) : 1)); return [g, [s[0] / k, s[1] / k, s[2] / k] as V3]; }));
}
export function inset(m: Mesh, faces: Faces, by: number) {
  const d = inward(m, faces), { of } = placesOf(m);
  return lift(m, faces, (v) => { const p = point(m.position, v), o = d.get(of[v]!); return o ? [p[0] + o[0] * by, p[1] + o[1] * by, p[2] + o[2] * by] : p; });
}
/** Cuts the corner around an area: its rim moves in by `by`, and what it stood on comes down by as much. */
export function bevel(m: Mesh, faces: Faces, by: number) {
  const d = inward(m, faces), n = areaNormals(m, faces), { of } = placesOf(m);
  return lift(m, faces, (v) => { const p = point(m.position, v), o = d.get(of[v]!); return o ? [p[0] + o[0] * by, p[1] + o[1] * by, p[2] + o[2] * by] : p; },
    (v) => { const p = point(m.position, v), o = unit(n.get(of[v]!)!); return [p[0] - o[0] * by, p[1] - o[1] * by, p[2] - o[2] * by]; });
}
/** New edges all the way round where a plane goes through. side: keep only what is in front (1) or behind (-1). */
export function cut(m: Mesh, normal: V3, offset: number, side = 0): Mesh {
  const b = new Build(m), n = unit(normal), eps = 1e-6, d = new Float64Array(pointCount(m)), made = new Map<number, number>();
  b.all();
  for (let i = 0; i < d.length; i++) { const v = dot(point(m.position, i), n) - offset; d[i] = Math.abs(v) < eps ? 0 : v; }
  const mid = (i: number, j: number) => { const k = edgeKey(d.length, i, j); let v = made.get(k); if (v === undefined) { const [p, q] = i < j ? [i, j] : [j, i]; made.set(k, v = b.mix(p, q, d[p]! / (d[p]! - d[q]!))); } return v; };
  const add = (s: number, ...t: number[]) => { if (!side || s === 0 || Math.sign(s) === side) b.index.push(...t); };
  for (let f = 0; f < faceCount(m); f++) {
    const c = cornersOf(m, f), s = c.map((v) => Math.sign(d[v]!));
    if (!(s.includes(1) && s.includes(-1))) { add(s.find((x) => x) ?? 0, ...c); continue; }
    if (s.includes(0)) { const z = s.indexOf(0), [o, p, q] = [c[z]!, c[(z + 1) % 3]!, c[(z + 2) % 3]!], x = mid(p, q); add(d[p]!, o, p, x); add(d[q]!, o, x, q); continue; }
    const one = s.findIndex((x) => s.filter((y) => y === x).length === 1), [o, p, q] = [c[one]!, c[(one + 1) % 3]!, c[(one + 2) % 3]!], x = mid(o, p), y = mid(o, q);
    add(d[o]!, o, x, y); add(d[p]!, x, p, q, x, q, y);
  }
  return b.done();
}
/** Splits every triangle of an area into four; the ones beside it are split to match, so nothing opens. */
export function subdivide(m: Mesh, faces?: Faces, round = false): Mesh {
  const { of, count } = placesOf(m), marked = new Set<number>(), b = new Build(m), made = new Map<number, number>();
  for (let f = 0; f < faceCount(m); f++) if (!faces || faces.has(f)) { const c = cornersOf(m, f); for (let q = 0; q < 3; q++) marked.add(edgeKey(count, of[c[q]!]!, of[c[(q + 1) % 3]!]!)); }
  b.all();
  const mid = (i: number, j: number) => { const k = edgeKey(pointCount(m), i, j); let v = made.get(k); if (v === undefined) made.set(k, v = b.mix(Math.min(i, j), Math.max(i, j), 0.5)); return v; };
  for (let f = 0; f < faceCount(m); f++) {
    const c = cornersOf(m, f), on = [0, 1, 2].map((q) => marked.has(edgeKey(count, of[c[q]!]!, of[c[(q + 1) % 3]!]!))), n = on.filter(Boolean).length;
    if (!n) { b.index.push(...c); continue; }
    if (n === 3) { const [x, y, z] = [mid(c[0], c[1]), mid(c[1], c[2]), mid(c[2], c[0])]; b.index.push(c[0], x, z, x, c[1], y, z, y, c[2], x, y, z); continue; }
    if (n === 1) { const q = on.indexOf(true), [o, p, r] = [c[q]!, c[(q + 1) % 3]!, c[(q + 2) % 3]!], x = mid(o, p); b.index.push(o, x, r, x, p, r); continue; }
    const q = on.indexOf(false), [o, p, r] = [c[q]!, c[(q + 1) % 3]!, c[(q + 2) % 3]!], x = mid(p, r), y = mid(r, o); // o-p is whole
    b.index.push(o, p, x, o, x, y, y, x, r);
  }
  const out = b.done();
  if (!round) return out;
  const only = faces && new Set([...placesIn(m, faces)].map((g) => point(placesOf(m).at, g).map((v) => Math.round(v * 1e5)).join()));
  return smooth(out, 2, only ? (_, at) => (only.has(at.map((v) => Math.round(v * 1e5)).join()) ? 1 : 0.5) : undefined);
}
export function mirror(m: Mesh, axis: 0 | 1 | 2 = 0, at = 0, swap?: number[]): Mesh {
  const n: V3 = [0, 0, 0]; n[axis] = 1;
  const half = cut(m, n, at, 1), flip = new THREE.Matrix4().makeScale(axis === 0 ? -1 : 1, axis === 1 ? -1 : 1, axis === 2 ? -1 : 1);
  if (!half.index.length) return m;
  flip.setPosition(axis === 0 ? 2 * at : 0, axis === 1 ? 2 * at : 0, axis === 2 ? 2 * at : 0);
  const other = transform(half, flip);
  if (swap && other.skinIndex) other.skinIndex = other.skinIndex.map((j) => swap[j] ?? j);
  return merge([half, other]);
}
export function merge(list: Mesh[]): Mesh {
  const keys = (Object.keys(WIDTH) as Attr[]).filter((k) => list.some((m) => m[k])), out: Partial<Record<Attr, number[]>> = {}, index: number[] = [];
  for (const k of keys) out[k] = [];
  let base = 0;
  for (const m of list) {
    const n = pointCount(m);
    for (const k of keys) { const src = m[k]; if (src) for (let i = 0; i < src.length; i++) out[k]!.push(src[i]!); else for (let i = 0; i < n * WIDTH[k]; i++) out[k]!.push(k === 'color' ? 1 : k === 'skinWeight' && i % 4 === 0 ? 1 : 0); }
    for (const i of m.index) index.push(i + base);
    base += n;
  }
  return make(out, index);
}
export function take(m: Mesh, faces: Faces, inside = true): Mesh {
  const index: number[] = [];
  for (let f = 0; f < faceCount(m); f++) if (faces.has(f) === inside) index.push(...cornersOf(m, f));
  return compact({ ...m, index: Uint32Array.from(index) });
}
/** Points closer than `distance` become one. */
export function weld(m: Mesh, distance: number): Mesh {
  const { at, count } = placesOf(m), to = new Int32Array(count).fill(-1), grid = new Map<string, number[]>(), sum: { p: V3; n: number }[] = [];
  for (let g = 0; g < count; g++) {
    const p = point(at, g), k = p.map((v) => Math.floor(v / distance));
    let best = -1;
    for (let i = -1; i < 2 && best < 0; i++) for (let j = -1; j < 2 && best < 0; j++) for (let l = -1; l < 2 && best < 0; l++) for (const o of grid.get([k[0]! + i, k[1]! + j, k[2]! + l].join()) ?? []) if (Math.hypot(...sub(p, point(at, o))) < distance) { best = o; break; }
    if (best < 0) { to[g] = sum.length; sum.push({ p, n: 1 }); const c = k.join(), l = grid.get(c); if (l) l.push(g); else grid.set(c, [g]); } else { to[g] = to[best]!; const s = sum[to[g]!]!; s.p = [0, 1, 2].map((q) => (s.p[q]! * s.n + p[q]!) / (s.n + 1)) as V3; s.n++; }
  }
  let i = 0;
  return compact(movePlaces(m, () => 1, () => sum[to[i++]!]!.p));
}

/** Fewer triangles where they are missed least. Seams, skins and textures stay right because no vertex moves. */
export async function decimate(m: Mesh, target: number): Promise<Mesh> {
  await MeshoptSimplifier.ready;
  if (target >= faceCount(m)) return m;
  const clean = join(m, ['normal']), want = Math.max(4, Math.round(target)) * 3;
  let [index] = MeshoptSimplifier.simplify(clean.index, clean.position, 3, want, 1, []);
  // seams can hold it up far above the target; then the shape goes before the seam
  if (index.length > want * 1.3) { const [rough] = MeshoptSimplifier.simplifySloppy(clean.index, clean.position, 3, null, want, 1); if (rough.length > want * 0.3) index = rough; }
  return compact({ ...clean, index: Uint32Array.from(index) });
}

export type BooleanKind = 'union' | 'subtract' | 'intersect';
export function boolean(a: Mesh, b: Mesh, kind: BooleanKind): Mesh {
  const keys = (['uv', 'color', 'skinIndex', 'skinWeight'] as const).filter((k) => a[k]);
  const brush = (m: Mesh) => {
    const full = merge([m, { ...a, index: new Uint32Array(0), position: new Float32Array(0), normal: undefined, uv: a.uv && new Float32Array(0), color: a.color && new Float32Array(0), skinIndex: undefined, skinWeight: undefined }]);
    const g = toGeometry(full.normal ? full : shade(full)); g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight');
    for (const k of ['uv', 'color'] as const) if (!keys.includes(k)) g.deleteAttribute(k);
    const x = new Brush(g); x.updateMatrixWorld(true); return x;
  };
  const e = new Evaluator();
  e.useGroups = false; e.attributes = ['position', 'normal', ...keys.filter((k) => k === 'uv' || k === 'color')];
  const g = e.evaluate(brush(a), brush(b), { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION }[kind]).geometry;
  const out = compact(join(fromGeometry(g)));
  if (!out.index.length) throw new Error('Nothing is left after that');
  return a.skinIndex ? copySkin(a, out) : out;
}
/** Weights from the nearest point of another mesh. */
export function copySkin(from: Mesh, to: Mesh): Mesh {
  const size = Math.max(1e-4, Math.max(...[0, 1, 2].map((q) => { const b = bounds(from); return b.max[q]! - b.min[q]!; })) / 24), grid = new Map<string, number[]>(), key = (p: V3) => p.map((v) => Math.floor(v / size)) as V3;
  for (let i = 0; i < pointCount(from); i++) { const k = key(point(from.position, i)).join(), l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); }
  const n = pointCount(to), skinIndex = new Uint16Array(n * 4), skinWeight = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const p = point(to.position, i), [x, y, z] = key(p); let best = 0, gap = Infinity;
    for (let r = 1; r < 26 && gap === Infinity; r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) { if (r > 1 && Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) < r) continue; for (const o of grid.get([x + a, y + b, z + c].join()) ?? []) { const d = Math.hypot(...sub(p, point(from.position, o))); if (d < gap) { gap = d; best = o; } } }
    skinIndex.set(from.skinIndex!.subarray(best * 4, best * 4 + 4), i * 4); skinWeight.set(from.skinWeight!.subarray(best * 4, best * 4 + 4), i * 4);
  }
  return { ...to, skinIndex, skinWeight };
}

// ---------------------------------------------------------------- in and out, and measuring
export function toGeometry(m: Mesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const k of attrs(m)) g.setAttribute(k, new THREE.BufferAttribute(m[k]!, WIDTH[k]));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  return g;
}
export function fromGeometry(g: THREE.BufferGeometry): Mesh {
  const n = g.attributes.position!.count, range = g.drawRange, all = g.index ? g.index.count : n, end = Math.min(all, range.start + range.count);
  const m = { index: new Uint32Array(end - range.start) } as Mesh;
  for (let i = range.start; i < end; i++) m.index[i - range.start] = g.index ? g.index.getX(i) : i;
  for (const k of Object.keys(WIDTH) as Attr[]) {
    const a = g.attributes[k]; if (!a) continue;
    const w = WIDTH[k], out = k === 'skinIndex' ? new Uint16Array(n * w) : new Float32Array(n * w);
    for (let i = 0; i < n; i++) for (let q = 0; q < w; q++) out[i * w + q] = a.getComponent(i, q);
    (m as any)[k] = out;
  }
  return m;
}
export function bounds(m: Mesh | Mesh[]): { min: V3; max: V3 } {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const x of Array.isArray(m) ? m : [m]) for (let i = 0; i < x.position.length; i++) { const v = x.position[i]!, q = i % 3; if (v < min[q]!) min[q] = v; if (v > max[q]!) max[q] = v; }
  return min[0] === Infinity ? { min: [0, 0, 0], max: [0, 0, 0] } : { min, max };
}
export function check(m: Mesh): { open: number; loose: number } {
  let open = 0;
  for (const l of edgesOf(m).values()) if (l.length !== 2) open++;
  return { open, loose: looseParts(m).length };
}

/** Upright boxes that fill a shape, for walls: the most a game can bump into here. */
export function fitBoxes(meshes: Mesh[], most = 12, detail = 10): number[][] {
  const b = bounds(meshes), span = b.max.map((v, i) => Math.max(0.02, v - b.min[i]!)) as V3, cell = Math.max(...span) / detail, n = span.map((s) => Math.max(1, Math.ceil(s / cell))) as V3, size = span.map((s, i) => s / n[i]!) as V3;
  const full = new Uint8Array(n[0] * n[1] * n[2]), id = (x: number, y: number, z: number) => x + y * n[0] + z * n[0] * n[1];
  for (const m of meshes) for (let f = 0; f < faceCount(m); f++) { // points spread over every triangle
    const [p, q, r] = cornersOf(m, f).map((i) => point(m.position, i)) as [V3, V3, V3], k = Math.min(40, Math.ceil(Math.max(Math.hypot(...sub(q, p)), Math.hypot(...sub(r, p)), Math.hypot(...sub(r, q))) / Math.min(...size) * 1.5));
    for (let i = 0; i <= k; i++) for (let j = 0; j <= k - i; j++) { const c = [0, 1, 2].map((a) => Math.min(n[a]! - 1, Math.max(0, Math.floor((p[a]! + (q[a]! - p[a]!) * i / k + (r[a]! - p[a]!) * j / k - b.min[a]!) / size[a]! - 1e-6)))) as V3; full[id(...c)] = 1; }
  }
  // what the air outside cannot reach is inside, and is filled
  const air = new Uint8Array(full.length), todo: V3[] = [];
  const visit = (x: number, y: number, z: number) => { if (x < 0 || y < 0 || z < 0 || x >= n[0] || y >= n[1] || z >= n[2]) return; const i = id(x, y, z); if (!full[i] && !air[i]) { air[i] = 1; todo.push([x, y, z]); } };
  for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) if (!x || !y || !z || x === n[0] - 1 || y === n[1] - 1 || z === n[2] - 1) visit(x, y, z);
  while (todo.length) { const [x, y, z] = todo.pop()!; visit(x + 1, y, z); visit(x - 1, y, z); visit(x, y + 1, z); visit(x, y - 1, z); visit(x, y, z + 1); visit(x, y, z - 1); }
  for (let i = 0; i < full.length; i++) if (!air[i]) full[i] = 1;
  const out: number[][] = [];
  while (out.length < most) {
    let best: number[] | null = null, vol = 0;
    for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++) {
      if (full[id(x, y, z)] !== 1) continue;
      const e = [x, y, z] as V3, ok = (a: number) => { for (let k = z; k <= (a === 2 ? e[2] + 1 : e[2]); k++) for (let j = y; j <= (a === 1 ? e[1] + 1 : e[1]); j++) for (let i = x; i <= (a === 0 ? e[0] + 1 : e[0]); i++) if (i >= n[0] || j >= n[1] || k >= n[2] || !full[id(i, j, k)]) return false; return true; };
      for (let any = true; any;) { any = false; for (const a of [0, 2, 1]) if (ok(a)) { e[a]!++; any = true; } }
      const v = (e[0] - x + 1) * (e[1] - y + 1) * (e[2] - z + 1); if (v > vol) { vol = v; best = [x, y, z, ...e]; }
    }
    if (!best) break;
    for (let z = best[2]!; z <= best[5]!; z++) for (let y = best[1]!; y <= best[4]!; y++) for (let x = best[0]!; x <= best[3]!; x++) full[id(x, y, z)] = 2;
    out.push([...[0, 1, 2].map((a) => b.min[a]! + (best![a]! + best![a + 3]! + 1) / 2 * size[a]!), ...[0, 1, 2].map((a) => (best![a + 3]! - best![a]! + 1) * size[a]!)].map((v) => Math.round(v * 1000) / 1000));
  }
  return out;
}
