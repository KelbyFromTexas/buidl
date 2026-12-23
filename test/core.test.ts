import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';

const make = (errors: unknown[] = []) => createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' }, onError: (e: unknown) => errors.push(e) });
const run = (world: any, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 20); i++) step(world, {}, 0.05);
};

test('timers fire in game time and can be cancelled', () => {
  const world = make();
  let once = 0, often = 0;
  world.after(0.5, () => once++);
  const stop = world.every(1, () => often++);
  run(world, 3.2);
  assert.equal(once, 1);
  assert.equal(often, 3);
  stop();
  run(world, 2);
  assert.equal(often, 3);
});

test('state machines move on and run their hooks', () => {
  const world = make();
  const seen: string[] = [];
  const m = world.machine({
    idle: { update: (m: any) => (m.time > 0.2 ? 'run' : undefined), exit: () => seen.push('left idle') },
    run: { enter: () => seen.push('running') },
  });
  run(world, 1);
  assert.equal(m.state, 'run');
  assert.deepEqual(seen, ['left idle', 'running']);
  assert.throws(() => m.go('constructor'));
});

test('entities, systems and prefabs', () => {
  const world = make();
  world.prefab('dart', (p: any) => ({ object: new THREE.Object3D(), vel: p.speed }));
  world.system('move', ['object', 'vel'], (e: any, dt: number) => { e.object.position.x += e.vel * dt; });
  const dart = world.spawn('dart', { speed: 2 });
  run(world, 1);
  assert.ok(Math.abs(dart.object.position.x - 2) < 0.01);
  world.destroy(dart);
  assert.equal(dart.object.parent, null);
  assert.equal(world.query('vel').length, 0);
});

test('leaving a scene removes what it made', () => {
  const world = make();
  let ticks = 0;
  const thing = new THREE.Object3D();
  world.scenes.define('a', { enter: (_w: unknown, s: any) => { s.add(thing); s.every(0.1, () => ticks++); } });
  world.scenes.define('b', {});
  world.scenes.go('a');
  run(world, 0.5);
  world.scenes.go('b');
  const after = ticks;
  run(world, 1);
  assert.ok(after > 0);
  assert.equal(ticks, after);
  assert.equal(thing.parent, null);
  assert.equal(world.scenes.current, 'b');
});

test('a broken system is switched off and the game carries on', () => {
  const errors: unknown[] = [];
  const world = make(errors);
  let ticks = 0;
  world.entity({ x: 1 });
  world.system('bad', ['x'], () => { throw new Error('boom'); });
  world.every(0.1, () => ticks++);
  run(world, 1);
  assert.equal(errors.length, 3);
  assert.ok(ticks >= 8);
});
