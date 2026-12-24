import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore JavaScript runtime also works headlessly.
import { createWorld } from '../engine/runtime.js';
// @ts-ignore JavaScript local graphics preferences.
import { graphicsDriver } from '../engine/graphics.js';

const makeWorld = () => createWorld({ THREE, headless: true });
const cloudMeshes = (sky: any): THREE.InstancedMesh[] => {
  const clouds: THREE.InstancedMesh[] = [];
  sky.traverse((part: any) => { if (part.name === 'kit-clouds') clouds.push(part); });
  return clouds;
};

test('kit sky creates the exact bounded cloud count in at most two instanced draws', () => {
  const world = makeWorld();
  for (const [input, expected] of [[-2, 0], [0, 0], [1, 1], [5, 5], [22, 22], [65, 60], [3.9, 3], [NaN, 22], [Infinity, 22], [false, 0]]) {
    const clouds = cloudMeshes(world.kit.sky({ clouds: input }));
    assert.equal(clouds.reduce((sum, c) => sum + c.count, 0), expected);
    assert.ok(clouds.length <= 2);
    for (const cloud of clouds) {
      assert.ok(cloud.count > 0);
      // 7 low-poly puffs: fewer than 4000 vertices per merged variant.
      assert.ok(cloud.geometry.attributes.position.count < 4000);
      assert.ok(cloud.geometry.boundingSphere!.radius > 0);
    }
  }
});

test('environment visual settings consume only one global seed per factory', () => {
  const a = makeWorld(), b = makeWorld();
  a.kit.sky({ clouds: 1 }); b.kit.sky({ clouds: 60 });
  const aa = a.kit.terrain({ size: 40, woods: false }), bb = b.kit.terrain({ size: 40, woods: false });
  assert.deepEqual(aa.geometry.attributes.position.array, bb.geometry.attributes.position.array);
  assert.deepEqual(aa.geometry.attributes.color.array, bb.geometry.attributes.color.array);
  assert.equal(a.rand(), b.rand());
});

test('visible sun agrees with shadow light and camera follow is ready before the render', () => {
  const world = makeWorld();
  const sky = world.kit.sky({ clouds: 0 });
  const sun = world.scene.children.find((part: any) => part.isDirectionalLight);
  assert.equal(sun.userData.graphicsShadow, true);
  const disc = sky.children.find((part: any) => part.geometry?.type === 'CircleGeometry');
  assert.ok(disc.position.clone().normalize().distanceTo(sun.position.clone().normalize()) < 1e-6);
  world.camera.position.set(1000, 12, -400);
  world.camera.lookAt(1000, 2, -410); world.camera.updateMatrixWorld();
  world.kit.updateGraphics(world.camera);
  assert.deepEqual(sky.position.toArray(), [1000, 0, -400]);
  assert.equal(sky.matrixWorld.elements[12], 1000);
  assert.equal(sky.matrixWorld.elements[14], -400);
  const direction = sun.position.clone().sub(sun.target.position).normalize();
  assert.ok(direction.distanceTo(disc.position.clone().normalize()) < 1e-6);
  assert.ok(Math.abs(sun.target.position.x - 1000) < 1);
});

test('replacing a sky disposes each shared geometry/material only once', () => {
  const world = makeWorld();
  const first = world.kit.sky({ clouds: 5 });
  const resources = new Map<any, number>();
  first.traverse((o: any) => {
    for (const resource of [o.geometry, o.material]) {
      if (!resource || resources.has(resource)) continue;
      resources.set(resource, 0);
      resource.addEventListener('dispose', () => resources.set(resource, resources.get(resource)! + 1));
    }
  });
  world.kit.sky({ clouds: 0 });
  assert.ok(resources.size > 0);
  for (const count of resources.values()) assert.equal(count, 1);
});

test('terrain visual detail preserves exact rendered collision surface before and after sculpt', () => {
  const world = makeWorld();
  const land = world.kit.terrain({ size: 50, woods: false });
  const ray = new THREE.Raycaster();
  for (let pass = 0; pass < 2; pass++) {
    land.updateMatrixWorld(true);
    for (const [x, z] of [[0, 0], [8.13, 11.42], [-14.3, 7.2], [20.1, -18.3]]) {
      ray.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(land, false)[0];
      assert.ok(hit);
      assert.ok(Math.abs(hit.point.y - world.groundAt(x, z)) < 1e-5);
    }
    world.kit.sculpt([[8, 10, 5, 3]]);
  }
  assert.equal(land.receiveShadow, true);
  const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <color_fragment>' };
  land.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /fwidth/); // Distant fine detail fades instead of shimmering.
  assert.match(shader.vertexShader, /kitGroundUV = position.xz/);
});

test('nature ambient detail stays finite, cached and shadow capable', () => {
  const world = makeWorld();
  for (const kind of ['tree', 'bush', 'rock']) {
    const object = world.kit[kind]({ add: false });
    const mesh = object.children.find((part: any) => part.isMesh);
    assert.equal(mesh.castShadow, true); assert.equal(mesh.receiveShadow, true);
    const colors = mesh.geometry.attributes.color.array;
    assert.ok([...colors].every(v => Number.isFinite(v) && v >= 0 && v <= 1));
    assert.ok(new Set(colors).size > 8);
  }
});


test('reduced motion freezes cosmetic cloud drift without stopping camera follow', () => {
  const world = makeWorld();
  const sky = world.kit.sky({ clouds: 2 });
  const drift = sky.children.find((part: any) => part.isGroup);
  world.time = 10; world.kit.updateGraphics(world.camera);
  const rotation = drift.rotation.y;
  graphicsDriver(world.graphics).reduced(true);
  world.time = 20; world.camera.position.x = 40; world.camera.updateMatrixWorld();
  world.kit.updateGraphics(world.camera);
  assert.equal(drift.rotation.y, rotation);
  assert.equal(sky.position.x, 40);
});


test('terrain grain follows local graphics quality through a stable uniform', () => {
  const world = makeWorld();
  world.graphics.configure({ quality: 'low' });
  const land = world.kit.terrain({ size: 24, woods: false });
  const shader: any = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <color_fragment>' };
  land.material.onBeforeCompile(shader);
  const grain = shader.uniforms.kitGroundGrain;
  const key = land.material.customProgramCacheKey(), version = land.material.version;
  assert.equal(grain.value, 0);
  assert.match(shader.fragmentShader, /if \(kitGroundGrain > 0.5\)\s*\{[^}]*kitGrain\(/);
  for (const [tier, expected] of [['high', 1], ['balanced', 1], ['low', 0]]) {
    world.graphics.configure({ quality: tier });
    world.kit.updateGraphics(world.camera);
    assert.equal(grain.value, expected);
    assert.equal(shader.uniforms.kitGroundGrain, grain);
    assert.equal(land.material.version, version);
    assert.equal(land.material.customProgramCacheKey(), key);
  }
  world.graphics.configure({ quality: 'low', preserveArt: true });
  world.kit.updateGraphics(world.camera);
  assert.equal(grain.value, 1, 'preserveArt keeps terrain detail on low');
  assert.equal(land.material.version, version);
  world.graphics.configure({ preserveArt: false });
  world.kit.updateGraphics(world.camera);
  assert.equal(grain.value, 0, 'legacy low-tier fallback is restored');
});
