import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { testGame } from '../genie/test-game.ts';

const make = (mode: string) => {
  const errors: string[] = [];
  const world: any = createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' }, onError: (e: Error) => errors.push(e.message) });
  world.controller.mode = mode;
  return { world, errors };
};
const run = (world: any, seconds: number, ...keys: string[]) => {
  for (const k of keys) world.input.keyDown(k);
  for (let i = 0; i < Math.round(seconds * 60); i++) step(world, {}, 1 / 60);
  for (const k of keys) world.input.keyUp(k);
};

test('side and fighting stay on the lane', () => {
  for (const mode of ['side', 'fighting']) {
    const { world } = make(mode);
    run(world, 1, 'KeyD', 'KeyW');
    assert.ok(world.me.pos.x > 2, mode);
    assert.ok(Math.abs(world.me.pos.z) < 0.01, mode);
  }
});

test('flying climbs and hovers; swimming stays under the surface', () => {
  const { world } = make('fly');
  run(world, 1, 'Space');
  assert.ok(world.me.pos.y > 4);
  run(world, 0.8);
  const y = world.me.pos.y;
  run(world, 1);
  assert.ok(Math.abs(world.me.pos.y - y) < 0.2);
  const swim = make('swim').world;
  swim.ground(-10);
  swim.controller.waterLevel = 0;
  swim.me.pos.y = -5;
  run(swim, 3, 'Space');
  assert.ok(swim.me.pos.y <= 0.01 && swim.me.pos.y > -1, `at ${swim.me.pos.y}`);
});

test('climbing goes up a climbable wall and grid moves whole tiles', () => {
  const { world } = make('climb');
  const wall = new THREE.Mesh(new THREE.BoxGeometry(6, 5, 1));
  wall.position.set(0, 2.5, -2);
  wall.userData.climbable = true;
  world.addSolid(wall);
  run(world, 1.6, 'KeyW');
  assert.ok(world.me.pos.y > 2, `climbed to ${world.me.pos.y}`);
  const grid = make('grid').world;
  run(grid, 0.05, 'KeyD');
  run(grid, 0.5);
  assert.equal(grid.me.pos.x, 2);
});

test('vehicle accelerates and steers, rts pans without moving the avatar, cinematics finish', () => {
  const car = make('vehicle').world;
  run(car, 2, 'KeyW');
  assert.ok(car.me.pos.z < -10);
  run(car, 1, 'KeyW', 'KeyD');
  assert.ok(car.me.yaw < -0.5);
  const { world, errors } = make('rts');
  run(world, 1, 'KeyD');
  assert.equal(world.me.pos.x, 0);
  assert.ok(world.camera.position.x > 10);
  assert.ok(world.cursor());
  let done = false;
  world.cinematic([{ at: [5, 5, 5], look: [0, 0, 0], seconds: 0.5 }], () => { done = true; });
  run(world, 0.6);
  assert.ok(done);
  assert.deepEqual(errors, []);
});

test('every camera mode runs in a real browser', { timeout: 120000 }, async () => {
  const result = await testGame(`export default { title: 'modes', setup(world) {
    world.kit.sky(); world.kit.terrain({ hills: 0 });
    const modes = ['side', 'fighting', 'fly', 'swim', 'climb', 'grid', 'rts', 'vehicle', 'follow', 'orbit', 'spectator', 'iso'];
    let i = 0;
    world.every(0.2, () => { world.controller.mode = modes[i++ % modes.length]; });
    world.controller.mode = 'iso';
  } };`);
  assert.deepEqual(result.errors, []);
});
