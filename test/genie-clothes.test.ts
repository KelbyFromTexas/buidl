import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld } from '../engine/runtime.js';
// @ts-ignore plain JavaScript
import { arrive, createGenie } from '../engine/genie.js';
// @ts-ignore plain JavaScript
import { dress } from '../engine/genie-clothes.js';
// @ts-ignore plain JavaScript
import { toonStyle } from '../engine/kit.js';
// @ts-ignore plain JavaScript
import { readBody } from '../engine/rig.js';
// @ts-ignore plain JavaScript
import genie from '../engine/bodies/genie.js';

const style = toonStyle(THREE);
const body = readBody(THREE, genie, style.hull);
const names = Object.keys(genie.shape);
const { cloth, skin, from } = dress(THREE, body);
const { position, normal, skinIndex, skinWeight } = body.geometry.attributes;
const index: ArrayLike<number> = body.geometry.index.array;
const picture = async () => new THREE.Texture();
/** Corners at the same spot count as one: the body is split along the seams of its picture. */
const place = (i: number) => `${Math.round(position.getX(i) * 2000)},${Math.round(position.getY(i) * 2000)},${Math.round(position.getZ(i) * 2000)}`;
const triangle = (a: number, b: number, c: number) => [place(a), place(b), place(c)].sort().join(' ');
const triangles = (list: ArrayLike<number>, at = (i: number) => i) => {
  const out: string[] = [];
  for (let t = 0; t < list.length; t += 3) out.push(triangle(at(list[t]!), at(list[t + 1]!), at(list[t + 2]!)));
  return out;
};
const weightOn = (i: number, wanted: string[]) => [0, 1, 2, 3].reduce((sum, k) => sum + (wanted.includes(names[skinIndex.getComponent(i, k)]!) ? skinWeight.getComponent(i, k) : 0), 0);

test('torso, seat and thighs are under cloth and are not drawn as skin', () => {
  const covered = new Set(triangles(cloth.index.array, (i) => from[i]));
  const bare = new Set(triangles(skin.array));
  let checked = 0;
  for (let t = 0; t < index.length; t += 3) {
    const corners = [index[t]!, index[t + 1]!, index[t + 2]!] as const;
    if (corners.reduce((sum, i) => sum + weightOn(i, ['hips', 'spine', 'chest', 'thighL', 'thighR']), 0) <= 1.5) continue;
    checked++;
    assert.ok(covered.has(triangle(...corners)), 'no cloth over a triangle');
    assert.ok(!bare.has(triangle(...corners)), 'skin left showing');
  }
  assert.ok(checked > 3000, `${checked} triangles`);
  // what skin is left is only head, neck, forearms, hands and feet
  for (let k = 0; k < skin.count; k++) {
    const i = skin.getX(k);
    assert.ok(weightOn(i, ['neck', 'head', 'foreL', 'handL', 'foreR', 'handR', 'footL', 'footR', 'armL', 'armR', 'shinL', 'shinR', 'chest']) > 0.5, 'skin in the wrong place');
  }
});

test('the clothes are sound, plain coloured and lighter than the body', () => {
  const size = cloth.attributes.position.count;
  for (const [name, a] of Object.entries(cloth.attributes) as [string, THREE.BufferAttribute][]) {
    assert.equal(a.count, size, name);
    assert.ok(Array.from(a.array).every(Number.isFinite), `${name} has a number that is not finite`);
  }
  assert.ok(Array.from(cloth.index.array as ArrayLike<number>).every((i) => i < size));
  assert.ok(Array.from(skin.array as ArrayLike<number>).every((i) => i < position.count));
  for (let i = 0; i < size; i++) {
    const w = cloth.attributes.skinWeight;
    assert.ok(Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1) < 0.02);
    for (let k = 0; k < 4; k++) assert.ok(cloth.attributes.skinIndex.getComponent(i, k) < names.length);
  }
  assert.ok(cloth.index.count / 3 < index.length / 3);
  assert.equal(body.geometry.index.array, index, 'dress changes nothing it is given');
});

test('she is dressed when she arrives, and the cloth stays outside her through the dance', async () => {
  const rig = await arrive({ picture });
  const clothes = rig.root.getObjectByName('clothes');
  assert.ok(clothes.isSkinnedMesh);
  assert.equal(clothes.skeleton, rig.mesh.skeleton);
  assert.equal(clothes.material.map, null);
  assert.ok(clothes.material.vertexColors);
  assert.ok(!clothes.castShadow);
  assert.ok(rig.mesh.geometry.index.count < index.length, 'the covered skin is not drawn');

  const bones = rig.mesh.skeleton.bones as THREE.Bone[], inverses = rig.mesh.skeleton.boneInverses as THREE.Matrix4[];
  const m = new THREE.Matrix4(), turn = new THREE.Matrix3(), n = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const poses: [string, number][] = [['rest', 0], ['idle', 0], ...[0.05, 0.17, 0.3, 0.42, 0.55, 0.63, 0.72, 0.81, 0.9, 0.97].map((t): [string, number] => ['dance', t])];
  for (const [clip, t] of poses) {
    if (clip === 'rest') {
      for (const x of bones) x.quaternion.identity(); // standing straight, as the clothes were shaped
      rig.bones.hips.position.set(...genie.shape.hips.slice(1));
    } else rig.still(clip, t);
    rig.root.updateMatrixWorld(true);
    rig.mesh.skeleton.update();
    const bone = bones.map((x, i) => new THREE.Matrix4().multiplyMatrices(x.matrixWorld, inverses[i]!));
    let near = 0, inside = 0;
    for (let v = 0; v < cloth.attributes.position.count; v++) {
      const i = from[v];
      m.elements.fill(0);
      for (let k = 0; k < 4; k++) bone[skinIndex.getComponent(i, k)]!.elements.forEach((e, at) => { m.elements[at]! += e * skinWeight.getComponent(i, k); });
      n.fromBufferAttribute(normal, i).applyMatrix3(turn.setFromMatrix4(m)).normalize();
      clothes.getVertexPosition(v, a).applyMatrix4(clothes.matrixWorld).sub(rig.mesh.getVertexPosition(i, b).applyMatrix4(rig.mesh.matrixWorld));
      const out = a.dot(n);
      if (out < 0.006) near++;
      if (out < 0) inside++;
    }
    const share = (count: number) => count / cloth.attributes.position.count;
    assert.ok(share(near) < (clip === 'rest' ? 0.001 : 0.02), `${clip} ${t}: ${(share(near) * 100).toFixed(1)}% closer than it should be`);
    assert.ok(share(inside) < (clip === 'rest' ? 0.001 : 0.01), `${clip} ${t}: ${(share(inside) * 100).toFixed(1)}% inside the body`);
  }
});

test('the cloth is let out further on the trunk than on the arms', () => {
  // in the stored pose, so this is the distance from the corner it was cut from
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  const mean = (wanted: string[]) => {
    let sum = 0, count = 0;
    for (let v = 0; v < from.length; v++) {
      if (weightOn(from[v], wanted) < 0.9) continue;
      sum += a.fromBufferAttribute(cloth.attributes.position, v).distanceTo(b.fromBufferAttribute(position, from[v]));
      count++;
    }
    return sum / count;
  };
  assert.ok(mean(['hips', 'spine', 'chest']) > 0.03, `trunk ${mean(['hips', 'spine', 'chest'])}`);
  assert.ok(mean(['armL', 'armR']) < mean(['hips', 'spine', 'chest']));
});

test('if the clothes cannot be made, the clothed stand-in stays and the bare body is never added', async () => {
  const world = createWorld({ THREE, headless: true }) as any;
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (text: string) => { warned.push(text); };
  try {
    let loading!: Promise<unknown>;
    const load = () => (loading = arrive({ picture, dressing: () => { throw new Error('no thread'); } }));
    const her = createGenie(world, {}, () => 0, load);
    const before = her.figure.children.slice();
    await assert.rejects(loading, /no thread/);
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(her.figure.children, before);
    assert.ok(before[0].visible, 'the stand-in still shows');
    assert.match(warned.join(), /genie's body: no thread/);
  } finally {
    console.warn = warn;
  }
});

test('when they can be made, the dressed body takes over from the stand-in', async () => {
  const world = createWorld({ THREE, headless: true }) as any;
  let loading!: Promise<any>;
  const her = createGenie(world, {}, () => 0, () => (loading = arrive({ picture })));
  const stand = her.figure.children[0];
  const rig = await loading;
  await new Promise((done) => setImmediate(done));
  assert.ok(her.figure.children.includes(rig.root) && rig.root.getObjectByName('clothes'));
  assert.equal(stand.visible, false);
});

test('the stand-in that plays her meanwhile has no bare trunk either', () => {
  const world = createWorld({ THREE, headless: true }) as any;
  const her = createGenie(world, {}, () => 0, null);
  const trunk = her.figure.children[0].children[0]; // figure, its body, the first part built
  const color = trunk.geometry.attributes.color as THREE.BufferAttribute;
  const skinTones = [0x45d9cb, 0x7eeadd].map((hex) => new THREE.Color(hex));
  for (let i = 0; i < color.count; i++) {
    for (const s of skinTones) assert.ok(Math.hypot(color.getX(i) - s.r, color.getY(i) - s.g, color.getZ(i) - s.b) > 0.01, 'bare skin on the trunk');
  }
});
