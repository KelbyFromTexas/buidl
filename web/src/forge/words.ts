// What the genie answers to "make the shoulders wider" on a model that has no recipe: steps on named parts, tried here.
import * as THREE from 'three';
import { fromRecipe, newNode, seen } from './doc.ts';
import type { Doc, Mat, Node } from './doc.ts';
import * as M from './mesh.ts';
import type { Mesh, V3 } from './mesh.ts';
import { DEFAULTS, NO_WEAR, SURFACES } from './paint.ts';
import type { Surface } from './paint.ts';
import { skinWeights } from '../../../engine/forge.js';

const n = (v: unknown, or: number, lo = -100, hi = 100) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : or);
const v3 = (v: unknown, or: V3): V3 => (Array.isArray(v) ? or.map((d, i) => n(v[i], d)) as V3 : or);
export const isColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
type Op = Record<string, any>;

/** What the genie is told about the model. */
export const describe = (d: Doc) => ({ name: d.name, parts: d.nodes.map((x) => { const b = M.bounds(seen(x)), m = d.mats.find((q) => q.id === x.mat); return { name: x.name, min: b.min.map((q) => +q.toFixed(3)), max: b.max.map((q) => +q.toFixed(3)), triangles: M.faceCount(seen(x)), material: m && { color: m.color, metal: m.metal, rough: m.rough, surface: m.paint?.surface ?? undefined, painted: !!m.maps.base } }; }), joints: d.rig ? Object.fromEntries(d.rig.joints.map((j) => [j.name, j.at.map((q) => +q.toFixed(3))])) : undefined });

function inRegion(r: any): ((g: number, at: V3) => number) | undefined {
  if (!r || typeof r !== 'object') return undefined;
  const lo = v3(r.min, [-100, -100, -100]), hi = v3(r.max, [100, 100, 100]), soft = Math.max(1e-6, n(r.soft, 0.05, 0, 10));
  return (_, p) => { const d = Math.hypot(...p.map((v, i) => Math.max(lo[i]! - v, 0, v - hi[i]!))), t = Math.max(0, 1 - d / soft); return t * t * (3 - 2 * t); };
}
/** Carries the steps out. Parts they do not name are the same objects afterwards. */
export async function applyOps(d: Doc, ops: Op[], select: string[] = []): Promise<{ doc: Doc; done: number }> {
  let doc = d, done = 0;
  for (const o of ops.slice(0, 24)) {
    if (o.do === 'add' && o.recipe) {
      const made = fromRecipe({ ...o.recipe, rig: null }), mats = made.mats.map((m) => ({ ...m, name: m.name === 'main' ? made.nodes[0]!.name : m.name }));
      const nodes = made.nodes.map((x) => newNode(x.name, doc.rig ? { ...x.mesh, ...skinWeights(x.mesh.position, doc.rig.joints, { index: x.mesh.index, rigid: doc.rig.rigid }) } : x.mesh, x.mat, { own: true }));
      doc = { ...doc, mats: [...doc.mats, ...mats], nodes: [...doc.nodes, ...nodes] }; done++; continue;
    }
    const node = doc.nodes.find((x) => x.name === o.part); if (!node || (select.length && !select.includes(node.name))) continue;
    if (o.do === 'delete') { doc = { ...doc, nodes: doc.nodes.filter((x) => x !== node) }; done++; continue; }
    if (o.do === 'material') { doc = remake(doc, node, o); done++; continue; }
    const w = inRegion(o.region), b = M.bounds(node.mesh), all = w ? v3(o.region.min, b.min).map((v, i) => (Math.max(v, b.min[i]!) + Math.min(v3(o.region.max, b.max)[i]!, b.max[i]!)) / 2) as V3 : b.min.map((v, i) => (v + b.max[i]!) / 2) as V3, about = v3(o.about, all);
    const by = (mx: THREE.Matrix4) => { const f = new THREE.Matrix4().makeTranslation(...about).multiply(mx).multiply(new THREE.Matrix4().makeTranslation(-about[0], -about[1], -about[2])), p = new THREE.Vector3(); return w ? M.movePlaces(node.mesh, w, (q) => p.set(...q).applyMatrix4(f).toArray() as V3) : M.transform(node.mesh, f); };
    let m: Mesh | null = null;
    if (o.do === 'scale') { const s = v3(o.by, [1, 1, 1]).map((v) => Math.max(0.01, Math.abs(v))) as V3; m = by(new THREE.Matrix4().makeScale(...s)); }
    else if (o.do === 'move') m = by(new THREE.Matrix4().makeTranslation(...v3(o.by, [0, 0, 0])));
    else if (o.do === 'rotate') m = by(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...v3(o.deg, [0, 0, 0]).map((v) => v * Math.PI / 180) as V3)));
    else if (o.do === 'inflate') m = M.inflate(node.mesh, n(o.by, 0, -1, 1), w);
    else if (o.do === 'smooth') m = M.smooth(node.mesh, n(o.times, 3, 1, 10), w);
    else if (o.do === 'sharpen') m = M.sharpen(node.mesh, n(o.amount, 0.4, 0, 1), w);
    else if (o.do === 'subdivide' && M.faceCount(node.mesh) < 100_000) m = M.subdivide(node.mesh);
    else if (o.do === 'simplify') m = await M.decimate(node.mesh, M.faceCount(node.mesh) * n(o.keep, 0.5, 0.05, 1));
    if (!m) continue;
    const next = { ...node, mesh: M.shade(m, node.angle), own: true }; delete next.shown;
    doc = { ...doc, nodes: doc.nodes.map((x) => (x === node ? next : x)) }; done++;
  }
  return { doc, done };
}
/** Another material for one part. Others that shared the old one keep it. */
export function remake(d: Doc, node: Node, o: Op): Doc {
  const old = d.mats.find((m) => m.id === node.mat)!, alone = d.nodes.every((x) => x === node || x.mat !== old.id), surface = SURFACES.includes(o.surface) ? o.surface as Surface : null, std = surface && DEFAULTS[surface];
  const color = isColor(o.color) ? o.color : old.color, metal = n(o.metal, std?.metal ?? old.metal, 0, 1), rough = n(o.rough, std?.rough ?? old.rough, 0.02, 1);
  const next: Mat = { ...old, id: alone ? old.id : `${old.id}-${node.id}`, name: alone ? old.name : `${old.name} ${node.name}`.slice(0, 40), color, metal, rough, tint: false,
    paint: surface ? { surface, color, metal, rough, scale: std!.scale, bump: std!.bump, wear: NO_WEAR, seed: 1 } : old.paint && { ...old.paint, color, metal, rough }, maps: {} };
  return { ...d, mats: alone ? d.mats.map((m) => (m === old ? next : m)) : [...d.mats, next], nodes: d.nodes.map((x) => (x === node ? { ...x, mat: next.id } : x)) };
}
