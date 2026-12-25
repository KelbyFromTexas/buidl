// What a game takes out of its scene leaves the graphics memory after a while, and nothing that is still shown does.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createTidy } from '../engine/tidy.js';

const setup = (o = {}) => {
  const scene = new THREE.Scene(), tidy = createTidy({ THREE, scene, most: 10, ...o } as any) as any, gone: unknown[] = [];
  const make = (map: THREE.Texture | null = null, geometry: THREE.BufferGeometry = new THREE.BoxGeometry()) => {
    const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map })); for (const x of [m, m.geometry, map]) x?.addEventListener('dispose' as never, () => gone.push(x)); return m;
  };
  return { scene, tidy, gone, make, frames: (n = 30) => { while (n--) tidy.update(); } };
};

test('a few removed things stay ready, many do not, and the longest gone go first', () => {
  const { scene, gone, make, frames, tidy } = setup(), all = Array.from({ length: 12 }, () => make());
  for (const m of all.slice(0, 4)) { scene.add(m); scene.remove(m); } frames(90); assert.equal(gone.length, 0);
  for (const m of all.slice(4)) { scene.add(m); m.removeFromParent(); } frames();
  assert.ok(gone.includes(all[0]!.geometry) && gone.includes(all[0]!), 'the oldest, with the record the renderer has of it'); assert.ok(!gone.includes(all[11]!.geometry)); assert.ok(tidy.stats.waiting <= 5); assert.equal(tidy.stats.freed, gone.length);
});

test('what is still shown stays: back again, shared, or the background', () => {
  const { scene, gone, make, frames } = setup(), shared = new THREE.BoxGeometry(), sky = new THREE.DataTexture(new Uint8Array(4), 1, 1), back = make(), twin = make(null, shared);
  scene.background = sky; scene.add(twin, back); scene.remove(back); const nested = new THREE.Group(); nested.add(back); scene.add(nested);
  const one = make(sky, shared); scene.add(one); scene.remove(one);
  for (let i = 0; i < 20; i++) { const m = make(); scene.add(m); scene.remove(m); } frames(60);
  assert.ok(gone.length > 20); for (const x of [shared, back.geometry, sky, twin, back]) assert.ok(!gone.includes(x));
});

test('one large picture is enough, and groups are looked through', () => {
  const { scene, gone, make, frames } = setup({ most: 1000, mostBytes: 1000 }), big = new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64), group = new THREE.Group(); group.add(make(big)); scene.add(group); scene.remove(group);
  frames(); assert.ok(gone.includes(big));
  const target = new THREE.WebGLRenderTarget(64, 64), m = make(target.texture); let lost = false; target.texture.addEventListener('dispose', () => { lost = true; }); scene.add(m); scene.remove(m); frames(60); assert.equal(lost, false, 'a mirror or minimap belongs to its target');
});
