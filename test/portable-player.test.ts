import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  InputState, normalizeControls, stickControls, stepBody,
  cameraState, rigState, animationState, advanceAnimation, playerAnimation,
  layoutUi, accessibleUi, hitTest, beaconUi, EffectBus,
} from '../portable/player/index.mjs';
import { bindKeyboard, bindTouch } from '../portable/player/browser/input.mjs';

const bounds = { minX: -5000, maxX: 5000, minZ: -5000, maxZ: 5000 };
const oneWall = { minX: 0, maxX: 100, minZ: -250, maxZ: 250 };
const settings = { speed: 1000, halfWidth: 50, halfDepth: 50, bounds, obstacles: [oneWall] };

test('symbolic keyboard and touch actions agree and latch brief interact taps', () => {
  const keys = new InputState(), touch = new InputState();
  keys.setKey('KeyD', true);
  keys.setKey('ArrowUp', true);
  touch.setTouch(7, { moveX: 1, moveZ: -1 });
  assert.deepEqual(keys.sample(), touch.sample());
  keys.setKey('Space', true);
  keys.setKey('Space', false);
  touch.setTouch(8, { interact: true });
  touch.clearTouch(8);
  assert.deepEqual(keys.sample(), touch.sample());
  assert.equal(keys.sample().interact, false);
  keys.setKey('ArrowLeft', true);
  assert.equal(keys.sample().moveX, 0);
  keys.clear();
  assert.deepEqual(keys.sample(), { moveX: 0, moveZ: 0, interact: false });
  assert.deepEqual(normalizeControls({ moveX: Infinity, moveZ: -2, interact: 1 }), { moveX: 0, moveZ: -1, interact: false });
  assert.deepEqual(stickControls(0.01, 0.03, true), { moveX: 0, moveZ: 0, interact: true });
  assert.equal(stickControls(1, 0).moveX, 1);
});

test('browser input mapping forwards actions, cancelled pointers and blur reset', () => {
  const input = new InputState();
  const keyboard = new EventTarget();
  const send = (target: EventTarget, type: string, fields: object = {}) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
  const offKey = bindKeyboard(keyboard, input);
  send(keyboard, 'keydown', { code: 'KeyW' });
  assert.equal(input.sample().moveZ, -1);
  send(keyboard, 'blur');
  assert.equal(input.sample().moveZ, 0);
  offKey();
  send(keyboard, 'keydown', { code: 'KeyW' });
  assert.equal(input.sample().moveZ, 0);
  const stick = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) });
  const button = new EventTarget();
  const offTouch = bindTouch(stick, button, input);
  send(stick, 'pointerdown', { pointerId: 1, clientX: 100, clientY: 50 });
  send(button, 'pointerdown', { pointerId: 2 });
  assert.deepEqual(input.sample(), { moveX: 1, moveZ: 0, interact: true });
  send(stick, 'pointercancel', { pointerId: 1 });
  send(button, 'lostpointercapture', { pointerId: 2 });
  assert.deepEqual(input.sample(), { moveX: 0, moveZ: 0, interact: false });
  offTouch();
});

test('integer AABB movement sweeps the entire path, slides and respects bounds', () => {
  const right = stepBody({ x: -200, z: 0 }, { moveX: 1 }, settings);
  assert.deepEqual(right, { x: -50, z: 0, dx: 150, dz: 0, blockedX: true, blockedZ: false });
  const left = stepBody({ x: 220, z: 0 }, { moveX: -1 }, settings);
  assert.equal(left.x, 150);
  const slide = stepBody({ x: -200, z: 0 }, { moveX: 1, moveZ: 1 }, settings);
  assert.equal(slide.x, -50);
  assert.ok(slide.z > oneWall.maxZ + settings.halfDepth);
  assert.equal(slide.blockedZ, false);
  const edge = stepBody({ x: 4950, z: 0 }, { moveX: 1 }, settings);
  assert.equal(edge.x, 4950);
  assert.equal(edge.blockedX, true);
  const diagonal = stepBody({ x: -400, z: -400 }, { moveX: 1, moveZ: 1 }, { ...settings, speed: 80 });
  assert.ok(diagonal.dx ** 2 + diagonal.dz ** 2 <= 80 ** 2, 'moving diagonally must not bypass speed');
  assert.throws(() => stepBody({ x: 10, z: 10 }, {}, settings), /starts inside/);
  assert.throws(() => stepBody({ x: 0.1, z: 0 }, {}, settings), /body x/);
});

test('movement replay and collision order are deterministic', () => {
  const obstacles = [oneWall, { minX: -1500, maxX: -1000, minZ: 500, maxZ: 1000 }];
  const run = (walls: typeof obstacles) => {
    let state = { x: -2000, z: -1000 };
    const trail = [];
    for (let i = 0; i < 400; i++) {
      const move = { moveX: i % 7 < 4 ? 1 : -1, moveZ: i % 11 < 6 ? 1 : -1 };
      state = stepBody(state, move, { ...settings, speed: 80, obstacles: walls });
      assert.ok(Number.isSafeInteger(state.x) && Number.isSafeInteger(state.z));
      assert.ok(Math.abs(state.x) <= 4950 && Math.abs(state.z) <= 4950);
      for (const w of walls) assert.ok(state.x + 50 <= w.minX || state.x - 50 >= w.maxX || state.z + 50 <= w.minZ || state.z - 50 >= w.maxZ);
      trail.push(state);
    }
    return trail;
  };
  assert.deepEqual(run(obstacles), run([...obstacles].reverse()));
});

test('camera, rig and clip state are JSON-safe, validated and tick driven', () => {
  const cam = cameraState({ mode: 'fixed', position: [2, 3, 4], target: [0, 0, 0], fov: 45, near: 1, far: 50 });
  assert.deepEqual(JSON.parse(JSON.stringify(cam)), cam);
  assert.throws(() => cameraState({ near: 2, far: 1 }), /lens/);
  const rig = rigState({ joints: [{ id: 'root' }, { id: 'head', parent: 'root', position: [0, 2, 0] }] });
  assert.equal(rig.joints[1].parent, 'root');
  assert.throws(() => rigState({ joints: [{ id: 'head', parent: 'root' }] }), /precede/);
  const slow = animationState({ clip: 'walk', length: 4, speed: 500 });
  assert.deepEqual(advanceAnimation(slow, 9), advanceAnimation(advanceAnimation(slow, 8), 1));
  assert.equal(advanceAnimation(slow, 9).fraction, 500);
  const one = advanceAnimation(animationState({ clip: 'interact', length: 3, loop: false }), 10);
  assert.equal(one.tick, 3);
  assert.equal(one.fraction, 0);
  assert.equal(playerAnimation(undefined, { dx: 2, dz: 0 }).clip, 'walk');
  assert.equal(playerAnimation(undefined, { dx: 2, dz: 0 }, true).clip, 'interact');
});

test('portable UI lays out, clips, exposes semantics and accepts only enabled visible actions', () => {
  const tree = { id: 'root', direction: 'row', padding: 10, gap: 4, children: [
    { id: 'left', width: 50, children: [{ id: 'overflow', role: 'button', text: 'Too tall', action: 'a', height: 200 }] },
    { id: 'right', grow: 1, children: [{ id: 'disabled', text: 'Unavailable', action: 'b', disabled: true, height: 40 }, { id: 'ok', text: 'Do it', action: 'c', height: 40 }] },
  ] };
  const layout = layoutUi(tree, { width: 200, height: 100 });
  const right = layout.boxes.find((b) => b.id === 'right')!;
  assert.deepEqual([right.x, right.y, right.width, right.height], [64, 10, 126, 80]);
  assert.equal(hitTest(layout, 11, 11)?.action, 'a');
  assert.equal(hitTest(layout, 11, 100), null);
  assert.equal(hitTest(layout, 80, 15), null);
  assert.equal(hitTest(layout, 80, 55)?.action, 'c');
  assert.equal(accessibleUi(layout).find((b) => b.id === 'ok')?.label, 'Do it');
  assert.throws(() => layoutUi({ id: 'dup', children: [{ id: 'dup' }] }, { width: 100, height: 100 }), /unique/);
  const hud = layoutUi(beaconUi({ players: ['A', 'B'], charge: 5, max: 10 }), { width: 320, height: 480 });
  const interact = hud.boxes.find((b) => b.action === 'interact')!;
  assert.ok(interact.y > 300);
  assert.equal(hitTest(hud, interact.x + 1, interact.y + 1)?.action, 'interact');
  assert.equal(accessibleUi(hud).find((b) => b.role === 'progressbar')?.label, 'Charge 5 of 10');
  assert.equal(accessibleUi(hud).find((b) => b.role === 'progressbar')?.valueNow, 5);
  const openHud = layoutUi(beaconUi({ players: 2, charge: 10, max: 10, open: true }), { width: 320, height: 480 });
  assert.equal(hitTest(openHud, interact.x + 1, interact.y + 1), null);
});

test('audio/VFX events have bounded quality, reduced motion and expiry lifecycle', () => {
  const bus = new EffectBus({ quality: 'low' });
  const first = bus.start({ channel: 'vfx', asset: 'spark', duration: 20, priority: 0, motion: true });
  for (let i = 0; i < 3; i++) bus.start({ channel: 'vfx', asset: 'glow', duration: 20, priority: 1 });
  const important = bus.start({ channel: 'vfx', asset: 'gate-open', duration: 5, priority: 5, motion: true });
  assert.equal(bus.snapshot().active.length, 4);
  const drained = bus.drain();
  assert.ok(drained.some((m) => m.type === 'stop' && m.id === first && m.reason === 'capacity'));
  assert.ok(drained.some((m) => m.type === 'start' && m.effect.id === important));
  const audio = bus.start({ channel: 'audio', asset: 'beacon-hum', duration: 100, loop: true });
  bus.configure({ reducedMotion: true, audio: false });
  assert.equal(bus.start({ channel: 'vfx', asset: 'shake', motion: true }), null);
  assert.equal(bus.start({ channel: 'audio', asset: 'bell' }), null);
  assert.ok(bus.drain().some((m) => m.type === 'stop' && m.id === audio && m.reason === 'quality'));
  bus.advance(20);
  assert.equal(bus.snapshot().active.length, 0);
  assert.equal(bus.drain().filter((m) => m.type === 'stop' && m.reason === 'expired').length, 3);
  assert.throws(() => bus.advance(19), /tick/);
  const stalled = new EffectBus();
  for (let i = 0; i < 5000; i++) stalled.start({ channel: 'vfx', asset: 'spark' });
  stalled.clear();
  assert.ok(stalled.drain().length <= 1024, 'a slow host cannot grow the pending event queue without bound');
});
