// What is really inside a .glb: files that would break a game are refused, and the rest is measured, so whoever builds
// with a model knows its size, which way it looks, and whose animations fit its skeleton.
import { createHash } from 'node:crypto';

export type ModelFacts = {
  metres?: [number, number, number]; // width, height, depth at rest; none for a file of moves only
  bones?: number;
  skeleton?: string; // the same for files whose animations can be swapped
  turn?: number; // radians about the upright axis that make it look along +Z, when that is known and not 0
  lies?: true; // its head does not point up
  notes?: string[]; // plain sentences, made of our own words and numbers only
};
type M = number[]; // column by column, as in the file
const LAYOUT: Record<number, [number, number]> = { 5120: [1, 127], 5121: [1, 255], 5122: [2, 32767], 5123: [2, 65535], 5125: [4, 1], 5126: [4, 1] };
const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const MOST_NUMBERS = 40_000_000;
const UNIT: M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const times = (a: M, b: M): M => {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return o;
};
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const numbers = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x));

/** `bin` is the file's own data; `broken` makes the error to throw from a reason. */
export function checkModel(j: any, bin: Buffer, broken: (why: string) => Error): ModelFacts {
  const need = (ok: unknown, why: string): void => { if (!ok) throw broken(why); };
  const nodes = list(j.nodes), meshes = list(j.meshes), skins = list(j.skins), notes: string[] = [];

  /** One accessor as plain numbers. Null when it says nothing by itself (it is all zeros, or patched). */
  const read = new Map<number, { v: Float64Array; n: number; width: number } | null>();
  let room = MOST_NUMBERS;
  /** `look`: only that they are all there; the numbers themselves are not needed. */
  function values(index: unknown, what: string, type?: string, look = false) {
    const i = index as number, a = j.accessors?.[i];
    need(Number.isInteger(i) && a && typeof a === 'object', `it has no ${what}`);
    if (read.has(i)) return read.get(i)!;
    const [bytes, one] = LAYOUT[a.componentType] ?? [0, 1], width = WIDTH[a.type] ?? 0, n = a.count;
    need(bytes && width && Number.isInteger(n) && n >= 0 && (!type || a.type === type), `its ${what} are of an unknown kind`);
    if (a.bufferView === undefined || a.sparse) { read.set(i, null); return null; }
    const view = j.bufferViews?.[a.bufferView], from = (view?.byteOffset ?? 0) + (a.byteOffset ?? 0), step = view?.byteStride || bytes * width;
    need(view && [from, step, view.byteLength].every((x) => Number.isInteger(x) && x >= 0) && (view.buffer ?? 0) === 0, `its ${what} are missing`);
    need(n === 0 || ((a.byteOffset ?? 0) + step * (n - 1) + bytes * width <= view.byteLength && (view.byteOffset ?? 0) + view.byteLength <= bin.length), `its ${what} are cut off`);
    if (look) return null;
    // many lists may share the same few bytes: a small file must not fill the memory
    if ((room -= n * width) < 0) throw broken('it unpacks to more than a game can hold');
    const v = new Float64Array(n * width), data = new DataView(bin.buffer, bin.byteOffset, bin.length), scale = a.normalized ? 1 / one : 1;
    for (let k = 0; k < n; k++) for (let c = 0; c < width; c++) {
      const p = from + k * step + c * bytes;
      const x = a.componentType === 5126 ? data.getFloat32(p, true) : a.componentType === 5125 ? data.getUint32(p, true) : a.componentType === 5123 ? data.getUint16(p, true)
        : a.componentType === 5122 ? data.getInt16(p, true) : a.componentType === 5121 ? data.getUint8(p) : data.getInt8(p);
      if (!Number.isFinite(x)) throw broken(`its ${what} hold something that is not a number`);
      v[k * width + c] = x * scale;
    }
    const out = { v, n, width };
    read.set(i, out);
    return out;
  }

  // the tree: every part has one parent, and no part is inside itself
  const parent = new Array<number>(nodes.length).fill(-1);
  nodes.forEach((node, i) => {
    need(node && typeof node === 'object', 'a part is empty');
    for (const c of list(node.children)) { need(Number.isInteger(c) && nodes[c] && parent[c] === -1 && c !== i, 'its parts are tangled'); parent[c] = i; }
  });
  const world = new Array<M | undefined>(nodes.length);
  const local = (node: any): M => {
    if (node.matrix !== undefined) { need(numbers(node.matrix, 16), 'a part has no proper place'); return node.matrix; }
    const t = node.translation ?? [0, 0, 0], q = node.rotation ?? [0, 0, 0, 1], s = node.scale ?? [1, 1, 1];
    need(numbers(t, 3) && numbers(q, 4) && numbers(s, 3), 'a part has no proper place');
    const [x, y, z, w] = q, [a, b, c] = s;
    return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
      2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, t[0], t[1], t[2], 1];
  };
  // from the roots down, without recursion: a file may be thousands of parts deep
  const seen: number[] = [];
  nodes.forEach((_, i) => { if (parent[i] === -1) seen.push(i); });
  for (let k = 0; k < seen.length; k++) {
    const i = seen[k]!, up = parent[i]!;
    world[i] = times(up < 0 ? UNIT : world[up]!, local(nodes[i]));
    for (const c of list(nodes[i].children)) seen.push(c);
  }
  need(seen.length === nodes.length, 'its parts are tangled');

  const shown = new Set<number>(), scene = j.scenes?.[j.scene ?? 0], queue = list(scene?.nodes).slice();
  need(!j.scenes || scene, 'it has no scene');
  for (let k = 0; k < queue.length; k++) { const i = queue[k]; need(nodes[i], 'its scene is missing a part'); if (!shown.has(i)) { shown.add(i); for (const c of list(nodes[i].children)) queue.push(c); } }

  const bones = skins.map((skin) => {
    const joints = list(skin?.joints);
    need(joints.length && joints.every((i) => nodes[i]), 'its skeleton is missing a bone');
    const inverse = skin.inverseBindMatrices === undefined ? null : values(skin.inverseBindMatrices, 'bones', 'MAT4');
    need(!inverse || inverse.n >= joints.length, 'its skeleton is missing a bone');
    return { joints, at: joints.map((i, k) => (inverse ? times(world[i]!, [...inverse.v.subarray(k * 16, k * 16 + 16)]) : world[i]!)) };
  });

  // every corner where it stands at rest
  const places: number[] = [];
  let loose = 0, bare = 0, surfaces = 0;
  nodes.forEach((node, i) => {
    if (node.mesh === undefined) return;
    const mesh = meshes[node.mesh], skin = node.skin === undefined ? null : bones[node.skin];
    need(mesh, 'a part has no shape');
    need(skin !== undefined, 'a part has no skeleton');
    for (const p of list(mesh.primitives)) {
      const points = values(p?.attributes?.POSITION, 'corners', 'VEC3'), n = j.accessors[p.attributes.POSITION].count;
      for (const [name, index] of Object.entries(p.attributes)) { values(index, 'surface numbers', undefined, true); need(j.accessors[index as number].count >= n, 'a surface has too few numbers'); }
      for (const shape of list(p.targets)) for (const index of Object.values(shape ?? {})) values(index, 'face shapes', undefined, true);
      const index = p.indices === undefined ? null : values(p.indices, 'triangles', 'SCALAR');
      if (index) for (const k of index.v) if (k >= n) throw broken('a triangle points at a corner that is not there');
      const material = j.materials?.[p.material];
      need(p.material === undefined || material, 'a surface has no material');
      if (material?.pbrMetallicRoughness?.baseColorTexture && p.attributes[`TEXCOORD_${material.pbrMetallicRoughness.baseColorTexture.texCoord ?? 0}`] === undefined) bare++;
      if (!shown.has(i)) continue;
      surfaces++;
      if (!points) continue;
      const who = skin && p.attributes.JOINTS_0 !== undefined ? values(p.attributes.JOINTS_0, 'bone numbers', 'VEC4') : null;
      const much = who && p.attributes.WEIGHTS_0 !== undefined ? values(p.attributes.WEIGHTS_0, 'bone weights', 'VEC4') : null;
      for (let k = 0; k < n; k++) {
        if (places.length > 2_000_000) break; // the same shape a thousand times over: enough is known
        const x = points.v[k * 3]!, y = points.v[k * 3 + 1]!, z = points.v[k * 3 + 2]!;
        let X = 0, Y = 0, Z = 0, sum = 0;
        const add = (m: M, w: number) => { X += w * (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!); Y += w * (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!); Z += w * (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!); sum += w; };
        if (who && much) {
          for (let c = 0; c < 4; c++) {
            const w = much.v[k * 4 + c]!, m = skin!.at[who.v[k * 4 + c]!];
            if (w > 0) { if (!m) throw broken('its skin hangs on a bone that is not there'); add(m, w); }
          }
          if (sum <= 0) { loose++; continue; }
          X /= sum; Y /= sum; Z /= sum;
        } else add(world[i]!, 1);
        places.push(X, Y, Z);
      }
    }
  });
  need(places.every(Number.isFinite), 'its size is not a number');

  for (const move of list(j.animations)) {
    for (const s of list(move?.samplers)) {
      const at = values(s?.input, 'moves', 'SCALAR'), to = values(s?.output, 'moves');
      if (at) for (let k = 1; k < at.n; k++) if (at.v[k]! < at.v[k - 1]!) throw broken('a move runs backwards in time');
      need(!at || !to || (at.n > 0 && to.n >= at.n), 'a move is cut off');
    }
    for (const c of list(move?.channels)) need(list(move.samplers)[c?.sampler] && (c.target?.node === undefined || nodes[c.target.node]), 'a move is for a part that is not there');
  }

  if (!places.length) { need(list(j.animations).length, 'there is nothing in it to see'); return skeletonOf({}); }
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < places.length; k++) { const c = k % 3, v = places[k]!; if (v < low[c]!) low[c] = v; if (v > high[c]!) high[c] = v; }
  const size = low.map((v, c) => high[c]! - v), longest = Math.max(...size), round = (v: number) => Number(v.toPrecision(3)), say = (v: number) => String(round(v));
  need(longest > 0, 'it has no size');
  const facts: ModelFacts = { metres: size.map(round) as [number, number, number] };

  if (longest > 60) notes.push(`The file is ${say(longest)} metres long. Unless it is meant to be that huge, it was made in ${longest > 600 ? 'millimetres' : 'centimetres'}: give its height.`);
  else if (longest < 0.05) notes.push(`The file is only ${say(longest * 100)} centimetres long: give its height.`);
  // a few corners far from all others make everything else tiny
  const inner = [0, 1, 2].map((c) => { const every = Math.ceil(places.length / 150_000), all = Float64Array.from({ length: Math.floor(places.length / 3 / every) }, (_, k) => places[k * every * 3 + c]!).sort(), cut = Math.floor(all.length * 0.005); return all[all.length - 1 - cut]! - all[cut]!; });
  if (places.length > 600 && Math.max(...inner) < longest / 3) notes.push('A few stray corners lie far from the rest, so it will look too small: clean the file or give a larger height.');
  const off = Math.hypot((low[0]! + high[0]!) / 2, (low[2]! + high[2]!) / 2);
  if (off > longest) notes.push(`Its own pivot is ${say(off)} metres away from it: leave pivot alone.`);
  if (loose) notes.push(`${loose} corners hang on no bone and will stay behind when it moves.`);
  if (bare) notes.push('A surface has a picture but no numbers to lay it on, so it shows one colour.');
  if (surfaces > 40) notes.push(`It is made of ${surfaces} separate surfaces, which is slow to draw: use only a few of it.`);

  return skeletonOf(facts);

  function skeletonOf(facts: ModelFacts): ModelFacts {
    const joints = [...new Set(bones.flatMap((b) => b.joints as number[]))];
    if (joints.length) {
      // exporters put their own words in front: 'mixamorig:Hips', 'Armature_Hips', 'Bip01 Head'
      const names = joints.map((i) => String(nodes[i].name ?? '').toLowerCase());
      facts.bones = joints.length;
      facts.skeleton = createHash('sha256').update(JSON.stringify(joints.map((i) => String(nodes[i].name ?? i)).sort())).digest('hex').slice(0, 6);
      if (joints.length > 120) notes.push(`Its skeleton has ${joints.length} bones, which is slow for a crowd.`);
      const at = (want: RegExp) => { const k = names.findIndex((n) => want.test(n)); return k < 0 ? null : world[joints[k]!]!.slice(12, 15); };
      const side = (letter: string, word: string) => at(new RegExp(`${word}.*(thigh|upleg|upperleg|hip_|shoulder|upperarm|arm)|(thigh|upleg|upperleg|shoulder|upperarm|arm)[ ._-]?${letter}$|(^|[ ._-])${letter}[ ._-](thigh|upleg|shoulder|upperarm|arm)`));
      const hips = at(/hips|pelvis/), head = at(/head$/), left = side('l', 'left'), right = side('r', 'right');
      if (hips && head) {
        const up = head.map((v, c) => v - hips[c]!), tall = Math.hypot(...up);
        if (tall > 0 && up[1]! / tall < 0.7 && left && right) facts.lies = true; // a skeleton of four legs has its head in front too, so both arms must be known
        else if (left && right) {
          const [x, , z] = left.map((v, c) => v - right[c]!), a = Math.round(-Math.atan2(-z!, x!) / (Math.PI / 2)) * (Math.PI / 2); // left is +X when it looks along +Z
          if (Math.hypot(x!, z!) > tall * 0.05 && Math.abs(a) > 0.1) facts.turn = Number(a.toFixed(2));
        }
      }
    }
    if (notes.length) facts.notes = notes;
    return facts;
  }
}
