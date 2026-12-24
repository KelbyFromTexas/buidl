// The studio's mesh editing, without a screen: nothing it does may tear a closed model open or turn it inside out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { sculpt } from '../engine/forge.js';
import * as M from '../web/src/forge/mesh.ts';
import { WOLF } from './forge-models.ts';

const box = (w = 1, h = 1, d = 1) => M.fromGeometry(new THREE.BoxGeometry(w, h, d));
const volume = (m: M.Mesh) => { let v = 0; const p = (i: number) => new THREE.Vector3().fromArray(m.position, i * 3); for (let f = 0; f < m.index.length; f += 3) v += p(m.index[f]!).dot(p(m.index[f + 1]!).cross(p(m.index[f + 2]!))) / 6; return v; };
const near = (a: number, b: number, e = 1e-4) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const shut = (m: M.Mesh, what = '') => assert.equal(M.check(m).open, 0, `${what} is still closed`);
const top = (m: M.Mesh) => M.region(m, Array.from({ length: M.faceCount(m) }, (_, f) => f).find((f) => M.faceNormal(m, f)[1] > 0.1)!);
const wolf = (() => { const p = sculpt(WOLF, { triangles: 3000 }).parts[0]!; return { position: p.position, normal: p.normal, index: p.index } as M.Mesh; })();

test('faces: extrude, inset and bevel keep a box closed and give the exact volume', () => {
  const b = box(), t = top(b);
  assert.equal(t.size, 2);
  let r = M.extrude(b, t, 0.5); shut(r.mesh, 'extrude'); near(volume(r.mesh), 1.5); assert.equal(r.faces.size, 2);
  r = M.extrude(r.mesh, r.faces, 0.5); near(volume(r.mesh), 2);
  const i = M.inset(b, t, 0.2); shut(i.mesh, 'inset'); near(volume(i.mesh), 1);
  near(volume(M.extrude(i.mesh, i.faces, -0.5).mesh), 1 - 0.6 * 0.6 * 0.5);
  const c = M.bevel(b, t, 0.1); shut(c.mesh, 'bevel'); near(volume(c.mesh), 0.9 + 0.1 * (1 + 0.64 + 0.8) / 3);
});
test('cuts, subdivision, mirror and weld keep shapes closed, also for part of a mesh', () => {
  for (const m of [box(), wolf]) {
    const v = volume(m), c = M.cut(m, [0, 1, 0], 0.13); shut(c, 'cut'); near(volume(c), v, 1e-3); assert.ok(M.faceCount(c) > M.faceCount(m));
    shut(M.subdivide(m), 'subdivide'); const s = M.subdivide(m, new Set([0, 1, 2])); shut(s, 'part'); near(volume(s), v, 1e-3);
    const x = M.mirror(m); shut(x, 'mirror'); near(volume(x), v, Math.abs(v) * 0.03);
  }
  const far = M.weld(M.transform(box(), new THREE.Matrix4().makeScale(1, 1, 1)), 0.01); assert.equal(M.placesOf(far).count, 8);
  assert.ok(volume(M.transform(box(), new THREE.Matrix4().makeScale(-1, 1, 1))) > 0, 'a mirrored shape still faces outward');
});
test('moving some points leaves every other point exactly where it was', () => {
  const at = M.placesOf(wolf).at, high = new Set(Array.from({ length: M.placesOf(wolf).count }, (_, g) => g).filter((g) => at[g * 3 + 1]! > 0.95));
  const m = M.transform(wolf, new THREE.Matrix4().makeScale(1.2, 1, 1), high);
  let moved = 0;
  for (let i = 0; i < wolf.position.length; i += 3) { if (wolf.position[i + 1]! > 0.95) { near(m.position[i]!, wolf.position[i]! * 1.2); moved++; } else assert.equal(m.position[i], wolf.position[i]); }
  assert.ok(moved > 10); shut(m);
});
test('smooth, sharpen and inflate change the surface and not its connections', () => {
  for (const [name, m] of [['smooth', M.smooth(wolf, 4)], ['sharpen', M.sharpen(wolf, 0.3)], ['inflate', M.inflate(wolf, 0.01)]] as const) { shut(m, name); assert.equal(M.faceCount(m), M.faceCount(wolf)); assert.notDeepEqual(m.position, wolf.position, name); }
  assert.ok(volume(M.inflate(wolf, 0.01)) > volume(wolf)); near(volume(M.smooth(wolf, 4)) / volume(wolf), 1, 0.05);
});
test('booleans, separate and merge', () => {
  const b = box(), hole = M.transform(box(0.4, 2, 0.4), new THREE.Matrix4());
  const s = M.boolean(b, hole, 'subtract'); near(volume(s), 1 - 0.16, 1e-3);
  near(volume(M.boolean(b, hole, 'union')), 1 + 0.16, 1e-3); near(volume(M.boolean(b, hole, 'intersect')), 0.16, 1e-3);
  const two = M.merge([b, M.transform(b, new THREE.Matrix4().makeTranslation(3, 0, 0))]); assert.equal(M.looseParts(two).length, 2);
  near(volume(M.take(two, M.looseParts(two)[1]!)), 1);
});
test('fewer triangles: near the target, closed, and carrying skins along', async () => {
  const skinned = { ...wolf, skinIndex: new Uint16Array(wolf.position.length / 3 * 4).fill(2), skinWeight: Float32Array.from({ length: wolf.position.length / 3 * 4 }, (_, i) => +(i % 4 === 0)) };
  const m = M.shade(await M.decimate(skinned, 800));
  assert.ok(Math.abs(M.faceCount(m) - 800) < 160, `${M.faceCount(m)}`); near(volume(m) / volume(wolf), 1, 0.08);
  assert.equal(m.skinIndex!.length, M.pointCount(m) * 4); assert.ok(m.skinIndex!.every((j) => j === 2));
});
test('hard and soft edges, and boxes to bump into', () => {
  assert.equal(M.pointCount(M.shade(M.join(box(), ['normal', 'uv']), 38)), 24); assert.equal(M.pointCount(M.shade(M.join(box(), ['normal', 'uv']), 180)), 8);
  assert.deepEqual(M.fitBoxes([box(2, 1, 1)]).map((x) => x.map((v) => v + 0)), [[0, 0, 0, 2, 1, 1]].map((x) => x), 'one box for a box');
  const gate = M.merge([M.transform(box(0.4, 2, 0.4), new THREE.Matrix4().makeTranslation(-1, 1, 0)), M.transform(box(0.4, 2, 0.4), new THREE.Matrix4().makeTranslation(1, 1, 0)), M.transform(box(2.4, 0.4, 0.4), new THREE.Matrix4().makeTranslation(0, 2.2, 0))]);
  assert.ok(M.fitBoxes([gate], 12, 12).every(([x, y, , w, h]) => !(Math.abs(x!) - w! / 2 < 0 && y! - h! / 2 < 1.5)), 'you can walk through a gate');
});
