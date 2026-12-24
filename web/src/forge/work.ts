// The studio's longer jobs: what the server makes, painting, saving, putting a model in a game, and the whole line at once.
import * as THREE from 'three';
import { unwrapUVs } from 'three/addons/utils/unwrapUVs.js';
import { clipNames, RIGS } from '../../../engine/forge.js';
import type { sculpt } from '../../../engine/forge.js';
import { installAddon } from '../../../engine/addons.js';
import { api } from '../api.ts';
import type { Asset, AssetJob, Make } from '../api.ts';
import { addonFor } from './addon.ts';
import * as D from './doc.ts';
import type { Doc, Mat } from './doc.ts';
import { exportGlb, importGlb, picOf, resize } from './files.ts';
import * as M from './mesh.ts';
import type { Mesh } from './mesh.ts';
import { autoRig, autoWeights, inspectClip, preset, stressRig } from './motion.ts';
import type { Fault } from './motion.ts';
import { NO_WEAR } from './paint.ts';
import type { Baked, BakeInput, Paint } from './paint.ts';
import { remember, RESTARTED, running, see } from './running.ts';

export type Say = (note: string, share?: number) => void;
export const QUALITY = { low: { title: 'Low', about: '500 to 5,000', triangles: 3_000, texture: 512 }, mid: { title: 'Mid', about: '5,000 to 25,000', triangles: 14_000, texture: 1024 }, high: { title: 'High', about: '25,000 to 100,000', triangles: 50_000, texture: 2048 }, cinematic: { title: 'Cinematic', about: 'over 100,000, with a lighter copy for games', triangles: 120_000, texture: 2048 } } as const;
export type Quality = keyof typeof QUALITY;
/** More than this and a game gets a lighter copy. */
export const GAME_TRIANGLES = 25_000;
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Lets the page draw before something that takes a while. */
export const breathe = () => new Promise<void>((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));

// ---------------------------------------------------------------- the server
/** line: a step of Ultimate Create. kind: what it should do in a game, as picked. */
export async function runJob(kind: Make, o: Parameters<typeof api.make>[1], say: Say, more: { line?: boolean; kind?: string } = {}): Promise<AssetJob> {
  const who = running.who(), job = await api.make(kind, o); let missed = 0;
  // noted as soon as the server takes it, so that a reload can find it again
  if (who) remember(who, { id: job.id, at: Date.now(), name: ((kind === 'texture' ? '' : o.prompt) || job.name).slice(0, 40), ...(typeof o.options?.triangles === 'number' ? { triangles: o.options.triangles } : {}), ...more });
  // a failure that no page is there to show is kept for the next one
  const fail = (why: string) => { if (who && who === running.who() && running.watched()) see(who, job.id); return new Error(why); };
  running.follow(job.id, true);
  try {
    for (;;) {
      await wait(1500);
      let now: AssetJob | undefined;
      try { now = (await api.library()).jobs.find((j) => j.id === job.id); missed = 0; } catch (e) { if (++missed > 20) throw e; continue; }
      if (!now) throw fail(RESTARTED);
      if (now.status === 'failed') throw fail(now.note);
      if (now.status === 'done') { if (who) see(who, job.id); return now; }
      say(now.note, Number(/(\d+)%/.exec(now.note)?.[1] ?? NaN) / 100 || undefined);
    }
  } finally { running.follow(job.id, false); }
}
/** The model a finished job made: a recipe is built, a file is read. */
export async function fromJob(job: AssetJob, o: { origin: string; name?: string; triangles?: number }, say: Say): Promise<Doc> {
  if (job.kind === 'sculpt') {
    if (!job.result?.recipe) throw new Error('The genie sent no model');
    say('Building the shape'); return build({ ...job.result.recipe, ...(o.triangles ? { triangles: o.triangles } : {}) });
  }
  say('Reading the model'); const d = await importGlb(await download(o.origin, job.assets[0]!), (o.name ?? job.name).slice(0, 34));
  return job.kind === 'model' ? D.recentre(d) : d;
}
export async function download(origin: string, id: string): Promise<ArrayBuffer> { const r = await fetch(`${origin.replace(/\/$/, '')}/assets/${id}`, { credentials: 'omit' }); if (!r.ok) throw new Error('That file could not be read'); return r.arrayBuffer(); }

// ---------------------------------------------------------------- workers
function worker<Out>(make: () => Worker) {
  let w: Worker | null = null, n = 0; const open = new Map<number, { ok(v: Out): void; no(e: Error): void; say?: (share: number) => void }>();
  return (data: object, say?: (share: number) => void) => new Promise<Out>((ok, no) => {
    if (!w) { w = make(); w.onmessage = (e) => { const { id, share, error, ...rest } = e.data, o = open.get(id); if (!o) return; if (share !== undefined) return o.say?.(share); open.delete(id); if (error) o.no(new Error(error)); else o.ok(rest as Out); }; w.onerror = (e) => { for (const o of open.values()) o.no(new Error(e.message || 'The workshop stopped')); open.clear(); w?.terminate(); w = null; }; }
    const id = ++n; open.set(id, { ok, no, say }); w.postMessage({ id, ...data });
  });
}
const sculptAway = worker<{ made: ReturnType<typeof sculpt> }>(() => new Worker(new URL('./sculpt.worker.ts', import.meta.url), { type: 'module' }));
const paintAway = worker<{ baked: Baked }>(() => new Worker(new URL('./paint.worker.ts', import.meta.url), { type: 'module' }));
export async function build(recipe: unknown, keep?: Doc): Promise<Doc> { const { made } = await sculptAway({ recipe }); return D.fromRecipe(recipe, keep, made); }

// ---------------------------------------------------------------- painting
/** One set of pictures' worth of coordinates for these meshes together, nothing overlapping. */
export function unwrap(meshes: Mesh[], size: number): Mesh[] {
  const root = new THREE.Group(); meshes.forEach((m, i) => { const x = new THREE.Mesh(M.toGeometry({ ...m, uv: undefined })); x.name = String(i); root.add(x); });
  unwrapUVs(root, { attribute: 'uv', mode: 'normal', resolution: size, padding: Math.max(2, Math.round(size / 256)), respectUVSeams: false });
  return meshes.map((_, i) => { const g = (root.children[i] as THREE.Mesh).geometry, out = M.fromGeometry(g); return out.normal ? out : M.shade(out); });
}
const inAtlas = (m: Mesh) => { if (!m.uv) return false; for (const v of m.uv) if (v < -0.001 || v > 1.001) return false; return true; };
export const plainPaint = (m: Mat): Paint => m.paint ?? { surface: null, color: m.color, metal: m.metal, rough: m.rough, scale: 6, bump: 0, wear: NO_WEAR, seed: 1 };

/** Paints parts. faces: only these triangles of the one part. keep: what is painted already stays, and only wear is added. */
export async function paint(d: Doc, ids: string[], size: number, say: Say, o: { faces?: Set<number>; paint?: Paint; keep?: boolean } = {}): Promise<Doc> {
  let doc = d; const all = d.nodes.filter((n) => !n.hidden).map(D.seen);
  for (const [i, id] of ids.entries()) {
    let node = doc.nodes.find((n) => n.id === id)!; const mat = doc.mats.find((m) => m.id === node.mat)!, p = o.paint ?? plainPaint(mat); say(`Painting ${node.name}`, i / ids.length); await breathe();
    if (node.mods.length) node = { ...node, mesh: D.seen(node), mods: [], shown: undefined }; // pictures belong to one shape, so the modifiers become part of it
    const old = mat.maps.base, under = (o.faces || o.keep) && old && node.mesh.uv, side = under ? old.width : size;
    if (o.faces && !under) throw new Error('Paint the whole part once before you repaint a piece of it');
    if (!under && !(node.mesh.uv && inAtlas(node.mesh) && node.own === undefined && mat.maps.base)) { say(`Unwrapping ${node.name}`, i / ids.length); await breathe(); node = { ...node, mesh: unwrap([node.mesh], size)[0]! }; }
    const same = (k: D.MapName) => { const q = mat.maps[k]; return q && q.width === side && q.height === side ? q.data : undefined; };
    const input: BakeInput = { mesh: node.mesh, size: side, paint: p, tint: !!node.mesh.color && !o.faces, ...(under ? { under: { base: same('base'), normal: same('normal'), orm: same('orm'), height: same('height') } } : {}), ...(o.faces ? { faces: [...o.faces] } : {}) };
    const { baked: b } = await paintAway({ input, all: all.length ? all : [node.mesh] }, (s) => say(`Painting ${node.name}`, (i + s) / ids.length));
    const shared = doc.nodes.some((n) => n.id !== id && n.mat === mat.id), maps = { ...mat.maps, base: picOf(side, side, b.base), normal: picOf(side, side, b.normal), orm: picOf(side, side, b.orm), height: picOf(side, side, b.height) };
    const next: Mat = { ...mat, id: shared ? D.uid('m') : mat.id, name: shared ? D.freeName(`${mat.name} ${node.name}`.slice(0, 40), doc.mats.map((m) => m.name)) : mat.name, maps, paint: o.faces ? mat.paint : p, ...(o.faces || o.keep ? {} : { color: p.color, metal: p.metal, rough: p.rough }) };
    node = { ...node, mat: next.id }; const nodes = doc.nodes.map((n) => (n.id === id ? node : n));
    doc = { ...doc, nodes, mats: shared ? [...doc.mats, next] : doc.mats.map((m) => (m === mat ? next : m)) };
  }
  return doc;
}
/** Parts that have a paint but lost their pictures because their shape changed. */
export const unpainted = (d: Doc) => d.nodes.filter((n) => { const m = d.mats.find((x) => x.id === n.mat); return !n.hidden && m?.paint && !m.maps.base; }).map((n) => n.id);
/** All painted, solid parts on one set of pictures: one material instead of many. */
export async function atlas(d: Doc, size: number, say: Say): Promise<Doc> {
  const pick = d.nodes.filter((n) => { const m = d.mats.find((x) => x.id === n.mat)!; return !n.hidden && m.alpha === 1 && !m.clip && m.glow === '#000000' && !(m.maps.base && !m.paint); }); if (pick.length < 2) throw new Error('An atlas needs at least two solid parts painted here');
  say('Unwrapping'); await breathe(); const meshes = unwrap(pick.map(D.seen), size); let under: BakeInput['under'];
  for (const [i, n] of pick.entries()) { const m = meshes[i]!, { baked: b } = await paintAway({ input: { mesh: m, size, paint: plainPaint(d.mats.find((x) => x.id === n.mat)!), tint: !!m.color, ...(under ? { under, faces: Array.from({ length: M.faceCount(m) }, (_, q) => q) } : {}) } satisfies BakeInput, all: meshes }, (s) => say(`Painting ${n.name}`, (i + s) / pick.length)); under = { base: b.base, normal: b.normal, orm: b.orm, height: b.height }; }
  const mat = D.newMat({ name: 'Atlas', color: '#ffffff', metal: 0, rough: 0.8, maps: { base: picOf(size, size, under!.base!), normal: picOf(size, size, under!.normal!), orm: picOf(size, size, under!.orm!), height: picOf(size, size, under!.height!) } });
  const nodes = d.nodes.map((n) => { const i = pick.indexOf(n); return i < 0 ? n : { ...n, mesh: meshes[i]!, mods: [], shown: undefined, mat: mat.id }; });
  return { ...d, recipe: null, nodes, mats: [...d.mats.filter((m) => nodes.some((n) => n.mat === m.id)), mat] };
}
export const shrink = (d: Doc, side: number): Doc => ({ ...d, mats: d.mats.map((m) => ({ ...m, maps: Object.fromEntries(Object.entries(m.maps).map(([k, p]) => [k, resize(p, side)])) })) });

// ---------------------------------------------------------------- saving and games
const LIMIT = 20 * 1024 * 1024;
async function fit(d: Doc, o: Parameters<typeof exportGlb>[1] = {}): Promise<Blob> { for (const side of [o.side ?? 4096, 2048, 1024, 512]) { if (side > (o.side ?? 4096)) continue; const b = await exportGlb(d, { ...o, side }); if (b.size <= LIMIT) return b; } throw new Error('This model is over 20 MB even with small pictures. Take some triangles away.'); }
/** Saves the model, and for a heavy one a lighter copy too. `use` is the file for games. */
export async function save(d: Doc, say: Say): Promise<{ asset: Asset; use: Asset; light: boolean }> {
  if (!d.nodes.length) throw new Error('There is nothing to save yet');
  const name = d.name.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 34) || 'Model'; say('Writing the file'); await breathe();
  const file = (b: Blob, n: string) => new File([b], `${n}.glb`, { type: 'model/gltf-binary' }), asset = await api.upload(file(await fit(d, { hidden: true }), name));
  const heavy = D.measure(d).triangles > GAME_TRIANGLES || d.nodes.some((n) => n.hidden); if (!heavy) return { asset, use: asset, light: false };
  say('Making the lighter copy for games'); await breathe();
  return { asset, use: await api.upload(file(await fit(d, { triangles: GAME_TRIANGLES, side: 1024 }), `${name} game`)), light: true };
}
export async function putInGame(d: Doc, asset: string, game: string, at: [number, number]): Promise<number> { const { code, version } = await api.code(game); return (await api.putCode(game, installAddon(code, addonFor(d, asset, at)), version)).version; }

const TESTS = 'buidl.forge.tests', tests = (): string[] => { try { const l = JSON.parse(localStorage.getItem(TESTS) ?? '[]'); return Array.isArray(l) ? l.filter((x) => typeof x === 'string') : []; } catch { return []; } };
export type Trial = { game: string; draft: number; key: string; files: string[] };
/** A private copy of the world (or an empty one) with the model in it. Nothing of the real game changes. */
export async function startTrial(d: Doc, from: string | null, say: Say): Promise<Trial> {
  const before = new Set((await api.library()).assets.map((a) => a.id)), base = from ? (await api.code(from)).code : null, { asset, use } = await save(d, say);
  const files = [...new Set([asset.id, use.id])].filter((id) => !before.has(id)); say('Opening a test world');
  const g = await api.create('Forge test', 'blank'); localStorage.setItem(TESTS, JSON.stringify([...tests(), g.id]));
  try { const now = await api.code(g.id), { version } = await api.putCode(g.id, installAddon(base ?? now.code, addonFor(d, use.id, [0, -5])), now.version); return { game: g.id, draft: version, key: (await api.draftKey(g.id)).key, files }; } catch (e) { await endTrial({ game: g.id, draft: 0, key: '', files }); throw e; }
}
export async function endTrial(t: Trial): Promise<void> { await api.remove(t.game).then(() => localStorage.setItem(TESTS, JSON.stringify(tests().filter((x) => x !== t.game))), () => {}); for (const f of t.files) await api.removeAsset(f).catch(() => {}); }
/** Test worlds a closed tab left behind. Only ones this browser made here. */
export async function sweepTrials(): Promise<void> { for (const id of tests()) await endTrial({ game: id, draft: 0, key: '', files: [] }); }

// ---------------------------------------------------------------- the whole line
export type Step = { id: string; title: string; state: 'waiting' | 'working' | 'done' | 'warned' | 'failed' | 'skipped'; note: string; share?: number };
export type Order = { prompt: string; quality: Quality; texture: number; kind: string; rig: string; how: 'genie' | 'meshy'; pictures: string[]; sheet: boolean; game: string | null; origin: string };
export const STEPS: [string, string][] = [['concept', 'Concept pictures'], ['model', 'Model'], ['check', 'Check the shape'], ['paint', 'Textures'], ['rig', 'Skeleton and skin'], ['stress', 'Bend every joint'], ['clips', 'Movements'], ['behave', 'Behaviour'], ['save', 'Save, with a lighter copy if heavy'], ['place', 'Put it in the game']];
/** What a thing described so is likely to be. */
export function guess(prompt: string, rig: string | null): string {
  const has = (r: RegExp) => r.test(prompt.toLowerCase());
  if (rig === 'vehicle' || has(/\b(car|truck|van|bike|tank|plane|boat|ship|kart|vehicle)\b/)) return 'vehicle'; if (has(/\b(enemy|monster|boss|zombie|demon|dragon|hostile|goblin|orc)\b/)) return 'enemy'; if (has(/\b(pet|companion|sidekick)\b/)) return 'companion';
  if (rig && ['quadruped', 'feline', 'canine', 'bird', 'insect', 'serpent'].includes(rig)) return 'wildlife'; if (rig && ['humanoid', 'robot', 'dragon'].includes(rig)) return 'npc';
  if (has(/\b(sword|axe|hammer|spear|blade|weapon|mace|dagger|club)\b/)) return 'weapon'; if (has(/\b(coin|gem|crystal|key|potion|collectible|pickup)\b/)) return 'collectible'; if (has(/\b(crate|barrel|vase|pot|breakable)\b/)) return 'destructible'; return 'static';
}
/** Every stage does its work or says why not. `show` gets the model after each. */
export async function createAll(o: Order, tell: (steps: Step[]) => void, show: (d: Doc) => void, stopped: () => boolean): Promise<Doc> {
  let steps: Step[] = STEPS.map(([id, title]) => ({ id, title, state: 'waiting', note: '' })), doc = D.emptyDoc(), pictures = o.pictures.slice(0, 4), saved = '';
  const put = (id: string, x: Partial<Step>) => { steps = steps.map((s) => (s.id === id ? { ...s, ...x } : s)); tell(steps); };
  const stage = async (id: string, f: (say: Say) => Promise<string | { skip: string } | { warn: string }>) => {
    if (stopped()) throw new Error('Stopped'); put(id, { state: 'working', note: '' }); await breathe();
    try { const r = await f((note, share) => put(id, { note, share })); put(id, { share: undefined, ...(typeof r === 'string' ? { state: 'done', note: r } : 'skip' in r ? { state: 'skipped', note: r.skip } : { state: 'warned', note: r.warn }) }); } catch (e) { put(id, { state: 'failed', note: (e as Error).message, share: undefined }); throw e; }
  };
  const words = (f: Fault[]) => f.slice(0, 2).map((x) => `${x.where} ${x.what}`).join('; '), q = QUALITY[o.quality];
  await stage('concept', async (say) => { if (!o.sheet) return { skip: pictures.length ? 'Your own pictures are used' : 'Not asked for' }; const j = await runJob('concept', { prompt: o.prompt, ...(pictures[0] ? { from: pictures[0] } : {}), options: { views: ['front', 'back', 'left', 'three-quarter'] } }, say, { line: true }); pictures = j.assets.slice(0, 4); return `${j.assets.length} views, in your library`; });
  await stage('model', async (say) => {
    if (o.how === 'genie') { const j = await runJob('sculpt', { prompt: o.prompt, ...(pictures[0] ? { from: pictures[0] } : {}), ...(o.rig !== 'auto' ? { rig: o.rig } : {}), options: { triangles: q.triangles, more: pictures.slice(1) } }, say, { line: true, kind: o.kind }); doc = await fromJob(j, { origin: o.origin, triangles: q.triangles }, say); }
    else { const j = await runJob('model', { prompt: o.prompt, ...(pictures[0] ? { from: pictures[0] } : {}), options: { triangles: q.triangles, pbr: true, more: pictures.slice(1), ...(o.texture === 4096 ? { texture: 4096 } : {}) } }, say, { line: true }); doc = await fromJob(j, { origin: o.origin, name: o.prompt }, say); }
    show(doc); const s = D.measure(doc); return `${s.triangles.toLocaleString('en')} triangles in ${s.meshes} parts`;
  });
  await stage('check', async () => { const open = doc.nodes.filter((n) => M.check(D.seen(n)).open > 0).length; return open ? { warn: `${open} of ${doc.nodes.length} parts have holes in their surface` } : 'Every part is closed'; });
  await stage('paint', async (say) => { if (doc.mats.every((m) => m.maps.base)) { doc = shrink(doc, o.texture); return 'It came with its own pictures'; } doc = await paint(doc, doc.nodes.map((n) => n.id), o.texture, say); show(doc); return `${o.texture} × ${o.texture} colour, normal, roughness, metal and shade`; });
  await stage('rig', async () => { if (doc.rig) return `${doc.rig.joints.length} joints, ${doc.rig.kind}`; if (o.rig === 'auto' || o.rig === 'none') return { skip: 'It does not bend' }; doc = autoWeights(doc, autoRig(o.rig, doc.nodes.map(D.seen))); show(doc); return `${doc.rig!.joints.length} joints, ${o.rig}`; });
  await stage('stress', async () => { if (!doc.rig) return { skip: 'No skeleton' }; const f = stressRig(doc); return f.length ? { warn: `${f.length} to look at: ${words(f)}` } : 'The skin holds in extreme poses'; });
  await stage('clips', async () => { const rig = doc.rig; if (!rig || !Object.hasOwn(RIGS, rig.kind)) return { skip: 'No skeleton' }; const names = clipNames(rig.kind); if (!names.length) return { skip: 'No ready-made movements for this skeleton' }; doc = { ...doc, clips: names.map((n) => preset(rig, n)) }; show(doc); await breathe(); const bad = doc.clips.map((c) => ({ c, f: inspectClip(doc, c) })).filter((x) => x.f.length); return bad.length ? { warn: `${doc.clips.length} movements; look at ${bad.slice(0, 3).map((x) => x.c.name).join(', ')}: ${words(bad[0]!.f)}` } : `${doc.clips.length} movements`; });
  await stage('behave', async () => { const kind = o.kind === 'auto' ? guess(o.prompt, doc.rig?.kind ?? null) : o.kind; doc = { ...doc, behaviour: { ...doc.behaviour, kind } }; show(doc); return kind; });
  await stage('save', async (say) => { const s = await save(doc, say); saved = s.use.id; return s.light ? `Saved twice: whole, and ${GAME_TRIANGLES.toLocaleString('en')} triangles for games` : 'Saved in your library'; });
  await stage('place', async () => { if (!o.game) return { skip: 'No game picked' }; return `In the draft, version ${await putInGame(doc, saved, o.game, [0, -6])}`; });
  return doc;
}
