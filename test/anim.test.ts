import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { testGame } from '../genie/test-game.ts';

const make = () => createWorld({ THREE, headless: true, player: { id: 'a', name: 'A' } }) as any;
const run = (world: any, seconds: number) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) step(world, {}, 1 / 60);
};

test('a clip is found by a plain word, whatever a tool called it', () => {
  const world = make();
  const names = ['Armature|clip0|baselayer', 'Armature|walking_man|baselayer', 'Armature|running|baselayer', 'mixamo.com|SwordSlash', 'Grunt'];
  const m = world.anim.mixer(new THREE.Group(), names.map((n) => world.anim.clip(n, { arm: [[0, [0, 0, 0]], [1, [0, 0, 1]]] })));
  for (const [ask, got] of [['Walk', 1], ['run', 2], ['walking_man', 1], ['slash', 3], ['Sword Slash', 3], [names[2], 2]] as const) {
    m.play(ask, 0);
    assert.equal(m.current, names[got], String(ask));
  }
  for (const none of ['fly', '', undefined, 'unt', '.*']) { m.play(none); assert.equal(m.current, names[2], `${none} changes nothing`); }
});

test('tweens arrive and clips blend on named parts', () => {
  const world = make();
  const root = new THREE.Group(), arm = new THREE.Group(), other = new THREE.Group();
  arm.name = 'arm';
  other.name = 'LeftArm';
  root.add(arm);
  let done = false;
  world.anim.tween(arm.position, { y: 2 }, 0.5, 'out', () => { done = true; });
  const up = world.anim.clip('up', { arm: [[0, [0, 0, 1]], [1, [0, 0, 1]]] });
  world.anim.mixer(root, [up]).play('up', 0);
  run(world, 1);
  assert.equal(arm.position.y, 2);
  assert.ok(done);
  assert.ok(Math.abs(arm.rotation.z - 1) < 0.01);
  assert.equal(world.anim.retarget(up, { arm: other.name }).tracks[0].name, 'LeftArm.quaternion');
});

test('a two-bone limb reaches its target', () => {
  const world = make();
  const root = new THREE.Group(), upper = new THREE.Group(), lower = new THREE.Group(), hand = new THREE.Group();
  lower.position.x = 1;
  hand.position.x = 1;
  root.add(upper); upper.add(lower); lower.add(hand);
  world.add(root);
  world.anim.ik([upper, lower], hand, [0.5, 1.2, 0]);
  const at = hand.getWorldPosition(new THREE.Vector3());
  assert.ok(at.distanceTo(new THREE.Vector3(0.5, 1.2, 0)) < 0.05, `hand at ${at.toArray()}`);
});

test('gamepad moves and presses, keys rebind, actions fire', () => {
  const world = make();
  const buttons = (...down: number[]) => Array.from({ length: 16 }, (_, i) => ({ pressed: down.includes(i) }));
  world.input.bind('dash', 'KeyK');
  world.input.rebind('KeyI', 'KeyW');
  world.input.keyDown('KeyI');
  run(world, 1);
  assert.ok(world.me.pos.z < -3, 'rebound key walks forward');
  world.input.keyUp('KeyI');
  world.input.gamepad({ axes: [1, 0, 0, 0], buttons: buttons(0) });
  assert.ok(world.input.down('Space'));
  run(world, 0.5);
  assert.ok(world.me.pos.x > 1);
  world.input.gamepad(null);
  assert.ok(!world.input.down('Space'));
  world.input.keyDown('KeyK');
  assert.ok(world.input.actionPressed('dash'));
});

test('music settings and sounds with a place', () => {
  const world = make();
  world.audio.music('calm');
  assert.equal(world.music.bpm, 72);
  world.audio.music('__proto__');
  assert.equal(world.music, null);
  world.audio.volume('music', 9);
  assert.equal(world.volume.music, 1);
  run(world, 0.1);
  world.sound('boom', { at: [30, 0, 0] });
  world.sound('coin');
  const [far, near] = world.sounds;
  assert.ok(far.pan > 0.5 && far.gain < 0.7, JSON.stringify(far));
  assert.equal(near, 'coin');
});

test('music and 3D sound run in a real browser', { timeout: 90000 }, async () => {
  const result = await testGame(`export default { title: 'audio', setup(world) {
    world.kit.sky(); world.kit.terrain({ hills: 0 });
    world.audio.music('battle');
    world.every(0.2, () => world.sound('hit', { at: [5, 0, -5] }));
  } };`);
  assert.deepEqual(result.errors, []);
});

test('asking for the same tune again does not start it over', () => {
  const world = make();
  const same = (tune: unknown, again: unknown = tune) => {
    world.audio.music(tune);
    const playing = world.music;
    world.audio.music(again);
    return world.music === playing;
  };
  assert.ok(same('happy'));
  assert.ok(same('0'.repeat(32) + '.mp3'), 'a file from the library');
  assert.ok(same('track-that-is-not-there', null));
  const lead = [60, null, 64], bass = [40];
  assert.ok(same({ bpm: 100, lead, bass }, { bpm: 100, lead: [60, null, 64], bass: [40] }), 'equal by value');
  for (const other of [{ bpm: 101, lead, bass }, { bpm: 100, lead: [60, null, 65], bass }, { bpm: 100, lead, bass: [] }, 'calm']) {
    assert.ok(!same({ bpm: 100, lead, bass }, other), JSON.stringify(other));
  }
  world.audio.music({ bpm: 100, lead, bass });
  const before = world.music;
  lead[0] = 72; // changed in place, then asked for again
  world.audio.music({ bpm: 100, lead, bass });
  assert.notEqual(world.music, before);
  world.audio.music('happy');
  const happy = world.music;
  world.audio.music(null);
  world.audio.music('happy');
  assert.notEqual(world.music, happy, 'stopped and asked for again, it starts anew');
});
