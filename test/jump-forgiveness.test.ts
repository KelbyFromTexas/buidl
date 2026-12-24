// A jump pressed a moment after walking off an edge, or a moment before landing, still happens, once.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';

type World = any;
const RATES = [1 / 30, 1 / 120];

/** A player running east off a platform 6 high that ends at x = 0. */
function edge(dt: number, game: any = {}) {
  const world: World = createWorld({ THREE, headless: true });
  world.ground((x: number) => (x < 0 ? 6 : 0));
  world.me.pos.set(-2, 6, 0);
  world.me.yaw = -Math.PI / 2;
  let jumps = 0;
  const run = () => {
    const before = world.sounds.length;
    step(world, game, dt);
    jumps += world.sounds.slice(before).filter((s: unknown) => s === 'jump').length;
    world.sounds.length = 0;
  };
  run();
  world.input.keyDown('KeyW');
  for (let i = 0; world.me.onGround; i++) { assert.ok(i < 500); run(); }
  return { world, run, jumps: () => jumps };
}
const wait = (run: () => void, seconds: number, dt: number) => { for (let i = 0; i < Math.round(seconds / dt); i++) run(); };
const tap = (world: World) => { world.input.keyDown('Space'); world.input.keyUp('Space'); };
const settle = (run: () => void, dt: number) => wait(run, 2, dt);

/** How long the fall from the edge takes, in steps of dt. */
function fall(dt: number) {
  const { world, run } = edge(dt);
  let n = 0;
  for (; !world.me.onGround; n++) run();
  return n;
}

test('a press just after walking off an edge still jumps, a late one does not', () => {
  for (const dt of RATES) {
    for (const [late, expected] of [[0.08, 1], [0.15, 0]] as const) {
      const { world, run, jumps } = edge(dt);
      wait(run, late, dt);
      tap(world);
      run();
      assert.equal(jumps(), expected, `${late} late at ${dt}`);
      assert.equal(world.me.vel.y > 0, expected === 1);
      tap(world); // and never twice
      run();
      settle(run, dt);
      assert.equal(jumps(), expected);
    }
  }
});

test('a press just before landing jumps on landing, once, and an early one does not', () => {
  for (const dt of RATES) {
    const steps = fall(dt);
    for (const [early, expected] of [[0.1, 1], [0.15, 0]] as const) {
      const { world, run, jumps } = edge(dt);
      // the press lands `early` before the feet do
      for (let i = 0; i < steps - Math.round(early / dt); i++) run();
      assert.equal(world.me.onGround, false);
      tap(world);
      settle(run, dt);
      assert.equal(jumps(), expected, `${early} early at ${dt}`);
      assert.ok(world.me.onGround);
    }
  }
});

test('a game keeps its own double jump, with no extra jump after it', () => {
  for (const dt of RATES) {
    const steps = fall(dt);
    let armed = false;
    // the game jumps again in mid air, and a ledge is right there under the player's feet
    const game = { update(w: World) { if (armed && !w.me.onGround && w.input.pressed('Space')) { armed = false; w.me.vel.y = 0.1; w.ground(w.me.pos.y); } } };
    const { world, run, jumps } = edge(dt, game);
    for (let i = 0; i < steps - Math.round(0.1 / dt); i++) run();
    armed = true;
    tap(world);
    run();
    assert.equal(world.me.vel.y, 0.1);
    run();
    assert.ok(world.me.onGround, 'landed well inside the time a press is remembered');
    settle(run, dt);
    assert.equal(jumps(), 0);
  }
});

test('a teleport, a pause, a ride, another mode or no jumping forgets the press', () => {
  const dt = 1 / 30;
  const changes: [string, (w: World) => void][] = [
    ['teleport', (w) => w.me.pos.set(20, 0.3, 0)],
    ['pause', (w) => w.input.releaseAll()],
    ['ride', (w) => { w.me.ride = ['skateboard', 0]; }],
    ['mode', (w) => { w.controller.mode = 'first'; }],
    ['no jumping', (w) => { w.controller.jump = 0; }],
  ];
  const steps = fall(dt);
  for (const [name, change] of changes) {
    const { world, run, jumps } = edge(dt);
    for (let i = 0; i < steps - 2; i++) run();
    tap(world);
    run();
    change(world);
    run();
    if (name === 'no jumping') world.controller.jump = 8.5;
    settle(run, dt);
    assert.equal(jumps(), 0, name);
  }
});

test('being thrown or moved off a floor by the game is not walking off', () => {
  for (const [name, change] of [
    ['thrown up', (w: World) => { w.me.vel.y = 7; w.me.onGround = false; }],
    ['thrown sideways', (w: World) => { w.me.vel.x += 40; }],
    ['teleported', (w: World) => w.me.pos.set(5, 8, 0)],
  ] as const) {
    const world: World = createWorld({ THREE, headless: true });
    world.ground((x: number) => (x < 0 ? 6 : 0));
    world.me.pos.set(-0.2, 6, 0);
    step(world, {}, 1 / 30);
    change(world);
    for (let i = 0; i < 3 && (world.me.onGround || i === 0); i++) step(world, {}, 1 / 30);
    assert.equal(world.me.onGround, false, name);
    world.sounds.length = 0;
    tap(world);
    step(world, {}, 1 / 30);
    assert.deepEqual(world.sounds, [], name);
  }
});

test('held Space behaves as before: jump on the ground, again on each landing, never in the air', () => {
  for (const dt of RATES) {
    const world: World = createWorld({ THREE, headless: true });
    world.input.keyDown('Space');
    let jumps = 0;
    for (let i = 0; i < Math.round(2 / dt); i++) {
      const stood = world.me.onGround;
      step(world, {}, dt);
      if (world.sounds.includes('jump')) { jumps++; assert.ok(stood); }
      world.sounds.length = 0;
    }
    assert.ok(jumps >= 2 && jumps <= 3, `${jumps}`);

    const { world: w, run, jumps: count } = edge(dt);
    w.input.keyDown('Space');
    run(); // the fresh press: late, so it jumps
    wait(run, 0.3, dt);
    assert.equal(count(), 1);
  }
});
