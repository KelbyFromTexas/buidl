import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
// @ts-ignore engine files are plain JavaScript
import { twins } from '../engine/lod.js';

test('equal corners of a shape without an index are found, and only those', () => {
  const g = new THREE.SphereGeometry(1, 24, 16).toNonIndexed(), p = g.attributes.position!, parts = [[g.attributes.normal, 3], [g.attributes.uv, 2]];
  const t = twins(p, parts); for (let i = 0; i < p.count; i += 700) t.run(i, Math.min(p.count, i + 700));
  const key = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v + 0).join() + parts.map(([a, n]: any) => Array.from({ length: n }, (_, c) => (Math.round(Math.fround(a.getComponent(i, c)) * 1e4) + 0)).join()).join('|');
  const first = new Map<string, number>(); for (let i = 0; i < p.count; i++) { const k = key(i); if (!first.has(k)) first.set(k, i); assert.equal(t.first[i], first.get(k)); }
  assert.ok(first.size < p.count / 3);
});
test('minus zero is zero, and another colour or normal is another corner', () => {
  const a = (list: number[], n: number) => new THREE.BufferAttribute(new Float32Array(list), n), t = twins(a([0, 0, 1, -0, 0, 1, 0, 0, 1, 0, 0, 1], 3), [[a([1, 0, 1, 0, 0, 1, 1, 0.00001], 2), 2]]);
  t.run(0, 4); assert.deepEqual([...t.first], [0, 0, 2, 0]);
});
