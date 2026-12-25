import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld } from '../engine/runtime.js';
// @ts-ignore plain JavaScript
import { graphicsDriver } from '../engine/graphics.js';

/** One shake, watched for a while: how far the picture strayed each frame, and the random numbers afterwards. */
function shaken(reduced: (frame: number) => boolean) {
  const world = createWorld({ THREE, headless: true, seed: 7 }) as any;
  const run = () => world.step({}, 1 / 60);
  for (let i = 0; i < 5; i++) run();
  const rest = world.camera.position.clone();
  assert.equal(world.shake(1), undefined);
  const strayed: number[] = [];
  for (let i = 0; i < 30; i++) {
    graphicsDriver(world.graphics).reduced(reduced(i));
    run();
    strayed.push(world.camera.position.distanceTo(rest));
  }
  return { strayed, rand: [world.rand(), world.rand(), world.rand()] };
}

/** With every random number at its top, the offset is half the strength on each axis. */
function steady<T>(run: () => T): T {
  const real = Math.random;
  Math.random = () => 1;
  try { return run(); } finally { Math.random = real; }
}

test('a shake moves the picture, unless this device asks for less motion', () => {
  const full = steady(() => shaken(() => false)), calm = steady(() => shaken(() => true));
  assert.ok(Math.abs(full.strayed[0] - Math.sqrt(0.75)) < 1e-9, 'as strong as ever');
  assert.ok(full.strayed.every((d) => d > 0));
  assert.ok(calm.strayed.every((d) => d < 1e-9), `moved ${Math.max(...calm.strayed)}`);
  assert.deepEqual(calm.rand, full.rand);
});

test('the setting counts from the next frame, and the shake dies away just the same', () => {
  const full = steady(() => shaken(() => false));
  const mixed = steady(() => shaken((i) => i >= 5 && i < 10));
  mixed.strayed.forEach((d, i) => assert.ok(Math.abs(d - (i >= 5 && i < 10 ? 0 : full.strayed[i])) < 1e-9, `frame ${i}`));
});
