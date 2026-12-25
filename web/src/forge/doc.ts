// The model being worked on. Never changed in place: every edit makes a new Doc that shares what did not change,
// so undo and named versions cost almost nothing.
import * as THREE from 'three';
import { cleanRecipe, fitRig, RIGS, sculpt, skinWeights } from '../../../engine/forge.js';
import type { Recipe, Rule, State } from '../../../engine/forge.js';
import * as M from './mesh.ts';
import type { Mesh, V3 } from './mesh.ts';
import { DEFAULTS, NO_WEAR } from './paint.ts';
import type { Paint, Surface } from './paint.ts';

export type Pic = { id: string; width: number; height: number; data: Uint8ClampedArray; alpha?: boolean };
export const MAPS = ['base', 'normal', 'orm', 'glow', 'height'] as const;
export type MapName = (typeof MAPS)[number];
export type Mat = {
  id: string; name: string; color: string; metal: number; rough: number; glow: string; glowPower: number; alpha: number; clip: number; double: boolean;
  bumpPower: number; shadePower: number; tint: boolean; paint: Paint | null; maps: Partial<Record<MapName, Pic>>;
};
export type Mod = { id: string; kind: 'mirror' | 'subdivide' | 'smooth' | 'simplify' | 'inflate' | 'array'; on: boolean; amount: number };
export type Node = { id: string; name: string; hidden: boolean; mat: string; mesh: Mesh; mods: Mod[]; shown?: Mesh; angle: number; pivot?: V3; bone?: string; /** Changed by hand since its recipe. */ own?: boolean };
export type RJoint = { name: string; parent: string | null; at: V3; rest?: [number, number, number, number]; min?: V3; max?: V3 };
export type Rig = { kind: string; rigid: boolean; joints: RJoint[] };
export type Curve = 'linear' | 'smooth' | 'step';
export type Track = { joint: string; what: 'turn' | 'move'; times: number[]; values: number[]; curve: Curve };
export type ClipEvent = { at: number; sound?: string; burst?: string };
export type Clip = { id: string; name: string; seconds: number; loop: boolean; speed: number; tracks: Track[]; events: ClipEvent[]; preset?: string; prompt?: string; rootMotion?: boolean };
export type Behaviour = { kind: string; numbers: Record<string, number>; words: Record<string, string>; walls: number; states?: Record<string, State>; rules?: Rule[] };
export type Doc = { name: string; nodes: Node[]; mats: Mat[]; rig: Rig | null; clips: Clip[]; behaviour: Behaviour; recipe: Recipe | null };

let count = 0;
export const uid = (p = 'n') => `${p}${Date.now().toString(36).slice(-5)}${(count++).toString(36)}`;
export const newMat = (o: Partial<Mat> = {}): Mat => ({ id: uid('m'), name: 'Material', color: '#b9b2a6', metal: 0, rough: 0.8, glow: '#000000', glowPower: 1, alpha: 1, clip: 0, double: false, bumpPower: 1, shadePower: 1, tint: false, paint: null, maps: {}, ...o });
export const newNode = (name: string, mesh: Mesh, mat: string, o: Partial<Node> = {}): Node => ({ id: uid(), name, hidden: false, mat, mesh, mods: [], angle: 38, ...o });
export const emptyDoc = (): Doc => ({ name: 'Untitled', nodes: [], mats: [], rig: null, clips: [], behaviour: { kind: 'static', numbers: {}, words: {}, walls: 8 }, recipe: null });
export const seen = (n: Node): Mesh => n.shown ?? n.mesh;
/** Changes one node; what it shows is worked out again. */
export const editNode = (d: Doc, id: string, change: Partial<Node> | ((n: Node) => Partial<Node>)): Doc => ({ ...d, nodes: d.nodes.map((n) => (n.id === id ? { ...n, ...(typeof change === 'function' ? change(n) : change) } : n)) });
export const freeName = (name: string, used: string[]) => { let n = name, i = 2; while (used.includes(n)) n = `${name} ${i++}`; return n; };

/** The same values all the way down, so that setting them again is not a change. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (ArrayBuffer.isView(a)) { const x = a as unknown as Uint8Array, y = b as unknown as Uint8Array; if (a.constructor !== b.constructor || x.length !== y.length) return false; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k in x) if (!same(x[k], y[k])) return false;
  for (const k in y) if (!(k in x) && y[k] !== undefined) return false;
  return true;
}
/** How long a named change waits for its next part. */
const PAUSE = 800;

export class Store {
  doc: Doc; past: Doc[] = []; future: Doc[] = []; versions: { name: string; at: number; doc: Doc }[] = []; saved: Doc;
  private listeners = new Set<() => void>();
  /** The continuous change that may still grow: its name and when it last moved. */
  private joined: { name: string; at: number } | null = null;
  now: () => number;
  constructor(doc = emptyDoc(), now: () => number = Date.now) { this.doc = this.saved = doc; this.now = now; }
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  get = () => this.doc;
  private tell() { for (const f of this.listeners) f(); }
  /**
   * A change is a step for Undo. how = true: part of the step before it, like the rest of a drag. A string names a
   * continuous change, like a slider: changes with the same name that follow each other closely are one step.
   */
  set(doc: Doc, how: boolean | string = false, at = this.now()) {
    if (same(doc, this.doc)) return;
    const name = typeof how === 'string' ? how : '';
    if (how !== true && !(name && this.joined?.name === name && at - this.joined.at <= PAUSE)) { this.past.push(this.doc); if (this.past.length > 80) this.past.shift(); }
    this.joined = name ? { name, at } : null; this.future = []; this.doc = doc; this.tell();
  }
  undo() { this.joined = null; const d = this.past.pop(); if (d) { this.future.push(this.doc); this.doc = d; this.tell(); } }
  redo() { this.joined = null; const d = this.future.pop(); if (d) { this.past.push(this.doc); this.doc = d; this.tell(); } }
  keep(name: string) { this.joined = null; this.versions = [{ name, at: Date.now(), doc: this.doc }, ...this.versions].slice(0, 30); this.tell(); }
}

/** What a node looks like after its modifiers. They can be changed or taken off at any time. */
export async function runMods(n: Node, swap?: number[]): Promise<Node> {
  const on = n.mods.filter((m) => m.on);
  if (!on.length) { const { shown: _, ...rest } = n; return rest; }
  let m = n.mesh;
  for (const mod of on) {
    if (mod.kind === 'mirror') m = M.mirror(m, 0, 0, swap);
    else if (mod.kind === 'subdivide') { for (let i = 0; i < Math.min(3, mod.amount); i++) if (M.faceCount(m) < 150_000) m = M.subdivide(m, undefined, true); }
    else if (mod.kind === 'smooth') m = M.smooth(m, Math.max(1, Math.round(mod.amount)));
    else if (mod.kind === 'simplify') m = await M.decimate(m, M.faceCount(m) * mod.amount);
    else if (mod.kind === 'inflate') m = M.inflate(m, mod.amount);
    else { const b = M.bounds(m), w = b.max[0] - b.min[0]; m = M.merge(Array.from({ length: Math.min(20, Math.max(1, Math.round(mod.amount))) }, (_, i) => M.transform(m, new THREE.Matrix4().makeTranslation(w * i, 0, 0)))); }
  }
  return { ...n, shown: M.shade(m, n.angle) };
}
export const mirrorJoints = (rig: Rig | null) => rig?.joints.map((j) => { const o = /L$/.test(j.name) ? j.name.replace(/L$/, 'R') : /R$/.test(j.name) ? j.name.replace(/R$/, 'L') : j.name, i = rig.joints.findIndex((k) => k.name === o); return i < 0 ? rig.joints.indexOf(j) : i; });

// ---------------------------------------------------------------- recipes
/** A recipe as an editable model. `keep`: what an earlier version of it had, so a changed part does not lose the rest. */
export function fromRecipe(raw: unknown, keep?: Doc, made: ReturnType<typeof sculpt> = sculpt(raw)): Doc {
  const r = made.recipe, mats: Mat[] = Object.entries(r.materials).map(([name, m]) => {
    const old = keep?.mats.find((x) => x.name === name), was = keep?.recipe?.materials[name];
    if (old && JSON.stringify(was) === JSON.stringify(m)) return old;
    const std = DEFAULTS[m.surface as Surface];
    return newMat({ name, paint: std ? { surface: m.surface as Surface, color: m.color, metal: m.metal, rough: m.rough, scale: std.scale, bump: std.bump, wear: NO_WEAR, seed: 1 } : null, color: m.color, metal: m.metal, rough: m.rough, ...(m.glow ? { glow: m.glow } : {}), alpha: m.alpha ?? 1 });
  });
  const rig: Rig | null = r.rig ? { kind: r.rig, rigid: !!RIGS[r.rig]!.rigid, joints: fitRig(r.rig, made.box, r.joints).map((j) => ({ ...j, at: j.at as V3 })) } : null;
  const sameRig = JSON.stringify(rig?.joints) === JSON.stringify(keep?.rig?.joints);
  const same = (name: string) => JSON.stringify(keep?.recipe?.materials[name]) === JSON.stringify(r.materials[name]), extra: Mat[] = [];
  const nodes = made.parts.map((p) => {
    const old = keep?.nodes.find((n) => n.name === p.name), before = partOf(keep?.recipe, p.name), now = partOf(r, p.name);
    const mat = mats.find((m) => m.name === p.mat)!;
    const worn = old && same(p.mat) && before?.mat === p.mat ? keep!.mats.find((m) => m.id === old.mat) : undefined; // the material it has now, perhaps painted
    if (old && sameRig && JSON.stringify(before) === JSON.stringify(now)) { // untouched: byte for byte what it was
      if (worn && !mats.includes(worn) && !extra.includes(worn)) extra.push(worn);
      return { ...old, mat: (worn ?? mat).id };
    }
    let own = mat;
    if (worn && (worn.maps.base || worn !== mat)) extra.push(own = { ...worn, id: uid('m'), maps: {} }); // same material, but its pictures were made for the old shape
    let mesh: Mesh = { position: p.position, normal: p.normal, index: p.index, ...(p.color ? { color: p.color } : {}) };
    if (rig) mesh = { ...mesh, ...skinWeights(p.position, rig.joints, { rigid: rig.rigid, only: p.bone, index: p.index }) };
    if (p.color && !own.paint) own.tint = true;
    return newNode(p.name, mesh, own.id, { angle: r.flat ? 1 : 38, ...(p.bone ? { bone: p.bone } : {}), ...(old ? { id: old.id, hidden: old.hidden } : {}) });
  });
  // painted parts carry their own colour
  for (const m of mats) if (m.tint && r.parts.filter((p) => p.mat === m.name).every((p) => p.shapes.every((s) => s.color))) m.color = '#ffffff';
  return { ...(keep ?? emptyDoc()), name: r.name, nodes, mats: [...mats, ...extra].filter((m) => nodes.some((n) => n.mat === m.id)), rig, clips: keep && sameRig ? keep.clips : [], recipe: r };
}
/** The part of a recipe a mesh came from; the second half of a mirrored part has a name of its own. */
export const partOf = (r: Recipe | null | undefined, name: string) => r?.parts.find((x) => x.name === name) ?? r?.parts.find((x) => x.mirror && (`${x.name} R` === name || (/L$/.test(x.name) && x.name.replace(/L$/, 'R') === name)));
export const recipeOf = (d: Doc) => (d.recipe ? cleanRecipe(d.recipe) : null);

// ---------------------------------------------------------------- numbers
export type Stats = { points: number; triangles: number; meshes: number; materials: number; bones: number; draws: number; textures: number; textureBytes: number; meshBytes: number; size: V3; frame: number };
export function measure(d: Doc): Stats {
  const on = d.nodes.filter((n) => !n.hidden), meshes = on.map(seen), used = new Set(on.map((n) => n.mat)), pics = new Set<Pic>();
  for (const m of d.mats) if (used.has(m.id)) for (const k of ['base', 'normal', 'orm', 'glow'] as const) if (m.maps[k]) pics.add(m.maps[k]!);
  const b = M.bounds(meshes), points = meshes.reduce((s, m) => s + M.pointCount(m), 0), triangles = meshes.reduce((s, m) => s + M.faceCount(m), 0);
  return { points, triangles, meshes: on.length, materials: used.size, bones: d.rig?.joints.length ?? 0, draws: on.length * 2, textures: pics.size,
    textureBytes: [...pics].reduce((s, p) => s + p.width * p.height * 4 * 4 / 3, 0), meshBytes: meshes.reduce((s, m) => s + Object.values(m).reduce((t, a) => t + (a?.byteLength ?? 0), 0), 0),
    size: b.max.map((v, i) => v - b.min[i]!) as V3, frame: 0 };
}
/** The model with its feet on the floor and its middle over the origin; joints and movements go along. */
export function recentre(d: Doc, by?: V3): Doc {
  const b = M.bounds(d.nodes.map(seen)), o = by ?? [-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2] as V3;
  return moveAll(d, new THREE.Matrix4().makeTranslation(...o));
}
/** Moves, turns or scales everything: meshes, joints and where movements put the body. */
export function moveAll(d: Doc, mx: THREE.Matrix4): Doc {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); mx.decompose(p, q, s);
  const at = (v: V3) => new THREE.Vector3(...v).applyMatrix4(mx).toArray() as V3, turned = Math.abs(q.w) < 0.99999;
  const roots = new Set(d.rig?.joints.filter((j) => !j.parent).map((j) => j.name));
  return { ...d, recipe: null, nodes: d.nodes.map((n) => ({ ...n, mesh: M.transform(n.mesh, mx), ...(n.shown ? { shown: M.transform(n.shown, mx) } : {}), ...(n.pivot ? { pivot: at(n.pivot) } : {}) })),
    rig: d.rig && { ...d.rig, joints: d.rig.joints.map((j) => ({ ...j, at: at(j.at), ...(turned || j.rest ? { rest: q.clone().multiply(new THREE.Quaternion(...(j.rest ?? [0, 0, 0, 1]))).toArray() as [number, number, number, number] } : {}) })) },
    clips: d.clips.map((c) => ({ ...c, speed: c.speed * s.x, tracks: c.tracks.map((t) => {
      if (t.what === 'move') { const root = roots.has(t.joint), v = t.values.slice(); for (let i = 0; i < v.length; i += 3) { const w = root ? at([v[i]!, v[i + 1]!, v[i + 2]!]) : [v[i]! * s.x, v[i + 1]! * s.x, v[i + 2]! * s.x]; v[i] = w[0]!; v[i + 1] = w[1]!; v[i + 2] = w[2]!; } return { ...t, values: v }; }
      if (turned && roots.has(t.joint)) { const v = t.values.slice(); for (let i = 0; i < v.length; i += 4) q.clone().multiply(new THREE.Quaternion().fromArray(v, i)).toArray(v, i); return { ...t, values: v }; }
      return t; }) })) };
}
