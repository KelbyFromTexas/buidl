// Models as games receive them: the same model in a fraction of the bytes, and a rough one of a few kilobytes that can
// stand in until it arrives. The file somebody gave is kept as it is; these are made beside it and can be made again.
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';

/** Not there on processors from before 2009, which is also what some rented servers call themselves. Pictures then stay as they are. */
export const pictures = { tool: await import('sharp').then((m) => m.default, () => null) };

const EXT = 'EXT_meshopt_compression', SIDE = 2048, ROUGH_SIDE = 128, ROUGH_TRIANGLES = 3000, WORTH = 150_000;
const LAYOUT: Record<number, [new (b: ArrayBuffer) => ArrayLike<number> & { length: number }, number]> = {
  5120: [Int8Array, 127], 5121: [Uint8Array, 255], 5122: [Int16Array, 32767], 5123: [Uint16Array, 65535], 5125: [Uint32Array, 1], 5126: [Float32Array, 1] };
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
type Numbers = { v: Float32Array; n: number; width: number };

function open(b: Buffer) {
  const end = 20 + b.readUInt32LE(12), j = JSON.parse(b.toString('utf8', 20, end));
  return { j, bin: b.subarray(end + 8, end + 8 + b.readUInt32LE(end)) };
}
/** Collects parts into a new file. */
function writer() {
  const parts: Uint8Array[] = [], views: any[] = [];
  let at = 0, unpacked = 0;
  const put = (bytes: Uint8Array) => { const byteOffset = at; parts.push(bytes); at += bytes.length; const gap = (4 - (at % 4)) % 4; if (gap) { parts.push(new Uint8Array(gap)); at += gap; } return { buffer: 0, byteOffset, byteLength: bytes.length }; };
  return {
    plain: (bytes: Uint8Array) => views.push(put(bytes)) - 1,
    packed(bytes: Uint8Array, count: number, byteStride: number, mode: 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES', filter?: string) {
      const byteLength = count * byteStride, extension = { ...put(MeshoptEncoder.encodeGltfBuffer(bytes, count, byteStride, mode, 0)), byteStride, count, mode, ...(filter ? { filter } : {}) };
      const view = { buffer: 1, byteOffset: unpacked, byteLength, ...(mode === 'ATTRIBUTES' ? { byteStride } : {}), extensions: { [EXT]: extension } };
      unpacked += byteLength + ((4 - (byteLength % 4)) % 4);
      return views.push(view) - 1;
    },
    close(j: any): Buffer {
      j.bufferViews = views;
      j.buffers = [{ byteLength: at }, ...(unpacked ? [{ byteLength: unpacked, extensions: { [EXT]: { fallback: true } } }] : [])];
      if (unpacked) for (const key of ['extensionsUsed', 'extensionsRequired']) j[key] = [...new Set([...list(j[key]), EXT, 'KHR_mesh_quantization'])];
      let text = Buffer.from(JSON.stringify(j));
      text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
      const head = Buffer.alloc(20), mid = Buffer.alloc(8);
      head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + at, 8); head.writeUInt32LE(text.length, 12); head.write('JSON', 16);
      mid.writeUInt32LE(at, 0); mid.write('BIN\0', 4, 'latin1');
      return Buffer.concat([head, text, mid, ...parts]);
    },
  };
}
const bytesOf = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

function reader(j: any, bin: Buffer) {
  /** An accessor as it is, without gaps. Null for the rare kinds that are left alone. */
  const raw = (i: number): { data: Uint8Array; n: number; width: number; kind: number; one: number; size: number } | null => {
    const a = j.accessors[i], [Kind, one] = LAYOUT[a.componentType]!, width = WIDTH[a.type]!;
    if (a.bufferView === undefined || a.sparse || !width) return null;
    const view = j.bufferViews[a.bufferView], bytes = new Kind(new ArrayBuffer(8)).length ? 8 / new Kind(new ArrayBuffer(8)).length : 1, size = bytes * width, step = view.byteStride || size, from = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const data = new Uint8Array(a.count * size);
    for (let k = 0; k < a.count; k++) data.set(bin.subarray(from + k * step, from + k * step + size), k * size);
    return { data, n: a.count, width, kind: a.componentType, one: a.normalized ? one : 1, size };
  };
  const numbers = (i: number): Numbers | null => {
    const r = raw(i);
    if (!r) return null;
    const v = Float32Array.from(new LAYOUT[r.kind]![0](r.data.buffer as ArrayBuffer) as any, (x: number) => x / r.one);
    return { v, n: r.n, width: r.width };
  };
  const picture = (image: any) => { const v = j.bufferViews[image.bufferView], from = v.byteOffset ?? 0; return bin.subarray(from, from + v.byteLength); };
  return { raw, numbers, picture };
}

/** What every picture is for: slopes and roughness show the marks of strong compression sooner than colours do. */
function uses(j: any): Map<number, 'colour' | 'numbers'> {
  const out = new Map<number, 'colour' | 'numbers'>(), seen = (o: any, key = '') => {
    if (!o || typeof o !== 'object') return;
    if (/texture$/i.test(key) && Number.isInteger(o.index)) {
      const t = j.textures?.[o.index], at = t?.extensions?.EXT_texture_webp?.source ?? t?.source;
      if (at !== undefined) out.set(at, /basecolor|emissive|diffuse|sheencolor|specularcolor/i.test(key) && out.get(at) !== 'numbers' ? 'colour' : 'numbers');
    }
    for (const [k, v] of Object.entries(o)) seen(v, k);
  };
  seen(j.materials);
  return out;
}
async function repaint(data: Buffer, side: number, kind: 'colour' | 'numbers', rough: boolean): Promise<Buffer> {
  if (!pictures.tool) return data;
  const image = pictures.tool(data, { limitInputPixels: 4096 * 4096, failOn: 'error' }).resize(side, side, { fit: 'inside', withoutEnlargement: true });
  return image.webp(rough ? { quality: 60 } : kind === 'colour' ? { quality: 85, effort: 4 } : { quality: 93, effort: 4, smartSubsample: true }).toBuffer();
}

/** For weak devices, or when a scene is full: pictures half as wide, and fewer triangles where that hardly shows. */
export const LIGHT = { side: 1024, triangles: 15_000, share: 0.4, error: 0.01 };
/** The whole model, smaller. */
export async function pack(file: Buffer, light?: typeof LIGHT): Promise<Buffer> {
  await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const { j, bin } = open(file), from = reader(j, bin), to = writer(), use = uses(j);

  for (const [i, image] of list(j.images).entries()) {
    const old = from.picture(image), fresh = await repaint(old, light?.side ?? SIDE, use.get(i) ?? 'numbers', false), better = fresh.length < old.length * 0.95;
    image.bufferView = to.plain(better ? fresh : old);
    if (better) image.mimeType = 'image/webp';
  }
  const jobs = new Map<number, string>(); // accessor -> how it is used
  const mark = (i: unknown, what: string) => { if (Number.isInteger(i)) jobs.set(i as number, jobs.has(i as number) && jobs.get(i as number) !== what ? 'PLAIN' : what); };
  for (const m of list(j.meshes)) for (const p of list(m.primitives)) {
    for (const [name, i] of Object.entries(p.attributes)) mark(i, name);
    mark(p.indices, (p.mode ?? 4) === 4 && j.accessors[p.indices]?.count % 3 === 0 ? 'TRIANGLES' : 'INDICES');
    for (const t of list(p.targets)) for (const i of Object.values(t)) mark(i, 'MORPH');
  }
  sort(j, from, jobs, light);
  for (const [i, a] of list(j.accessors).entries()) {
    if (a.sparse) {
      // its three lists move over as they are
      const move = (v: any) => { const old = j.bufferViews[v.bufferView]; const start = old.byteOffset ?? 0; v.bufferView = to.plain(bin.subarray(start, start + old.byteLength)); if (old.byteStride) throw new Error('unusual file'); };
      if (a.bufferView !== undefined) move(a);
      move(a.sparse.indices); move(a.sparse.values);
      continue;
    }
    if (a.bufferView === undefined) continue;
    const changed = moved.get(a), r = changed ?? from.raw(i), what = jobs.get(i) ?? 'PLAIN';
    if (!r) throw new Error('unusual file');
    delete a.byteOffset;
    if (what === 'TRIANGLES' || what === 'INDICES') {
      const wide = r.kind === 5121 ? { bytes: bytesOf(Uint16Array.from(r.data)), size: 2 } : { bytes: r.data, size: r.size };
      if (r.kind === 5121) a.componentType = 5123;
      a.bufferView = to.packed(wide.bytes, r.n, wide.size, what);
    } else if (r.kind === 5126 && /^(NORMAL|TANGENT)$/.test(what)) {
      const v = new Float32Array(r.data.buffer as ArrayBuffer), four = new Float32Array(r.n * 4);
      for (let k = 0; k < r.n; k++) {
        const x = v[k * r.width]!, y = v[k * r.width + 1]!, z = v[k * r.width + 2]!, long = Math.hypot(x, y, z) || 1;
        four.set([x / long, y / long, z / long, r.width === 4 ? v[k * 4 + 3]! : 0], k * 4);
      }
      a.componentType = 5122; a.normalized = true; delete a.min; delete a.max;
      a.bufferView = to.packed(MeshoptEncoder.encodeFilterOct(four, r.n, 8, 12), r.n, 8, 'ATTRIBUTES', 'OCTAHEDRAL');
    } else if (r.kind === 5126 && /^(POSITION|TEXCOORD_|COLOR_|WEIGHTS_|MORPH)/.test(what)) {
      // one part in some 30,000 of the size of a model is lost, and equal corners stay equal: no cracks
      const v = new Float32Array(r.data.buffer as ArrayBuffer), exact = /^(POSITION|MORPH)/.test(what);
      a.bufferView = to.packed(MeshoptEncoder.encodeFilterExp(v, r.n, r.size, exact ? 16 : 14, exact ? 'SharedVector' : 'Separate'), r.n, r.size, 'ATTRIBUTES', 'EXPONENTIAL');
    } else if (r.size % 4 === 0 && r.size <= 256 && r.n > 8) a.bufferView = to.packed(r.data, r.n, r.size, 'ATTRIBUTES');
    else a.bufferView = to.plain(r.data);
  }
  return to.close(j);
}

type Raw = { data: Uint8Array; n: number; width: number; kind: number; one: number; size: number };
const moved = new WeakMap<object, Raw>();
/** Neighbours in space become neighbours in the file, which is most of what makes a mesh small. Only for lists that one surface has to itself. */
function sort(j: any, from: ReturnType<typeof reader>, jobs: Map<number, string>, light?: typeof LIGHT): void {
  const count = new Map<number, number>(), shapes = list(j.meshes).flatMap((m) => list(m.primitives));
  const all = (p: any): number[] => [...Object.values(p.attributes) as number[], ...(p.indices === undefined ? [] : [p.indices])];
  for (const p of shapes) for (const i of all(p)) count.set(i, (count.get(i) ?? 0) + 1);
  const total = shapes.reduce((n, p) => n + (p.indices === undefined ? 0 : j.accessors[p.indices].count / 3), 0), keep = light ? Math.min(1, Math.max(light.triangles / total, light.share)) : 1;
  for (const p of shapes) {
    if (p.indices === undefined || jobs.get(p.indices) !== 'TRIANGLES' || list(p.targets).length || all(p).some((i) => count.get(i)! > 1 || jobs.get(i) === 'PLAIN')) continue;
    const index = from.raw(p.indices), lists = Object.values(p.attributes).map((i) => [j.accessors[i as number], from.raw(i as number)] as const);
    if (!index || !index.n || lists.some(([, r]) => !r || r.n !== lists[0]![1]!.n)) continue;
    let order = Uint32Array.from(new LAYOUT[index.kind]![0](index.data.buffer as ArrayBuffer) as any);
    // a body that bends needs the rings at its joints, which look needless while it stands still
    if (keep < 1 && !('JOINTS_0' in p.attributes)) order = fewer(p, from, order, keep, light!.error);
    const [map, n] = MeshoptEncoder.reorderMesh(order, true, true);
    // reorderMesh changes `order` in place to point at the new places
    const data = n > 65_535 ? order : Uint16Array.from(order), a = j.accessors[p.indices];
    a.componentType = n > 65_535 ? 5125 : 5123; delete a.min; delete a.max;
    a.count = order.length;
    moved.set(a, { ...index, n: order.length, kind: a.componentType, size: n > 65_535 ? 4 : 2, data: bytesOf(data) });
    for (const [accessor, r] of lists) {
      const out = new Uint8Array(n * r!.size);
      map.forEach((to, k) => { if (to !== 0xffffffff) out.set(r!.data.subarray(k * r!.size, (k + 1) * r!.size), to * r!.size); });
      accessor.count = n;
      moved.set(accessor, { ...r!, n, data: out });
    }
  }
}

/** Fewer triangles; how the picture lies on them and which way they face count as well. */
function fewer(p: any, from: ReturnType<typeof reader>, index: Uint32Array<ArrayBuffer>, share: number, error: number): Uint32Array<ArrayBuffer> {
  const place = from.numbers(p.attributes.POSITION); if (!place) return index;
  const uvs = p.attributes.TEXCOORD_0 === undefined ? null : from.numbers(p.attributes.TEXCOORD_0), ways = p.attributes.NORMAL === undefined ? null : from.numbers(p.attributes.NORMAL), extra = new Float32Array(place.n * 5);
  for (let k = 0; k < place.n; k++) { if (uvs) { extra[k * 5] = uvs.v[k * 2]!; extra[k * 5 + 1] = uvs.v[k * 2 + 1]!; } if (ways) for (let c = 0; c < 3; c++) extra[k * 5 + 2 + c] = ways.v[k * 3 + c]!; }
  const [few] = MeshoptSimplifier.simplifyWithAttributes(index, place.v, 3, extra, 5, [1, 1, 0.3, 0.3, 0.3], null, Math.max(12, Math.floor(index.length * share / 3) * 3), error);
  return few.length ? new Uint32Array(few) : index;
}

/** A rough one: few triangles, tiny pictures, no animation. Null where that would look wrong or save nothing. */
export async function rough(file: Buffer): Promise<Buffer | null> {
  const { j, bin } = open(file);
  if (file.length < WORTH || list(j.skins).length || list(j.meshes).some((m) => list(m.primitives).some((p) => list(p.targets).length))) return null;
  await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const from = reader(j, bin), to = writer(), accessors: any[] = [];
  let total = 0;
  for (const m of j.meshes) for (const p of m.primitives) total += (j.accessors[p.indices ?? p.attributes.POSITION]?.count ?? 0) / 3;
  const add = (data: Uint8Array, n: number, stride: number, a: object, mode: 'ATTRIBUTES' | 'TRIANGLES', filter?: string) => accessors.push({ ...a, count: n, bufferView: to.packed(data, n, stride, mode, filter) }) - 1;
  for (const m of j.meshes) {
    const kept: any[] = [];
    for (const p of m.primitives) {
      const place = from.numbers(p.attributes.POSITION);
      if (!place || (p.mode ?? 4) !== 4) continue;
      const index = p.indices === undefined ? Uint32Array.from({ length: Math.floor(place.n / 3) * 3 }, (_, k) => k) : (() => { const r = from.raw(p.indices); return r && Uint32Array.from(new LAYOUT[r.kind]![0](r.data.buffer as ArrayBuffer) as any); })();
      if (!index?.length) continue;
      const aim = Math.max(12, Math.floor((index.length * Math.min(1, ROUGH_TRIANGLES / total)) / 3) * 3);
      // how the picture lies on it and which way it faces count as much as its shape
      const uvs = p.attributes.TEXCOORD_0 === undefined ? null : from.numbers(p.attributes.TEXCOORD_0), ways = p.attributes.NORMAL === undefined ? null : from.numbers(p.attributes.NORMAL), extra = new Float32Array(place.n * 5);
      for (let k = 0; k < place.n; k++) { if (uvs) { extra[k * 5] = uvs.v[k * 2]!; extra[k * 5 + 1] = uvs.v[k * 2 + 1]!; } if (ways) for (let c = 0; c < 3; c++) extra[k * 5 + 2 + c] = ways.v[k * 3 + c]!; }
      const [few] = MeshoptSimplifier.simplifyWithAttributes(index, place.v, 3, extra, 5, [1, 1, 0.3, 0.3, 0.3], null, aim, 0.1);
      if (few.length > aim * 6) return null; // it does not get simpler without falling apart
      if (!few.length) continue;
      const [map, n] = MeshoptEncoder.reorderMesh(few, true, true);
      const pick = (r: Numbers | null, width: number) => { if (!r) return null; const v = new Float32Array(n * width); map.forEach((t, k) => { if (t !== 0xffffffff) for (let c = 0; c < width; c++) v[t * width + c] = c < r.width ? r.v[k * r.width + c]! : c === 3 ? 0 : 0; }); return v; };
      const xyz = pick(place, 3)!, low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      xyz.forEach((v, k) => { low[k % 3] = Math.min(low[k % 3]!, v); high[k % 3] = Math.max(high[k % 3]!, v); });
      const attributes: any = { POSITION: add(MeshoptEncoder.encodeFilterExp(xyz, n, 12, 12, 'SharedVector'), n, 12, { componentType: 5126, type: 'VEC3', min: low, max: high }, 'ATTRIBUTES', 'EXPONENTIAL') };
      const normal = p.attributes.NORMAL === undefined ? null : pick(from.numbers(p.attributes.NORMAL), 4);
      if (normal) attributes.NORMAL = add(MeshoptEncoder.encodeFilterOct(normal, n, 8, 8), n, 8, { componentType: 5122, normalized: true, type: 'VEC3' }, 'ATTRIBUTES', 'OCTAHEDRAL');
      for (const [name, width] of [['TEXCOORD_0', 2], ['TEXCOORD_1', 2]] as const) {
        const uv = p.attributes[name] === undefined ? null : pick(from.numbers(p.attributes[name]), width);
        if (uv) attributes[name] = add(MeshoptEncoder.encodeFilterExp(uv, n, 8, 11, 'Separate'), n, 8, { componentType: 5126, type: 'VEC2' }, 'ATTRIBUTES', 'EXPONENTIAL');
      }
      const short = Uint16Array.from(few);
      if (n > 65_535) return null;
      kept.push({ attributes, indices: add(bytesOf(short), few.length, 2, { componentType: 5123, type: 'SCALAR' }, 'TRIANGLES'), ...(p.material === undefined ? {} : { material: p.material }) });
    }
    m.primitives = kept; delete m.extras; delete m.weights;
  }
  if (!j.meshes.some((m: any) => m.primitives.length)) return null;
  for (const node of j.nodes) if (node.mesh !== undefined && !j.meshes[node.mesh].primitives.length) delete node.mesh;
  const base = new Map<number, number>(), images: any[] = [], textures: any[] = [];
  const materials = [];
  for (const m of list(j.materials)) {
    const old = m.pbrMetallicRoughness ?? {}, slot = old.baseColorTexture, t = slot && j.textures?.[slot.index], source = t?.extensions?.EXT_texture_webp?.source ?? t?.source;
    if (source !== undefined && !pictures.tool) return null; // with its pictures whole it would not be there any sooner
    if (source !== undefined && !base.has(source)) {
      images.push({ mimeType: 'image/webp', bufferView: to.plain(await repaint(from.picture(j.images[source]), ROUGH_SIDE, 'colour', true)) });
      base.set(source, textures.push({ source: images.length - 1 }) - 1);
    }
    materials.push({ pbrMetallicRoughness: { metallicFactor: Math.min(0.3, old.metallicFactor ?? 0.3), roughnessFactor: 0.8, ...(old.baseColorFactor ? { baseColorFactor: old.baseColorFactor } : {}),
      ...(source === undefined ? {} : { baseColorTexture: { index: base.get(source), ...(slot.texCoord ? { texCoord: slot.texCoord } : {}), ...(slot.extensions ? { extensions: slot.extensions } : {}) } }) },
      ...(m.alphaMode ? { alphaMode: m.alphaMode } : {}), ...(m.alphaCutoff ? { alphaCutoff: m.alphaCutoff } : {}), ...(m.doubleSided ? { doubleSided: true } : {}) });
  }
  const out = to.close({ asset: { version: '2.0' }, scene: j.scene ?? 0, scenes: j.scenes, nodes: j.nodes.map(({ extras: _, extensions: __, ...n }: any) => n), meshes: j.meshes, accessors, ...(materials.length ? { materials } : {}), ...(images.length ? { images, textures } : {}),
    ...(list(j.extensionsUsed).includes('KHR_texture_transform') ? { extensionsUsed: ['KHR_texture_transform'] } : {}) });
  return out.length < file.length / 4 ? out : null;
}
