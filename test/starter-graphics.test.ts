import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import field from '../games-templates/field/game.js';
import arena from '../games-templates/blank/game.js';
import colossus from '../games-templates/colossus/game.js';

function start(game: typeof field | typeof arena | typeof colossus) {
  const errors: string[] = [];
  const world = createWorld({ THREE, headless: true, seed: 66023, onError: (e: Error) => errors.push(e.message) });
  game.setup(world);
  step(world, game, 1 / 60);
  assert.deepEqual(errors, []);
  return world;
}

test('pasture horizon is outside the playable lawn; flowers share batches and ball remains playable', () => {
  const w = start(field);
  assert.equal(w.solids.size, 0);
  assert.ok(w.things.has('ball'));
  const hills = w.scene.getObjectByName('Pasture horizon');
  assert.ok(hills.isMesh && hills.userData.scenery);
  const a = hills.geometry.attributes.position;
  for (let i = 0; i < a.count; i++) assert.ok(Math.hypot(a.getX(i), a.getZ(i)) > 110);
  let meshes = 0;
  w.scene.traverse((o: THREE.Object3D) => { if (o instanceof THREE.Mesh) meshes++; });
  assert.ok(meshes < 45, 'avoid returning to a separate draw per petal color per tiny clump');
});

test('observatory dressing has front-facing facets, preserves collisions, and the star race starts', () => {
  const w = start(arena);
  const dial = w.scene.getObjectByName('Observatory dial');
  const normals = dial.geometry.attributes.normal;
  for (let i = 0; i < normals.count; i++) assert.ok(normals.getY(i) > 0.99, 'inlays must face the player');
  assert.equal(w.scene.getObjectByName('Suspended basalt').count, 24);
  assert.equal(w.solids.size, 22);
  assert.equal(w.groundAt(0, 0), 0);
  assert.equal(w.groundAt(22.01, 0), -Infinity);
  assert.deepEqual(w.shared.star, { n: 1, spot: 0 });
});

test('guardian has a readable core socket, single-batch paving, and the original encounter starts', () => {
  const w = start(colossus);
  assert.equal(w.scene.getObjectByName('Broken paving').count, 70);
  const socket = w.scene.getObjectByName('Guardian core socket');
  assert.ok(socket?.visible);
  assert.equal(socket.material.name, 'surface: brushedMetal');
  assert.ok(socket.material.normalMap?.isDataTexture);
  assert.ok(socket.material.roughness >= 0.5, 'a worn bronze relic, not a mirror');
  assert.ok(w.scene.environment?.name.includes('dusk'), 'reflection probe installed');
  assert.equal(w.scene.environmentIntensity, 0.42);
  assert.ok(w.scene.getObjectByName('Scoured ridgeline')?.userData.scenery);
  assert.equal(w.solids.size, 14);
  assert.equal(w.shared.phase, 'fight');
  assert.equal(w.shared.hp, 1800);
  assert.equal(w.me.data.hp, 100);
});
