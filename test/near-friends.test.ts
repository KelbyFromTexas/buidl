// Arrows to friends a few steps away: an upright phone sees little to the sides, so they start much nearer
// than the arrows to balls, and none is shown while any part of the friend is on screen.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld, step } from '../engine/runtime.js';

const DT = 1 / 30;
type World = any;
const PHONE = 9 / 19.5, WIDE = 16 / 9;

/** A player at 0,0 looking north through a level camera of their own, and one friend. */
function make(aspect: number, x: number, z: number) {
  const world: World = createWorld({ THREE, headless: true, seed: 7, transport: () => {} });
  world.controller.mode = 'first'; // the eye is 1.6 up, at the player
  world.camera.aspect = aspect;
  world.camera.updateProjectionMatrix();
  world.receive({ t: 'welcome', id: 'me1', hostId: 'me1', players: [{ id: 'a', name: 'Ada', state: { p: [x, 0, z], y: 0 } }], shared: {} });
  world.me.pitch = 0;
  const run = () => step(world, {}, DT);
  const move = (nx: number, nz: number, y = 0) => {
    const p = world.players.get('a');
    p.pos.set(nx, y, nz);
    p.track.reset(nx, y, nz, 0, world.time);
    run();
  };
  run();
  return { world, move, arrows: () => world.markers.filter((m: any) => m.kind === 'friend') };
}

test('a friend beside you has a named arrow, in an upright view and a wide one', () => {
  for (const [aspect, x] of [[PHONE, 3], [WIDE, 8]] as const) {
    for (const side of [1, -1]) {
      const { arrows } = make(aspect, x * side, -1);
      const [mark, ...more] = arrows();
      assert.deepEqual(more, []);
      assert.equal(mark.label, 'Ada');
      assert.ok(Math.abs(mark.x - side) < 0.01, `${mark.x}`);
    }
  }
});

test('how near the arrows start depends on the shape of the view', () => {
  assert.equal(make(PHONE, 1.8, 0).arrows().length, 0);
  assert.equal(make(PHONE, 2.5, 0).arrows().length, 1);
  assert.equal(make(WIDE, 4, 0).arrows().length, 0);
  assert.equal(make(WIDE, 6, 0).arrows().length, 1);
});

test('behind you there is an arrow low on the screen, in front there is none', () => {
  const behind = make(PHONE, 0.4, 3).arrows();
  assert.equal(behind.length, 1);
  assert.ok(behind[0].y < -0.9, `${behind[0].y}`);
  assert.equal(make(PHONE, 0, -3).arrows().length, 0);
});

test('feet below the screen do not matter while the head is in view', () => {
  const { world, arrows } = make(WIDE, 0, -6);
  const { camera, me } = world;
  me.pitch = 0.45; // looking up over their feet
  step(world, {}, DT);
  camera.updateMatrixWorld();
  assert.ok(new THREE.Vector3(0, 0, -6).project(camera).y < -1, 'feet are off screen');
  assert.ok(Math.abs(new THREE.Vector3(0, 1.7, -6).project(camera).y) < 1, 'head is on screen');
  assert.deepEqual(arrows(), []);
});

test('half a body showing at the side is in view', () => {
  const { world, move, arrows } = make(PHONE, 0, -4);
  const edge = 4 * Math.tan((world.camera.fov * Math.PI) / 360) * PHONE;
  move(edge + 0.25, -4);
  assert.deepEqual(arrows(), []);
  move(edge + 0.45, -4);
  assert.equal(arrows().length, 1);
});

test('an arrow does not flicker at the edge, and a new visit starts fresh', () => {
  const { world, move, arrows } = make(PHONE, 0, -4);
  const edge = 4 * Math.tan((world.camera.fov * Math.PI) / 360) * PHONE;
  const just = edge + 0.35 - 0.02; // inside, but not by the margin
  move(just, -4);
  assert.equal(arrows().length, 0, 'hidden until fully outside');
  move(edge + 1, -4);
  assert.equal(arrows().length, 1);
  move(just, -4);
  assert.equal(arrows().length, 1, 'kept at the edge');
  move(edge * 0.5, -4);
  assert.equal(arrows().length, 0);
  move(just, -4);
  assert.equal(arrows().length, 0);
  move(edge + 1, -4);
  world.receive({ t: 'leave', id: 'a' });
  world.receive({ t: 'join', player: { id: 'a', name: 'Ada', state: { p: [just, 0, -4], y: 0 } } });
  step(world, {}, DT);
  assert.equal(arrows().length, 0);
});

test('balls still need to be far, and games that hide arrows or bodies still do', () => {
  const { world, move, arrows } = make(PHONE, 3, -1);
  const ball = world.thing('ball', { make: () => world.kit.ball({ at: [-8, -1] }), carry: true });
  move(3, -1);
  assert.deepEqual(world.markers.map((m: any) => m.kind), ['friend'], 'a ball 8 away has no arrow');
  ball.state.x = -20;
  move(3, -1);
  assert.deepEqual(world.markers.map((m: any) => m.kind), ['friend', 'thing']);
  world.controller.avatars = false;
  move(3, -1);
  assert.equal(arrows().length, 0);
  world.controller.avatars = true;
  world.controller.markers = false;
  move(3, -1);
  assert.deepEqual(world.markers, []);
});
