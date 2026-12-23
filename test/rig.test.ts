import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// @ts-ignore plain JavaScript
import { createWorld } from '../engine/runtime.js';
// @ts-ignore plain JavaScript
import { toonStyle } from '../engine/kit.js';
// @ts-ignore plain JavaScript
import { createRig, readBody, RIDES } from '../engine/rig.js';
// @ts-ignore plain JavaScript
import player from '../engine/bodies/player.js';
// @ts-ignore plain JavaScript
import genie from '../engine/bodies/genie.js';

const DT = 1 / 60;
const make = () => createWorld({ THREE, headless: true }) as any;
const run = (world: any, n: number) => { for (let i = 0; i < n; i++) world.step({}, DT); };
const where = (world: any, bone: string, id?: string) => { const b = world.bone(bone, id); b.updateWorldMatrix(true, false); return b.getWorldPosition(new THREE.Vector3()); };
const body = (data: unknown) => { const style = toonStyle(THREE); return createRig(THREE, style, readBody(THREE, data, style.hull)); };

test('both bodies stand on the ground, upright, and their credits travel with them', () => {
  for (const data of [player, genie]) {
    const rig = body(data);
    rig.still('idle');
    rig.root.updateMatrixWorld(true);
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (let i = 0; i < rig.mesh.geometry.attributes.position.count; i++) box.expandByPoint(rig.mesh.getVertexPosition(i, v));
    assert.ok(Math.abs(box.min.y) < 0.06, `soles at ${box.min.y}`);
    assert.ok(box.max.y > 1.8 && box.max.y < 2.15, `head at ${box.max.y}`);
    assert.match(data.credit.license, /CC-BY/);
    assert.ok(data.credit.author && data.credit.source);
  }
});

test('every movement gives a sound pose, on both bodies', () => {
  for (const data of [player, genie]) {
    const rig = body(data);
    for (const name of rig.clips) for (const t of [0, 0.3, 0.7]) {
      rig.still(name, t);
      for (const b of Object.values(rig.bones) as THREE.Bone[]) assert.ok(Math.abs(b.quaternion.length() - 1) < 1e-3 && Number.isFinite(b.position.y), `${name} ${b.name}`);
    }
  }
});

test('her dance is long, moves, and ends where it begins', () => {
  const rig = body(genie);
  const pose = (t: number) => { rig.still('dance', t); return Object.values(rig.bones as Record<string, THREE.Bone>).map((b) => b.quaternion.clone()); };
  const apart = (a: THREE.Quaternion[], b: THREE.Quaternion[]) => Math.max(...a.map((q, i) => q.angleTo(b[i]!)));
  assert.ok(genie.clips.dance.seconds > 10);
  assert.ok(apart(pose(0), pose(0.4)) > 0.5);
  assert.ok(apart(pose(0), pose(0.999)) < 0.35, 'no jump when it starts over');
});

test('hands reach the wheel and the bars, and nobody sits below the seat', () => {
  const rig = body(player);
  const seat = [0, 0.8, 0];
  for (const [pose, r] of Object.entries(RIDES) as [string, any][]) {
    rig.still(pose, r.wheel ? 0.5 : 0, seat);
    rig.root.updateMatrixWorld(true);
    const at = (b: string) => rig.bones[b].getWorldPosition(new THREE.Vector3());
    if (r.hands) {
      const goal = new THREE.Vector3(r.wheel ?? r.hands[0], seat[1]! + r.hands[1], r.hands[2]);
      assert.ok(at('handR').distanceTo(goal) < 0.12, `${pose}: the hand is ${at('handR').distanceTo(goal).toFixed(2)} off`);
    }
    if (r.crouch === undefined) assert.ok(Math.abs(at('hips').y - 0.9) < 0.06, pose);
    else assert.ok(Math.abs(at('footL').y - seat[1]! - 0.074) < 0.08, `${pose}: soles on it`);
  }
});

test('riding: the body goes on it, the car drives, and getting off gives back the old controls', () => {
  const world = make();
  world.controller.mode = 'third';
  run(world, 2);
  world.ride('car');
  assert.equal(world.riding, 'car');
  assert.equal(world.controller.mode, 'vehicle');
  const from = world.me.pos.z;
  world.input.keyDown('KeyW');
  run(world, 30);
  assert.ok(where(world, 'hips').y - world.me.pos.y < 0.8, 'sitting, not standing');
  assert.ok(world.me.pos.z < from - 1, 'and it drives');
  world.input.keyUp('KeyW');
  world.ride('skateboard');
  run(world, 30);
  assert.ok(where(world, 'hips').y - world.me.pos.y > 0.8, 'standing on the board');
  world.ride(null);
  assert.equal(world.riding, null);
  assert.equal(world.controller.mode, 'third');
  assert.throws(() => world.ride('submarine'), /There are: car/);
  assert.throws(() => world.ride('constructor'), /There are/);
});

test('driving with nothing to drive gives a car; a game that brings its own is left alone', () => {
  const plain = make();
  plain.controller.mode = 'vehicle';
  run(plain, 2);
  assert.equal(plain.riding, 'car');
  const own = make();
  own.avatarFactory = () => new THREE.Group();
  own.controller.mode = 'vehicle';
  run(own, 2);
  assert.equal(own.riding, null);
});

test('others are seen riding and swinging, and nonsense from them is ignored', () => {
  const world = make();
  world.receive({ t: 'welcome', id: world.me.id, host: world.me.id, players: [] });
  world.receive({ t: 'join', player: { id: 'bo', name: 'Bo', avatar: {}, state: null } });
  const send = (s: object) => { world.receive({ t: 'state', id: 'bo', s: { p: [3, 0, 3], y: 0, d: {}, ...s } }); run(world, 3); };
  send({ r: ['horse', 0xffffff] });
  const bo = world.players.get('bo');
  assert.deepEqual(bo.ride, ['horse', 0xffffff]);
  run(world, 30);
  assert.ok(where(world, 'hips', 'bo').y > 1.2, 'up in the saddle');
  for (const r of [['__proto__', 1], ['car', 'red'], 'car', [null], {}, ['constructor', 3]]) {
    send({ r });
    assert.equal(bo.ride, null);
  }
  send({ a: ['swing', 1] });
  assert.deepEqual(bo.action, ['swing', 1]);
  send({ a: ['explode', 2], m: 'toString' });
  assert.deepEqual(bo.action, ['swing', 1]);
  assert.equal(bo.posture, null);
});

test('a parked vehicle: get in, drive off, get out where you are', () => {
  const world = make();
  world.vehicle('kart', { kind: 'kart', at: [1, 0] });
  run(world, 2);
  world.act('kart', 'on');
  run(world, 2);
  const { state } = world.things.get('kart');
  assert.equal(state.rider, world.me.id);
  assert.equal(state.hidden, true);
  world.me.pos.set(9, 0, 4);
  world.act('kart', 'off');
  run(world, 2);
  assert.equal(state.rider, '');
  assert.equal(state.hidden, false);
  assert.ok(Math.abs(state.x - 9) < 0.5 && Math.abs(state.z - 4) < 0.5);
});

test('a limb the game turns itself stays where the game put it', () => {
  const world = make();
  run(world, 2);
  const { limbs } = world.avatar().userData;
  assert.equal(limbs.length, 2);
  for (let i = 0; i < 5; i++) { limbs[1].arm.rotation.x = 1.2; world.step({}, DT); }
  assert.ok(Math.abs(limbs[1].arm.rotation.x - 1.2) < 1e-3);
  run(world, 30);
  assert.ok(Math.abs(limbs[1].arm.rotation.x) < 0.5, 'and swings again once it lets go');
});
