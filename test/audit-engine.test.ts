import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createWorld, step } from '../engine/runtime.js';
import { createPhysics } from '../engine/physics.js';

const make = () => createWorld({ THREE, headless: true }) as any;
const run = (world: any, n = 15) => {
  for (let i = 0; i < n; i++) step(world, {}, 1 / 60);
};
const pad = (...buttons: number[]) => ({ axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i) })) });

test('releasing one remapped key or device does not release the others', () => {
  const { input } = make();
  input.rebind('KeyI', 'KeyW');
  input.keyDown('KeyI');
  input.keyDown('KeyW');
  input.keyUp('KeyI');
  assert.equal(input.down('KeyW'), true);
  input.keyUp('KeyW');
  assert.equal(input.down('KeyW'), false);

  input.keyDown('Space');
  input.endFrame();
  input.gamepad(pad(0));
  assert.equal(input.pressed('Space'), false, 'no duplicate press from a second device');
  input.gamepad(null);
  assert.equal(input.down('Space'), true, 'gamepad disconnection preserves the keyboard press');
  const button = Symbol('hud');
  input.keyDown('Space', button);
  input.keyUp('Space');
  assert.equal(input.down('Space'), true, 'touch still holds jump');
  input.keyUp('Space', button);
  assert.equal(input.down('Space'), false);

  input.keyDown('KeyI');
  input.keyDown('KeyW');
  input.rebind('KeyI');
  assert.equal(input.down('KeyW'), true, 'changing another binding preserves the real key');
});

test('mouse, touch and gamepad inputs release separately and blur clears stale taps', () => {
  const { input } = make();
  input.mouseDown();
  input.gamepad(pad(7));
  input.mouseUp();
  assert.equal(input.mouse.down, true);
  input.gamepad(null);
  assert.equal(input.mouse.down, false);
  const first = Symbol('tap'), second = Symbol('tap');
  input.mouseDown(first);
  input.mouseDown(second);
  input.mouseUp(first);
  assert.equal(input.mouse.down, true);
  input.mouse.dx = 10;
  input.mouse.dy = -4;
  input.releaseAll();
  assert.deepEqual([input.mouse.down, input.mouse.clicked, input.mouse.dx, input.mouse.dy], [false, false, 0, 0]);
});

test('stopped clip mixer can replay the same animation', () => {
  const world = make();
  const root = new THREE.Group(), part = new THREE.Group();
  part.name = 'arm';
  root.add(part);
  const clip = world.anim.clip('rise', { 'arm.position': [[0, [0, 0, 0]], [1, [0, 4, 0]]] });
  const mixer = world.anim.mixer(root, [clip]);
  mixer.play('rise', 0);
  run(world);
  assert.ok(part.position.y > 0.8);
  mixer.stop();
  assert.equal(mixer.current, null);
  mixer.play('rise', 0);
  run(world);
  assert.ok(part.position.y > 0.8);
});

test('detached IK root and headless asset placeholders are safe', () => {
  const world = make();
  const joint = new THREE.Group(), end = new THREE.Group();
  end.position.x = 1;
  joint.add(end);
  world.anim.ik([joint], end, [0, 1, 0]);
  assert.ok(end.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(0, 1, 0)) < 0.01);
  const id = `${'a'.repeat(32)}.png`;
  const map = world.texture(id);
  for (let i = 0; i < 5; i++) world.remove(world.picture(id));
  assert.equal(map.userData.waiting, undefined);
});

test('repeat post effects keep the same settings, disposed sprites release their own textures', () => {
  const world = make();
  world.fx.post({ bloom: 0.3 });
  const initial = world.postEffects;
  for (let i = 0; i < 100; i++) world.fx.post({ bloom: 0.3 });
  assert.equal(world.postEffects, initial);
  world.fx.post({ bloom: 0.6 });
  assert.notEqual(world.postEffects, initial);
  const sprite = world.fx.sprite(['x'], { x: '#fff' });
  let disposed = 0;
  sprite.material.map.addEventListener('dispose', () => disposed++);
  sprite.material.addEventListener('dispose', () => disposed++);
  sprite.stop();
  sprite.stop();
  assert.equal(disposed, 2);
  assert.equal(sprite.parent, null);
});

test('idle particle burst no longer uploads the instance matrix every frame', () => {
  const world = make();
  world.burst(new THREE.Vector3(0, 1, 0), { count: 2, life: 0.1 });
  const mesh = world.scene.children.find((o: any) => o.isInstancedMesh);
  run(world, 60);
  const version = mesh.instanceMatrix.version;
  run(world, 60);
  assert.equal(mesh.instanceMatrix.version, version);
  world.burst(new THREE.Vector3(0, 1, 0), { count: 1 });
  run(world, 1);
  assert.ok(mesh.instanceMatrix.version > version);
});

test('pathfinder traverses existing floor, not void, and rejects invalid grid parameters', () => {
  const world = make();
  world.ground((x: number) => x === 2 ? -Infinity : 0);
  const from = { x: 0, z: 0 }, goal = { x: 4, z: 0 };
  assert.equal(world.ai.path(from, goal, { limit: 250 }), null);
  assert.equal(world.ai.path(from, goal, { cell: 0 }), null);
  assert.equal(world.ai.path(from, { x: NaN, z: 0 }), null);
  world.ground(0);
  assert.deepEqual(world.ai.path(from, goal).map((p: any) => p.toArray()), [[1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]]);
});

test('physics mirrors resized and collapsed visual solids', async () => {
  await RAPIER.init();
  const world = make();
  world.me.pos.set(30, 0, 30);
  world.physics = createPhysics(world, RAPIER);
  const solid = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
  solid.position.set(0, 2, 0);
  world.addSolid(solid);
  const hit = () => world.physics.raycast([-5, 2, 0], [1, 0, 0], 10);
  run(world, 2);
  assert.ok(Math.abs(hit().distance - 4) < 0.01);
  solid.scale.x = 3;
  run(world, 2);
  assert.ok(Math.abs(hit().distance - 2) < 0.01, 'collider follows the resized visual');
  solid.scale.x = 0;
  run(world, 2);
  assert.equal(hit(), null, 'collapsed solid has no stale collider');
});
