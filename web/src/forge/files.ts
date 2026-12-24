// In and out: .glb files with everything the studio knows kept inside, pictures of any size, and frames from a video.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { cleanRecipe, roleOf, RIGS } from '../../../engine/forge.js';
import * as D from './doc.ts';
import type { Clip, Doc, Mat, Pic, Rig, RJoint, Track } from './doc.ts';
import * as M from './mesh.ts';
import type { Mesh, V3 } from './mesh.ts';
import { thin, toThree } from './motion.ts';

// ---------------------------------------------------------------- pictures
const canvasOf = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
export function picFrom(source: CanvasImageSource, width: number, height: number, side = 4096): Pic {
  const k = Math.min(1, side / Math.max(width, height)), w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k)), c = canvasOf(w, h), x = c.getContext('2d', { willReadFrequently: true })!;
  x.imageSmoothingQuality = 'high'; x.drawImage(source, 0, 0, w, h);
  return picOf(w, h, x.getImageData(0, 0, w, h).data);
}
export function picOf(width: number, height: number, data: Uint8ClampedArray): Pic { let alpha = false; for (let i = 3; i < data.length && !alpha; i += 4) alpha = data[i]! < 250; return { id: D.uid('p'), width, height, data, alpha }; }
export function toCanvas(p: Pic): HTMLCanvasElement { const c = canvasOf(p.width, p.height); c.getContext('2d')!.putImageData(new ImageData(p.data as Uint8ClampedArray<ArrayBuffer>, p.width, p.height), 0, 0); return c; }
export const resize = (p: Pic, side: number): Pic => (Math.max(p.width, p.height) <= side ? p : picFrom(toCanvas(p), p.width, p.height, side));
export async function readPicture(file: Blob, side = 4096): Promise<Pic> { const b = await createImageBitmap(file); try { return picFrom(b, b.width, b.height, side); } finally { b.close(); } }
export const pngOf = (p: Pic) => new Promise<Blob>((ok, no) => toCanvas(p).toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be written'))), 'image/png'));
/** Up to `count` clear pictures spread over a video, as files. */
export async function framesOf(file: File, count = 4): Promise<File[]> {
  const v = document.createElement('video'), url = URL.createObjectURL(file); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  const once = (name: string) => new Promise<void>((ok, no) => { const t = setTimeout(() => no(new Error('This video could not be read')), 15_000); v.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); no(new Error('This browser cannot read that video')); }, { once: true }); });
  try {
    await once('loadeddata'); const long = Number.isFinite(v.duration) ? v.duration : 1, out: File[] = [];
    for (let i = 0; i < count; i++) {
      let best: Blob | null = null, clear = -1;
      for (const nudge of [0, 0.03, -0.03]) { // the sharpest of three moments
        const ready = once('seeked'); v.currentTime = Math.min(long * 0.98, Math.max(0.001, long * ((i + 0.5) / count + nudge))); await ready;
        const p = picFrom(v, v.videoWidth, v.videoHeight, 1280); let s = 0; for (let q = 4; q < p.data.length; q += 28) s += Math.abs(p.data[q]! - p.data[q - 4]!); s /= p.data.length; if (s > clear) { clear = s; best = await pngOf(p); }
      }
      out.push(new File([best!], `${file.name.replace(/\.\w+$/, '')} ${i + 1}.png`, { type: 'image/png' }));
    }
    return out;
  } finally { URL.revokeObjectURL(url); v.removeAttribute('src'); v.load(); }
}

// ---------------------------------------------------------------- three.js
export function textureOf(p: Pic, color: boolean): THREE.Texture {
  const t = new THREE.DataTexture(p.data as Uint8ClampedArray<ArrayBuffer>, p.width, p.height, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.flipY = false;
  if (color) t.colorSpace = THREE.SRGBColorSpace; t.userData.mimeType = p.alpha ? 'image/png' : 'image/jpeg'; t.needsUpdate = true; return t;
}
export function materialOf(m: Mat, pic: (p: Pic, color: boolean) => THREE.Texture = textureOf): THREE.MeshStandardMaterial {
  const { base, normal, orm, glow } = m.maps, x = new THREE.MeshStandardMaterial({ name: m.name, color: base ? '#ffffff' : m.color, metalness: orm ? 1 : m.metal, roughness: orm ? 1 : m.rough, emissive: glow ? '#ffffff' : m.glow, emissiveIntensity: m.glowPower, transparent: m.alpha < 1 && !m.clip, opacity: m.alpha, alphaTest: m.clip, side: m.double ? THREE.DoubleSide : THREE.FrontSide, vertexColors: m.tint && !base });
  if (base) x.map = pic(base, true); if (glow) x.emissiveMap = pic(glow, true);
  if (normal) { x.normalMap = pic(normal, false); x.normalScale.set(m.bumpPower, -m.bumpPower); }
  if (orm) { const t = pic(orm, false); x.roughnessMap = t; x.metalnessMap = t; x.aoMap = t; x.aoMapIntensity = m.shadePower; }
  return x;
}
export function bonesOf(rig: Rig): THREE.Bone[] {
  const bones = rig.joints.map((j) => Object.assign(new THREE.Bone(), { name: j.name })), at = new THREE.Vector3();
  rig.joints.forEach((j, i) => { const p = rig.joints.findIndex((k) => k.name === j.parent), up = rig.joints[p], inv = new THREE.Quaternion(...(up?.rest ?? [0, 0, 0, 1])).invert(); at.set(...j.at); if (up) at.sub(new THREE.Vector3(...up.at)).applyQuaternion(inv); bones[i]!.position.copy(at); bones[i]!.quaternion.copy(inv).multiply(new THREE.Quaternion(...(j.rest ?? [0, 0, 0, 1]))); if (up) bones[p]!.add(bones[i]!); });
  return bones;
}

// ---------------------------------------------------------------- writing
export type Extra = { v: 1; recipe?: unknown; rig?: { kind: string; rigid: boolean; limits: Record<string, [V3, V3]> }; clips: { name: string; loop: boolean; speed: number; events: Clip['events']; preset?: string; prompt?: string }[]; behaviour: Doc['behaviour']; paints: Record<string, Mat['paint']>; own: string[] };
/** The model as one .glb. budget: at most this many triangles; side: at most this many pixels. */
export async function exportGlb(d: Doc, o: { triangles?: number; side?: number; clips?: Clip[]; hidden?: boolean } = {}): Promise<Blob> {
  const scene = new THREE.Scene(), nodes = d.nodes.filter((n) => o.hidden || !n.hidden), all = nodes.reduce((s, n) => s + M.faceCount(D.seen(n)), 0), used = new Set(nodes.map((n) => n.mat));
  scene.name = d.name;
  const bones = d.rig ? bonesOf(d.rig) : []; for (const b of bones) if (!b.parent) scene.add(b); scene.updateMatrixWorld(true);
  const skeleton = d.rig ? new THREE.Skeleton(bones) : null, cache = new Map<Pic, THREE.Texture>(), pic = (p: Pic, color: boolean) => { let t = cache.get(p); if (!t) cache.set(p, t = textureOf(o.side ? resize(p, o.side) : p, color)); return t; };
  const mats = new Map(d.mats.filter((m) => used.has(m.id)).map((m) => [m.id, materialOf(m, pic)]));
  for (const n of nodes) {
    let m = D.seen(n); if (o.triangles && all > o.triangles) m = M.shade(await M.decimate(m, Math.max(12, Math.round(M.faceCount(m) * o.triangles / all))), n.angle);
    if (!mats.get(n.mat)?.vertexColors) { m = { ...m }; delete m.color; }
    if (!mats.get(n.mat)?.map && !mats.get(n.mat)?.normalMap && !mats.get(n.mat)?.roughnessMap) { m = { ...m }; delete m.uv; }
    if (!skeleton) { m = { ...m }; delete m.skinIndex; delete m.skinWeight; }
    const g = M.toGeometry(m), mesh = m.skinIndex ? new THREE.SkinnedMesh(g, mats.get(n.mat)!) : new THREE.Mesh(g, mats.get(n.mat)!); mesh.name = n.name; mesh.userData.part = n.name; /* a joint of the same name would make the reader rename one of them */ scene.add(mesh); if (mesh instanceof THREE.SkinnedMesh) mesh.bind(skeleton!, new THREE.Matrix4());
  }
  const clips = o.clips ?? d.clips, same = !o.triangles && !o.clips;
  scene.userData.forge = { v: 1, ...(d.recipe && same ? { recipe: d.recipe } : {}), ...(d.rig ? { rig: { kind: d.rig.kind, rigid: d.rig.rigid, limits: Object.fromEntries(d.rig.joints.filter((j) => j.min && j.max).map((j) => [j.name, [j.min!, j.max!]])) } } : {}), clips: clips.map(({ name, loop, speed, events, preset, prompt }) => ({ name, loop, speed, events, preset, prompt })), behaviour: d.behaviour, paints: Object.fromEntries(d.mats.map((m) => [m.name, m.paint])), own: d.nodes.filter((n) => n.own || n.mods.length).map((n) => n.name) } satisfies Extra;
  try { return new Blob([await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips.map(toThree), onlyVisible: false, maxTextureSize: 4096 }) as ArrayBuffer], { type: 'model/gltf-binary' }); }
  finally { for (const t of cache.values()) t.dispose(); for (const m of mats.values()) m.dispose(); }
}

// ---------------------------------------------------------------- reading
function picOfTexture(t: THREE.Texture | null, cache: Map<unknown, Pic>): Pic | undefined { const i = t?.image as (CanvasImageSource & { width: number; height: number }) | undefined; if (!i?.width) return undefined; let p = cache.get(i); if (!p) cache.set(i, p = picFrom(i, i.width, i.height)); return p; }
const joinMaps = (rough?: Pic, ao?: Pic): Pic | undefined => { if (!rough || !ao || rough === ao) return rough ?? ao; const a = ao.width === rough.width && ao.height === rough.height ? ao : picFrom(toCanvas(ao), rough.width, rough.height), data = rough.data.slice(); if (a.data.length === data.length) for (let i = 0; i < data.length; i += 4) data[i] = a.data[i]!; return { ...rough, id: D.uid('p'), data }; };
function guessKind(names: string[]): string { const r = new Set(names.map(roleOf)); return r.has('forelegL') ? 'quadruped' : r.has('body3') ? 'serpent' : r.has('wheelFL') ? 'vehicle' : r.has('legaL') ? 'insect' : r.has('armL') && r.has('thighL') ? 'humanoid' : r.has('wingL') ? 'bird' : 'custom'; }

/** A .glb as an editable model: one mesh to a material, one skeleton without hidden scales, movements as keys. */
export async function importGlb(data: ArrayBuffer, name = 'Model'): Promise<Doc> {
  const file = await new GLTFLoader().parseAsync(data, ''), scene = file.scene; scene.updateMatrixWorld(true);
  const extra = (scene.userData.forge ?? null) as Extra | null, pics = new Map<unknown, Pic>(), mats = new Map<THREE.Material, Mat>(), nodes: D.Node[] = [], names: string[] = [];
  const mat = (x: THREE.MeshStandardMaterial): Mat => {
    let m = mats.get(x); if (m) return m; const pic = (t: THREE.Texture | null) => picOfTexture(t, pics), base = pic(x.map ?? null), orm = joinMaps(pic(x.roughnessMap ?? x.metalnessMap ?? null), pic(x.aoMap ?? null)), tone = '#' + (x.color?.getHexString() ?? 'ffffff'), paint = extra?.paints?.[x.name] ?? null;
    m = D.newMat({ name: x.name || 'Material', color: base && paint ? paint.color : tone, metal: orm ? paint?.metal ?? 0 : x.metalness ?? 0, rough: orm ? paint?.rough ?? 0.7 : x.roughness ?? 0.8, glow: '#' + (x.emissive?.getHexString() ?? '000000'), glowPower: x.emissiveIntensity ?? 1, alpha: x.opacity, clip: x.alphaTest, double: x.side === THREE.DoubleSide, bumpPower: Math.abs(x.normalScale?.x ?? 1), tint: x.vertexColors, paint, maps: Object.fromEntries(Object.entries({ base, orm, normal: pic(x.normalMap ?? null), glow: pic(x.emissiveMap ?? null) }).filter(([, v]) => v)) });
    mats.set(x, m); return m;
  };
  // joints: the bones of every skin, or, in a model without one, the things its movements move
  const meshes: THREE.Mesh[] = []; scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const skins = meshes.filter((m): m is THREE.SkinnedMesh => (m as THREE.SkinnedMesh).isSkinnedMesh), movers = new Set<THREE.Object3D>();
  for (const m of skins) for (const b of m.skeleton.bones) movers.add(b);
  if (!skins.length) for (const c of file.animations) for (const t of c.tracks) { const o = scene.getObjectByName(THREE.PropertyBinding.parseTrackName(t.name).nodeName); if (o) movers.add(o); }
  const order: THREE.Object3D[] = []; scene.traverse((o) => { if (movers.has(o)) order.push(o); });
  if (order.length && order.filter((o) => { let p = o.parent; while (p && !movers.has(p)) p = p.parent; return !p; }).length > 1) { order.unshift(scene); movers.add(scene); }
  const S = new THREE.Vector3(), fix = new Map<THREE.Object3D, THREE.Matrix4>(), restW = new Map<THREE.Object3D, THREE.Matrix4>(), bindOf = new Map<THREE.Skeleton, THREE.Matrix4>();
  for (const m of skins) {
    const sk = m.skeleton; if (bindOf.has(sk)) continue; const root = sk.bones.findIndex((b) => !sk.bones.includes(b.parent as THREE.Bone)), i = Math.max(0, root);
    // from where the skin was made (often in centimetres, lying down) to where it stands
    const to = sk.bones[i]!.matrixWorld.clone().multiply(sk.boneInverses[i]!); bindOf.set(sk, to);
    sk.bones.forEach((b, q) => { if (!fix.has(b)) { restW.set(b, to.clone().multiply(sk.boneInverses[q]!.clone().invert())); fix.set(b, to); } });
  }
  for (const o of order) if (!restW.has(o)) restW.set(o, o.matrixWorld.clone());
  const rigid = (x: THREE.Matrix4) => { const p = new THREE.Vector3(), q = new THREE.Quaternion(); x.decompose(p, q, S); return { p, q }; };
  const jointName = new Map<THREE.Object3D, string>(); for (const o of order) { const n = D.freeName((o === scene ? 'root' : o.name || 'joint').replace(/[.[\]:/]/g, '_'), names); names.push(n); jointName.set(o, n); }
  const parent = (o: THREE.Object3D) => { let p = o.parent; while (p && !movers.has(p)) p = p.parent; return p && order.includes(p) ? p : o === scene ? null : movers.has(scene) ? scene : null; };
  const joints: RJoint[] = order.map((o) => { const { p, q } = rigid(restW.get(o)!), l = extra?.rig?.limits?.[jointName.get(o)!]; return { name: jointName.get(o)!, parent: parent(o) ? jointName.get(parent(o)!)! : null, at: p.toArray() as V3, ...(Math.abs(q.w) < 0.99999 ? { rest: q.toArray() as RJoint['rest'] } : {}), ...(l ? { min: l[0], max: l[1] } : {}) }; });
  const rig: Rig | null = joints.length ? { kind: extra?.rig && Object.hasOwn(RIGS, extra.rig.kind) ? extra.rig.kind : guessKind(names), rigid: extra?.rig?.rigid ?? !skins.length, joints } : null;
  const own = new Set(extra?.own ?? []);
  for (const mesh of meshes) {
    const g = mesh.geometry, list = Array.isArray(mesh.material) ? mesh.material : [mesh.material], groups = g.groups.length ? g.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
    for (const part of groups) {
      const cut = g.clone(); cut.setDrawRange(part.start, part.count); let m: Mesh = M.fromGeometry(cut); const skin = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? mesh as THREE.SkinnedMesh : null;
      m = M.transform(m, skin ? bindOf.get(skin.skeleton)!.clone().multiply(skin.bindMatrix) : mesh.matrixWorld);
      if (skin) m.skinIndex = m.skinIndex!.map((i) => order.indexOf(skin.skeleton.bones[i]!));
      else if (rig) { let o: THREE.Object3D | null = mesh; while (o && !movers.has(o)) o = o.parent; const n = M.pointCount(m), at = Math.max(0, order.indexOf(o ?? scene)); m.skinIndex = new Uint16Array(n * 4).fill(at); m.skinWeight = Float32Array.from({ length: n * 4 }, (_, i) => +(i % 4 === 0)); }
      m = M.compact(m); if (!m.index.length) continue; if (!m.normal) m = M.shade(m);
      const part_ = typeof mesh.userData.part === 'string' ? mesh.userData.part.slice(0, 40) : '', title = D.freeName(part_ || (mesh.name || mesh.parent?.name || name).replace(/_/g, ' ').slice(0, 40), nodes.map((n) => n.name)); nodes.push(D.newNode(title, m, mat(list[part.materialIndex ?? 0] as THREE.MeshStandardMaterial).id, own.has(part_ || mesh.name) ? { own: true } : {}));
    }
  }
  if (!nodes.length) throw new Error('There is no shape in that file');
  const clips = rig ? file.animations.map((a, i) => bakeClip(a, i)) : [];
  function bakeClip(a: THREE.AnimationClip, at: number): Clip {
    const mixer = new THREE.AnimationMixer(scene), act = mixer.clipAction(a); act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true; act.play(); const n = Math.max(1, Math.min(900, Math.round(a.duration * 30))), tracks = new Map<string, Track>();
    for (let i = 0; i <= n; i++) {
      const t = a.duration * i / n; mixer.setTime(Math.min(t, a.duration - 1e-6)); scene.updateMatrixWorld(true); const w = order.map((o) => rigid(o.matrixWorld));
      order.forEach((o, q) => { const up = parent(o), p = up ? w[order.indexOf(up)]! : null, inv = p?.q.clone().invert(), turn = inv ? inv.clone().multiply(w[q]!.q) : w[q]!.q, move = p ? w[q]!.p.clone().sub(p.p).applyQuaternion(inv!) : w[q]!.p; for (const [what, v] of [['turn', turn.toArray()], ['move', move.toArray()]] as const) { const k = what + q, tr = tracks.get(k) ?? { joint: jointName.get(o)!, what, times: [], values: [], curve: 'linear' }; tr.times.push(t); tr.values.push(...v); tracks.set(k, tr); } });
    }
    mixer.stopAllAction(); mixer.uncacheRoot(scene);
    const rest = new Map(rig!.joints.map((j) => { const p = rig!.joints.find((k) => k.name === j.parent), inv = new THREE.Quaternion(...(p?.rest ?? [0, 0, 0, 1])).invert(); return [j.name, new THREE.Vector3(...j.at).sub(new THREE.Vector3(...(p?.at ?? [0, 0, 0]))).applyQuaternion(inv)]; })), roots = new Set(rig!.joints.filter((j) => !j.parent).map((j) => j.name)), size = M.bounds(nodes.map((x) => x.mesh)), tall = Math.max(0.01, size.max[1] - size.min[1]);
    const kept = [...tracks.values()].filter((t) => { if (t.what === 'turn') return true; const r = rest.get(t.joint)!; return roots.has(t.joint) || roleOf(t.joint) === 'hips' || t.values.some((v, i) => Math.abs(v - r.getComponent(i % 3)) > tall * 0.01); }).map((t) => thin(t, 0.4));
    const e = extra?.clips?.find((c) => c.name === a.name); return { id: D.uid('c'), name: a.name.split('|').find((p) => p && !/^(armature|rig|root|scene|base ?layer)$/i.test(p)) ?? `clip ${at + 1}`, seconds: Math.max(0.05, a.duration), loop: e?.loop ?? !/death|die|attack|jump|hit|land/i.test(a.name), speed: e?.speed ?? 0, events: e?.events ?? [], tracks: kept, ...(e?.preset ? { preset: e.preset } : {}), ...(e?.prompt ? { prompt: e.prompt } : {}) };
  }
  let recipe = null; try { if (extra?.recipe) recipe = cleanRecipe(extra.recipe); } catch { /* an older studio wrote it */ }
  return { name, nodes, mats: [...mats.values()], rig, clips, behaviour: extra?.behaviour ?? D.emptyDoc().behaviour, recipe };
}
