import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { createFlocks } from '../engine/flock.js';

test('same-appearance wind trees keep individual shader origins while static trees flock', () => {
  const world = createWorld({ THREE, headless: true, seed: 442 });
  const camera = new THREE.PerspectiveCamera();
  const scene = new THREE.Scene();
  function sameTrees(wind: boolean) {
    const byGeometry = new Map<THREE.BufferGeometry, THREE.Mesh[]>();
    // The kit chooses one of three cached geometry variants. Eighteen of one
    // species guarantee at least six sharing the very same geometry/material.
    for (let i = 0; i < 18; ++i) {
      const tree = world.kit.tree({ kind: 'pine', add: false, ...(wind ? {} : { wind: false }) });
      tree.position.set(i * 3, 0, -10);
      scene.add(tree); tree.updateMatrixWorld(true);
      const mesh = tree.children[0] as THREE.Mesh;
      const group = byGeometry.get(mesh.geometry) ?? [];
      group.push(mesh); byGeometry.set(mesh.geometry, group);
    }
    const meshes = [...byGeometry.values()].find(group => group.length >= 6)!;
    assert.ok(meshes.length >= 6);
    assert.ok(meshes.every(mesh => mesh.material === meshes[0]!.material));
    const mat = meshes[0]!.material as THREE.Material & {gpu?: {effects: {name: string; values: {instanced?: boolean}}[]}};
    assert.equal(mat.gpu?.effects.some(e => e.name === 'treeWind' && e.values.instanced === false) ?? false, wind);
    const items = meshes.map(object => ({object, material: object.material, geometry: object.geometry, id: object.id}));
    const flocks = createFlocks({THREE, ready: () => true, known: () => {}});
    return {items, drawn: flocks.gather(items, camera, scene, true, () => {})};
  }
  const windy = sameTrees(true);
  // The non-instanced TSL shader reads modelWorldMatrix's own translation.
  // An automatic stand-in would give every tree the same gust phase.
  assert.deepEqual(windy.drawn.map(item => item.object.id), windy.items.map(item => item.object.id));
  const still = sameTrees(false);
  assert.equal(still.drawn.length, 1);
  assert.equal(still.drawn[0]!.object.isInstancedMesh, true);
  assert.equal(still.drawn[0]!.object.count, still.items.length);
});
