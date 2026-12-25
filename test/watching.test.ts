import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { createModeKeeper, offered } from '../engine/watching.js';

const DT = 1 / 30;
const MODES = ['third', 'first', 'top', 'none', 'side', 'fly', 'rts', 'vehicle', 'spectator', 'orbit'];
const welcome = (w: any, watching: boolean) => w.receive({ t: 'welcome', id: watching ? 'w1' : 'p1', hostId: 'h', watching, players: [], shared: {} });

test('a player is offered exactly what the controller settings asked for before', () => {
  for (const mode of MODES) for (const jump of [8.5, 0, undefined]) for (const action of [undefined, true, false]) for (const emotes of [undefined, true, false]) for (const actsOnPrompt of [false, true]) {
    assert.deepEqual(offered({ watching: false, touch: true, mode, jump, action, emotes, actsOnPrompt }), {
      jump: mode !== 'none' && jump! > 0, jumpLabel: 'JUMP', act: action !== false || actsOnPrompt,
      emote: emotes !== false, prompt: true, gameButtons: true, line: null,
    });
  }
});

test('a watcher is offered no emote, act, prompt or game button, whatever the game asks', () => {
  for (const mode of MODES) for (const action of [undefined, true]) for (const actsOnPrompt of [false, true]) {
    const o = offered({ watching: true, touch: true, mode, jump: 8.5, action, emotes: true, actsOnPrompt });
    assert.deepEqual([o.act, o.emote, o.prompt, o.gameButtons], [false, false, false, false], mode);
    assert.equal(o.jump, mode === 'spectator', mode);
  }
  // the camera still rises when the game has switched jumping off
  const o = offered({ watching: true, touch: true, mode: 'spectator', jump: 0 });
  assert.deepEqual([o.jump, o.jumpLabel], [true, 'UP']);
  assert.equal(o.line, 'You are watching. To play, press Join in. Drag on the right to look around.');
  assert.equal(offered({ watching: true, touch: false, mode: 'spectator' }).line, 'You are watching. To play, press Join in.');
  assert.equal(offered({ watching: true, touch: true, mode: 'none' }).line, 'You are watching. To play, press Join in.', 'nothing to look around with');
});

test('what a watcher keeps really moves their camera, and playing again gets the game back', () => {
  const w: any = createWorld({ THREE, headless: true, transport: () => {} });
  w.ground(() => 0);
  w.controller.mode = 'first';
  const keepMode = createModeKeeper(w);
  const run = (n: number) => { for (let i = 0; i < n; i++) { keepMode(); step(w, {}, DT); } };
  welcome(w, true); // it may arrive before the first step
  run(5);
  assert.equal(w.controller.mode, 'spectator');
  let y = w.camera.position.y;
  w.input.keyDown('Space', 'up'); // the UP button
  run(20);
  assert.ok(w.camera.position.y > y + 1, 'UP lifts the camera');
  w.input.keyUp('Space', 'up');
  const x = w.camera.position.clone();
  w.input.stick.z = -1;
  run(20);
  assert.ok(w.camera.position.distanceTo(x) > 1, 'the stick moves it');
  w.input.stick.z = 0;
  const yaw = w.camera.rotation.y;
  w.input.mouse.dx = 100; // a drag
  run(1);
  assert.ok(Math.abs(w.camera.rotation.y - yaw) > 0.1, 'dragging looks around');

  welcome(w, false);
  run(2);
  assert.equal(w.controller.mode, 'first', 'the game’s own camera is back');
  assert.equal(w.input.down('Space'), false);
  // a game that chooses 'spectator' for its own players keeps it
  w.controller.mode = 'spectator';
  run(2);
  assert.equal(w.controller.mode, 'spectator');
});
