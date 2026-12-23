import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { captureHandoff, markHandoffBaseline, validateHandoff } from '../engine/handoff.js';
import { addedSince, createForming, isLook, lookOf } from '../engine/forming.js';

const make = () => createWorld({ THREE, headless: true, player: { id: 'p', name: 'Player' } });
const box = (x: number, color = 0x885522, s = 1) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(s, s * 2, s), new THREE.MeshToonMaterial({ color }));
  m.position.set(x, s, 0);
  return m;
};
/** Hidden, or cut off at or below its own foot. */
const unseen = (m: THREE.Mesh) => {
  for (let o: THREE.Object3D | null = m; o; o = o.parent) if (!o.visible) return true;
  const plane = (m.material as THREE.Material).clippingPlanes?.[0];
  return !!plane && plane.normal.y === -1 && plane.constant <= new THREE.Box3().setFromObject(m).min.y;
};
const fakeRenderer = () => ({ localClippingEnabled: false });

test('only what was added counts as new, not what moved or was resized', () => {
  const a = make(), b = make();
  for (const x of [1, 2, 3]) a.add(box(x));
  const look = lookOf(a)!;
  assert.ok(isLook(look));
  assert.deepEqual(addedSince(b, look), [], 'something missing is not something new');
  // every one shifted and scaled, as when a seeded game draws one more random number
  for (const x of [1.4, 2.4, 3.4]) b.add(box(x, 0x885522, 1.2));
  assert.deepEqual(addedSince(b, look), []);
  const c = make();
  for (const x of [1, 2, 3]) c.add(box(x));
  const extra = c.add(box(9)), red = c.add(box(2, 0xff0000));
  assert.deepEqual(new Set(addedSince(c, look)), new Set([extra, red]));
  assert.deepEqual(addedSince(c, undefined), [], 'an older version that sent nothing');
});

test('the look travels in the handoff, taken after setup, and bad ones are refused', () => {
  const w = make();
  const m = w.add(box(1));
  markHandoffBaseline(w);
  const look = lookOf(w);
  m.position.x = 50; // it walked away since
  const state = captureHandoff(w, {});
  assert.equal(state.look, look);
  assert.throws(() => validateHandoff({ ...state, look: 'nope' }));
  assert.throws(() => validateHandoff({ ...state, look: '<script>' }));
});

test('a new thing rises from the ground, gets its own material back and leaves nothing behind', () => {
  const w = make();
  const old = w.add(box(-3));
  const look = lookOf(w);
  const house = new THREE.Group();
  const shared = old.material as THREE.Material;
  const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 6, 4), shared);
  wall.position.y = 3;
  house.add(wall);
  house.position.set(8, 0, 0);
  w.add(house);
  const before = w.scene.children.length;
  const renderer = fakeRenderer();
  const forming = createForming({ THREE, world: w, renderer });
  assert.equal(forming.begin(addedSince(w, look)), 1);
  assert.ok(unseen(wall), 'never a flash of the finished thing');
  assert.equal(old.material, shared);
  const heights: number[] = [];
  for (let i = 0; i < 600 && forming.busy; i++) {
    forming.update(1 / 60);
    const plane = (wall.material as THREE.Material).clippingPlanes?.[0];
    if (plane) heights.push(plane.constant);
  }
  assert.ok(heights.length > 60, 'it takes a moment');
  assert.ok(heights[0] < 0.2 && heights.at(-1)! > 5.9);
  assert.ok(heights.every((h, i) => !i || h >= heights[i - 1]));
  assert.equal(forming.busy, false);
  assert.equal(wall.material, shared);
  assert.equal(house.visible, true);
  assert.equal(shared.clippingPlanes, null);
  assert.equal(w.scene.children.length, before);
  assert.equal(renderer.localClippingEnabled, false);
});

test('stopping early shows everything at once, and land is never built', () => {
  const w = make();
  const look = lookOf(w);
  const things = [1, 5, 9].map((x) => w.add(box(x)));
  const land = w.add(new THREE.Mesh(new THREE.BoxGeometry(200, 0.2, 200), new THREE.MeshToonMaterial()));
  const landMaterial = land.material;
  const forming = createForming({ THREE, world: w, renderer: fakeRenderer() });
  forming.begin(addedSince(w, look));
  assert.equal(land.visible, true, 'the ground under the player is there from the first frame');
  assert.equal(land.material, landMaterial);
  forming.update(0.3);
  forming.finish();
  assert.ok(things.every((t) => t.visible && !t.material.clippingPlanes));
});

test('the blocks have the colours of what is seen, not of hidden helpers', () => {
  const w = make();
  const look = lookOf(w);
  w.kit.house({ at: [6, 0], color: 0xff0000, roof: 0xff0000 });
  const forming = createForming({ THREE, world: w, renderer: fakeRenderer() });
  forming.begin(addedSince(w, look));
  forming.update(0.3);
  const blocks = w.scene.children.find((o) => o.userData.forming) as THREE.InstancedMesh;
  const c = new THREE.Color();
  let red = 0, white = 0;
  for (let i = 0; i < blocks.count; i++) {
    blocks.getColorAt(i, c);
    if (c.getHex() === 0xff0000) red++;
    if (c.getHex() === 0xffffff) white++;
  }
  // the rest is its stone foot, door and windows; its smoke may lend a speck of white
  assert.ok(blocks.count > 20 && red > blocks.count * 0.4 && white < blocks.count * 0.05, `${red} red, ${white} white of ${blocks.count}`);
  forming.finish();
});

test('loose pieces that touch rise as one building, others on their own', () => {
  const w = make();
  const look = lookOf(w);
  const bricks: THREE.Mesh[] = [];
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshToonMaterial());
    m.position.set(10 + x, y + 0.5, 0);
    bricks.push(w.add(m));
  }
  const alone = w.add(box(-10));
  const forming = createForming({ THREE, world: w, renderer: fakeRenderer() });
  assert.equal(forming.begin(addedSince(w, look)), 2);
  assert.ok([...bricks, alone].every(unseen));
  for (let i = 0; i < 90; i++) forming.update(1 / 60);
  const planes = new Set(bricks.map((m) => (m.material as THREE.Material).clippingPlanes?.[0]));
  assert.equal(planes.size, 1, 'one edge for the whole wall');
  for (let i = 0; i < 600 && forming.busy; i++) forming.update(1 / 60);
  assert.ok(!forming.busy && bricks.every((m) => m.visible && !(m.material as THREE.Material).clippingPlanes));
});
