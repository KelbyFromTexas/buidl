// Puts a rigged GLB on the engine's own 17-bone skeleton and writes it as a small script the sandbox may import.
// node tools/bake-body.mjs model.glb texture.(png|webp) out.js '{"height":1.78,"names":{...},"clips":{...}}'
//
// The mesh keeps the pose it was made in. Each bone carries the turn that would straighten it (body facing -z,
// limbs hanging down), so rotations written for the straight body fit any model.
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';

const [file, picture, out, options] = process.argv.slice(2);
const o = JSON.parse(readFileSync(options, 'utf8'));
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const DOWN = V(0, -1, 0);

// ---- the file
const b = readFileSync(file), n = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + n)), bin = b.subarray(28 + n);
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function read(i) {
  const a = j.accessors[i], v = j.bufferViews[a.bufferView], C = TYPES[a.componentType], k = WIDTH[a.type];
  const step = v.byteStride || k * C.BYTES_PER_ELEMENT, scale = a.normalized ? 1 / (2 ** (C.BYTES_PER_ELEMENT * 8 - (C.name[0] === 'U' ? 0 : 1)) - 1) : 1;
  return Array.from({ length: a.count }, (_, e) => {
    const at = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0) + e * step;
    return Array.from(new C(b.buffer.slice(at, at + k * C.BYTES_PER_ELEMENT)), (x) => x * scale);
  });
}
const nodes = j.nodes.map((x) => {
  const g = new THREE.Object3D();
  if (x.matrix) new THREE.Matrix4().fromArray(x.matrix).decompose(g.position, g.quaternion, g.scale);
  if (x.translation) g.position.fromArray(x.translation);
  if (x.rotation) g.quaternion.fromArray(x.rotation);
  if (x.scale) g.scale.fromArray(x.scale);
  g.name = x.name ?? '';
  return g;
});
j.nodes.forEach((x, i) => (x.children ?? []).forEach((c) => nodes[i].add(nodes[c])));
const top = nodes[j.scenes[0].nodes[0]];
top.updateMatrixWorld(true);

// ---- which joint is which bone
const joints = j.skins[0].joints;
const nameOf = (i) => nodes[joints[i]].name;
const joint = {}; // bone -> joint number
for (const [bone, pattern] of Object.entries(o.names)) {
  joint[bone] = joints.findIndex((_, i) => new RegExp(pattern).test(nameOf(i)));
  if (joint[bone] < 0) throw new Error(`no joint for ${bone}`);
}
const ibm = read(j.skins[0].inverseBindMatrices).map((m) => new THREE.Matrix4().fromArray(m));
const plain = (m) => m.elements.every((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) < 1e-6);
const known = joints.findIndex((_, i) => !plain(ibm[i]) && nodes[joints[i]].matrixWorld.clone().multiply(ibm[i]).elements[15]);
const worldScale = V().setFromMatrixScale(nodes[joints[known]].matrixWorld.clone().multiply(ibm[known])).x;
// joints that hold no vertices have no bind of their own: the file's resting pose tells where they are
const bind = joints.map((_, i) => (plain(ibm[i]) ? new THREE.Matrix4().makeScale(1 / worldScale, 1 / worldScale, 1 / worldScale).multiply(nodes[joints[i]].matrixWorld) : ibm[i].clone().invert()));

// ---- the mesh, turned to face -z, in metres
const prims = j.nodes.flatMap((x) => (x.mesh !== undefined && x.skin !== undefined ? j.meshes[x.mesh].primitives : []));
let points = [], normals = [], uvs = [], ji = [], jw = [], index = [];
for (const p of prims) {
  const base = points.length, a = p.attributes, tile = o.tiles?.[p.material];
  points.push(...read(a.POSITION));
  normals.push(...read(a.NORMAL));
  uvs.push(...read(a.TEXCOORD_0).map(([u, v]) => (tile ? [(tile[0] + u) / o.grid[0], (tile[1] + v) / o.grid[1]] : [u, v])));
  ji.push(...read(a.JOINTS_0));
  jw.push(...read(a.WEIGHTS_0));
  index.push(...read(p.indices).map(([i]) => i + base));
}
const low = Math.min(...points.map((p) => p[1])), high = Math.max(...points.map((p) => p[1]));
const size = o.height / (high - low);
const turned = ([x, y, z]) => V(-x * size, (y - low) * size, -z * size);
points = points.map(turned);
normals = normals.map(([x, y, z]) => V(-x, y, -z).normalize());
const at = (i) => turned(V().setFromMatrixPosition(bind[i]).toArray());

// ---- the straight body
const SIDES = ['L', 'R'];
const pos = {};
for (const [bone, i] of Object.entries(joint)) pos[bone] = at(i);
if (!pos.chest) pos.chest = pos.spine.clone().lerp(pos.head, 0.42);
if (!pos.neck) pos.neck = pos.head.clone();
if (pos.neck.distanceTo(pos.head) < 0.01) pos.head = pos.neck.clone().add(V(0, 0.02, 0));
const basis = (x, up) => { // turns the frame (x, up) of the model onto the straight axes
  const y = up.clone().addScaledVector(x, -up.dot(x)).normalize();
  return Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y))).invert();
};
const between = (a, c) => Q().setFromUnitVectors(a.clone().normalize(), c.clone().normalize());
const dir = (a, c) => pos[c].clone().sub(pos[a]).normalize();
const A = {};
const across = (a, c) => pos[c].clone().sub(pos[a]).normalize();
const trunk = pos.neck.clone().sub(pos.hips).setZ(0); // someone drawn with a hip out still has a straight back
A.hips = basis(across('thighL', 'thighR'), trunk);
A.chest = basis(across('armL', 'armR'), trunk);
A.spine = A.hips.clone().slerp(A.chest, 0.5);
A.neck = A.chest.clone();
A.head = o.head ? Q().setFromEuler(new THREE.Euler(...o.head.map((d) => d * Math.PI / 180))) : A.chest.clone();
for (const s of SIDES) {
  const u = dir(`arm${s}`, `fore${s}`), f = dir(`fore${s}`, `hand${s}`), hinge = u.clone().cross(f);
  if (hinge.length() > 0.35) {
    // an arm drawn bent tells which way its elbow goes
    hinge.normalize();
    A[`arm${s}`] = basis(hinge, u.clone().negate());
    A[`fore${s}`] = basis(hinge, f.clone().negate());
  } else {
    A[`arm${s}`] = between(u, DOWN);
    A[`fore${s}`] = between(f.clone().applyQuaternion(A[`arm${s}`]), DOWN).multiply(A[`arm${s}`]);
  }
  const palm = joint[`finger${s}`] !== undefined ? pos[`finger${s}`].clone().sub(pos[`hand${s}`]).normalize() : f;
  A[`hand${s}`] = between(palm.clone().applyQuaternion(A[`fore${s}`]), DOWN).multiply(A[`fore${s}`]);
  const toe = joint[`toe${s}`] !== undefined ? pos[`toe${s}`].clone().sub(pos[`foot${s}`]) : V(0, 0, -1);
  const yaw = Q().setFromUnitVectors(V(toe.x, 0, toe.z).normalize(), V(0, 0, -1));
  A[`foot${s}`] = yaw;
  const thigh = dir(`thigh${s}`, `shin${s}`), shin = dir(`shin${s}`, `foot${s}`);
  A[`thigh${s}`] = between(thigh.clone().applyQuaternion(yaw), DOWN).multiply(yaw);
  A[`shin${s}`] = between(shin.clone().applyQuaternion(A[`thigh${s}`]), DOWN).multiply(A[`thigh${s}`]);
}
const PARENT = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck' };
for (const s of SIDES) Object.assign(PARENT, { [`arm${s}`]: 'chest', [`fore${s}`]: `arm${s}`, [`hand${s}`]: `fore${s}` });
for (const s of SIDES) Object.assign(PARENT, { [`thigh${s}`]: 'hips', [`shin${s}`]: `thigh${s}`, [`foot${s}`]: `shin${s}` });
const NAMES = Object.keys(PARENT);
const rest = { hips: pos.hips.clone() };
for (const k of NAMES.slice(1)) rest[k] = pos[k].clone().sub(pos[PARENT[k]]).applyQuaternion(A[PARENT[k]]).add(rest[PARENT[k]]);
for (const k of ['hips', 'spine', 'chest', 'neck', 'head']) rest[k].x = 0;
for (const k of ['arm', 'fore', 'hand', 'thigh', 'shin', 'foot']) {
  const wide = (rest[k + 'R'].x - rest[k + 'L'].x) / 2;
  rest[k + 'R'].x = wide;
  rest[k + 'L'].x = -wide;
}
// the ankles of a straight body stand level, at the height the model's own soles need
const ankle = SIDES.map((s) => {
  const i = NAMES.indexOf(`foot${s}`);
  return { i, y: pos[`foot${s}`].y };
});
const lift = (ankle[0].y + ankle[1].y) / 2 - (rest.footL.y + rest.footR.y) / 2;
for (const k of NAMES) rest[k].y += lift;

// ---- weights: a joint without a bone of its own belongs to the nearest one above it
const boneOf = joints.map((node, i) => {
  for (let g = nodes[node]; g; g = g.parent) {
    const hit = Object.entries(joint).find(([, k]) => nodes[joints[k]] === g);
    if (hit) return hit[0].replace('finger', 'hand').replace('toe', 'foot');
  }
  return 'hips';
});
const smooth = (a, c, v) => { const k = Math.max(0, Math.min(1, (v - a) / (c - a))); return k * k * (3 - 2 * k); };
const skin = points.map((p, i) => {
  const w = new Map();
  ji[i].forEach((k, c) => {
    if (!jw[i][c]) return;
    const bone = boneOf[k];
    // one joint for the whole trunk: shared between two, so the back can bend
    if (bone === 'spine' && joint.chest === undefined) {
      const up = smooth(pos.spine.y + 0.02, pos.chest.y + 0.12, p.y);
      w.set('spine', (w.get('spine') ?? 0) + jw[i][c] * (1 - up));
      w.set('chest', (w.get('chest') ?? 0) + jw[i][c] * up);
    } else w.set(bone, (w.get(bone) ?? 0) + jw[i][c]);
  });
  const list = [...w].sort((x, y) => y[1] - x[1]).slice(0, 4), sum = list.reduce((s, x) => s + x[1], 0);
  while (list.length < 4) list.push(['hips', 0]);
  const parts = list.map(([k, v]) => [NAMES.indexOf(k), Math.round((v / sum) * 255)]);
  parts[0][1] += 255 - parts.reduce((s, x) => s + x[1], 0);
  return parts;
});

// ---- movements that came with the file
const FLIP = (q) => new THREE.Quaternion(-q.x, q.y, -q.z, q.w);
const clips = {};
const restQ = bind.map((m) => { const q = Q(); m.decompose(V(), q, V()); return q; });
for (const [name, c] of Object.entries(o.clips ?? {})) {
  const anim = j.animations.find((a) => new RegExp(c.from).test(a.name));
  const tracks = anim.channels.map((ch) => ({ node: nodes[ch.target.node], path: ch.target.path, t: read(anim.samplers[ch.sampler].input).map((x) => x[0]), v: read(anim.samplers[ch.sampler].output) }));
  const from = c.start ?? 0, end = c.end ?? Math.max(...tracks.map((t) => t.t[t.t.length - 1]));
  const frames = Math.round((end - from) * (c.fps ?? 24)), blend = Math.round((c.blend ?? 0) * (c.fps ?? 24));
  const sample = (time) => {
    for (const t of tracks) {
      let i = t.t.findIndex((x) => x > time);
      if (i < 0) i = t.t.length - 1;
      const a = Math.max(0, i - 1), k = t.t[i] === t.t[a] ? 0 : Math.max(0, Math.min(1, (time - t.t[a]) / (t.t[i] - t.t[a])));
      if (t.path === 'rotation') t.node.quaternion.fromArray(t.v[a]).slerp(Q().fromArray(t.v[i]), k);
      else t.node[t.path === 'scale' ? 'scale' : 'position'].fromArray(t.v[a]).lerp(V(...t.v[i]), k);
    }
    top.updateMatrixWorld(true);
    const world = {};
    for (const k of NAMES) {
      const i = joint[k] ?? (k === 'chest' ? joint.spine : joint.head);
      const now = Q();
      nodes[joints[i]].matrixWorld.decompose(V(), now, V());
      world[k] = FLIP(now.multiply(restQ[i].clone().invert())).multiply(A[k].clone().invert());
    }
    const local = NAMES.map((k) => (PARENT[k] ? world[PARENT[k]].clone().invert().multiply(world[k]) : world[k].clone()));
    const p = V().setFromMatrixPosition(nodes[joints[joint.hips]].matrixWorld).divideScalar(worldScale);
    return { local, at: turned(p.toArray()).sub(rest.hips) };
  };
  const list = Array.from({ length: frames }, (_, f) => sample(from + f / (c.fps ?? 24)));
  // the end runs into the beginning
  for (let f = 0; f < blend; f++) {
    const tail = sample(end + f / (c.fps ?? 24)), k = 1 - smooth(0, blend, f);
    if (end + blend / (c.fps ?? 24) > Math.max(...tracks.map((t) => t.t[t.t.length - 1])) + 0.01) break;
    list[f].local.forEach((q, i) => q.slerp(tail.local[i], k));
    list[f].at.lerp(tail.at, k);
  }
  const mean = list.reduce((s, x) => s.add(x.at), V()).divideScalar(frames);
  const q16 = new Int16Array(frames * NAMES.length * 4), p16 = new Int16Array(frames * 3);
  list.forEach((x, f) => {
    x.local.forEach((q, i) => q.normalize().toArray().forEach((v, a) => { q16[(f * NAMES.length + i) * 4 + a] = Math.round(v * 32767); }));
    [x.at.x - mean.x, x.at.y, x.at.z - mean.z].forEach((v, a) => { p16[f * 3 + a] = Math.round(v * 8192); });
  });
  clips[name] = { frames, seconds: frames / (c.fps ?? 24), upper: !!c.upper, q: b64(q16), at: b64(p16) };
}

// ---- out
function b64(a) { return Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64'); }
const box = new THREE.Box3().setFromPoints(points), span = box.getSize(V());
const mime = picture.endsWith('.webp') ? 'image/webp' : 'image/png';
const round = (v) => Math.round(v * 1e5) / 1e5;
const body = {
  credit: j.asset.extras && { title: j.asset.extras.title, author: j.asset.extras.author, license: j.asset.extras.license, source: j.asset.extras.source },
  shape: Object.fromEntries(NAMES.map((k) => [k, [PARENT[k], ...rest[k].toArray().map(round)]])),
  bind: Object.fromEntries(NAMES.map((k) => [k, [...pos[k].toArray(), ...A[k].toArray()].map(round)])),
  min: box.min.toArray().map(round), span: span.toArray().map(round),
  position: b64(Uint16Array.from(points.flatMap((p) => [0, 1, 2].map((a) => Math.round(((p.getComponent(a) - box.min.getComponent(a)) / span.getComponent(a)) * 65535))))),
  normal: b64(Int8Array.from(normals.flatMap((v) => v.toArray().map((x) => Math.round(x * 127))))),
  uv: b64(Uint16Array.from(uvs.flat().map((v) => Math.round(Math.max(0, Math.min(1, v)) * 65535)))),
  bone: b64(Uint8Array.from(skin.flatMap((s) => s.map((x) => x[0])))),
  weight: b64(Uint8Array.from(skin.flatMap((s) => s.map((x) => x[1])))),
  index: b64(Uint16Array.from(index)),
  clips,
  picture: `data:${mime};base64,${readFileSync(picture).toString('base64')}`,
};
const c = body.credit;
writeFileSync(out, `// Made by tools/bake-body.mjs, do not edit.\n// "${c.title}" by ${c.author}, ${c.license}, ${c.source}\n// Changed: slimmed, put on this engine's skeleton, texture repacked.\nexport default ${JSON.stringify(body, null, 1)};\n`);
console.log(out, 'points', points.length, 'triangles', index.length / 3, 'KB', Math.round(readFileSync(out).length / 1024));
for (const k of NAMES) console.log(k.padEnd(7), rest[k].toArray().map((v) => v.toFixed(3)).join(' '));
