import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createWorld, step } from '../engine/runtime.js';
import { createPhysics } from '../engine/physics.js';
import { testGame } from '../genie/test-game.ts';

await RAPIER.init();
const make = () => {
  const errors: string[] = [];
  const world: any = createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' }, onError: (e: Error) => errors.push(e.message) });
  world.physics = createPhysics(world, RAPIER, (e: Error) => errors.push(e.message));
  world.me.pos.set(30, 0, 30);
  return { world, errors };
};
const run = (world: any, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) { each?.(); step(world, {}, 1 / 60); }
};

test('bodies fall, rest on the ground, fire triggers and are hit by rays', () => {
  const { world, errors } = make();
  const ball = world.physics.body({ shape: 'ball', radius: 0.5, at: [0, 5, 0] });
  let entered = 0;
  world.physics.trigger({ at: [0, 1, 0], size: [3, 2, 3], onEnter: () => entered++ });
  run(world, 3);
  assert.ok(Math.abs(ball.position.y - 0.5) < 0.1, `rests at ${ball.position.y}`);
  assert.equal(entered, 1);
  assert.equal(world.physics.raycast([0, 10, 0], [0, -1, 0]).body, ball);
  assert.deepEqual(errors, []);
});

test('layers: a body that ignores a layer falls through it', () => {
  const { world } = make();
  world.physics.body({ type: 'fixed', size: [4, 0.4, 4], at: [0, 3, 0], layer: 5 });
  const ghost = world.physics.body({ at: [0, 6, 0], collides: [0] });
  const solid = world.physics.body({ at: [1.5, 6, 0] });
  run(world, 3);
  assert.ok(ghost.position.y < 1);
  assert.ok(solid.position.y > 3);
});

test('a car drives forward, a shot reports its hit, wood floats', () => {
  const { world, errors } = make();
  const car = world.physics.vehicle({ at: [-10, 1, 0] });
  const target = world.physics.body({ size: [2, 2, 1], at: [10, 1, -8], type: 'fixed' });
  const hits: unknown[] = [];
  world.physics.water({ at: [20, 2, 0], size: 10 });
  const crate = world.physics.body({ at: [20, 4, 0] });
  run(world, 0.5);
  world.physics.shoot({ from: [10, 1, 0], dir: [0, 0, -1], onHit: (h: any) => hits.push(h.body) });
  run(world, 3, () => car.drive({ throttle: 1 }));
  assert.ok(car.chassis.position.z < -3, `car at z ${car.chassis.position.z}`);
  assert.deepEqual(hits, [target]);
  assert.ok(crate.position.y > 1.2, `crate floats at ${crate.position.y}`);
  assert.deepEqual(errors, []);
});

test('a ragdoll stays together and removing it cleans up', () => {
  const { world, errors } = make();
  const doll = world.physics.ragdoll({ at: [0, 4, 0] });
  doll.push([3, 0, 0]);
  run(world, 3);
  assert.ok(doll.parts.head.position.distanceTo(doll.parts.torso.position) < 1.2);
  doll.remove();
  assert.equal(world.physics.bodies.length, 0);
  run(world, 0.2);
  assert.deepEqual(errors, []);
});

const GAME = `export default { title: 'physics', physics: true, setup(world) {
  world.kit.sky(); world.kit.terrain({ hills: 0 });
  for (let i = 0; i < 12; i++) world.physics.body({ id: 'box' + i, at: [(i % 4) - 1.5, 1 + Math.floor(i / 4) * 1.1, -7], color: 0xd98c4a });
  world.physics.ragdoll({ at: [3, 3, -6], id: 'doll' });
  world.physics.vehicle({ at: [-4, 1, -6], id: 'car' });
} };`;

test('physics loads inside the sandbox in a real browser', { timeout: 90000 }, async () => {
  const result = await testGame(GAME);
  assert.deepEqual(result.errors, []);
  assert.ok(result.ok);
  const { writeFile } = await import('node:fs/promises');
  if (result.screenshot) await writeFile('data/scratch/physics.png', result.screenshot);
});

test('allowing WebAssembly did not allow eval', { timeout: 90000 }, async () => {
  const result = await testGame(`export default { title: 'eval', setup(world) {
    world.kit.sky(); world.kit.terrain({ hills: 0 });
    for (const attempt of [() => eval('1'), () => new Function('return 1')()]) {
      let ran = false;
      try { attempt(); ran = true; } catch {}
      if (ran) throw new Error('eval ran');
    }
  } };`);
  assert.deepEqual(result.errors.filter((e: string) => e.includes('eval ran')), []);
});
