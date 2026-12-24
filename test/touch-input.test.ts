import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLICK_TIME, STICK_DELAY, createTouchInput } from '../engine/touch-input.js';

function rig() {
  let time = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const state = { stick: [0, 0], down: new Set<symbol>(), clicks: 0, point: null as number[] | null, look: [0, 0], ends: 0 };
  const touches = createTouchInput({
    press: (s: symbol) => { state.down.add(s); state.clicks++; },
    release: (s: symbol) => { state.down.delete(s); },
    stick: (x: number, z: number) => { state.stick = [x, z]; },
    stickEnd: () => { state.stick = [0, 0]; state.ends++; },
    look: (_x: number, _y: number, dx: number, dy: number) => { state.look = [state.look[0]! + dx, state.look[1]! + dy]; },
    point: (x: number, y: number) => { state.point = [x, y]; },
    now: () => time,
    later: (fn: () => void, ms: number) => { const t = { at: time + ms, fn }; timers.push(t); return t; },
    cancel: (t: { at: number; fn: () => void }) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
  });
  const wait = (ms: number) => {
    time += ms;
    for (const t of timers.filter((t) => t.at <= time)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
  };
  return { touches, state, wait, timers };
}

test('a short tap in the stick area is one click at the place of the lift, and never moves', () => {
  const { touches, state, wait } = rig();
  assert.equal(touches.down(1, 100, 200, true), 'stick');
  wait(40);
  touches.move(1, 104, 201);
  assert.deepEqual(state.stick, [0, 0]);
  wait(40);
  touches.lift(1, 105, 202);
  assert.equal(state.clicks, 1);
  assert.deepEqual(state.point, [105, 202]);
  assert.equal(state.down.size, 1);
  wait(CLICK_TIME);
  assert.equal(state.down.size, 0);
  wait(1000);
  assert.deepEqual(state.stick, [0, 0], 'the start timer was dropped with the finger');
});

test('a drag steers with no dead zone and is no tap; neither is a long press or a cancel', () => {
  const { touches, state, wait } = rig();
  touches.down(1, 100, 200, true);
  touches.move(1, 107, 200);
  assert.deepEqual(state.stick, [7 / 50, 0]);
  touches.move(1, 200, 200);
  assert.deepEqual(state.stick, [1, 0]);
  touches.lift(1, 200, 200);
  assert.deepEqual(state.stick, [0, 0]);
  touches.down(2, 100, 200, true);
  wait(400);
  touches.lift(2, 100, 200);
  touches.down(3, 100, 200, true);
  touches.lift(3, 100, 200, true);
  touches.down(4, 300, 200, false);
  touches.lift(4, 300, 200, true);
  assert.equal(state.clicks, 0);
});

test('a small offset starts to steer after 150 ms', () => {
  const { touches, state, wait } = rig();
  touches.down(1, 100, 200, true);
  touches.move(1, 100, 196);
  wait(STICK_DELAY - 1);
  assert.deepEqual(state.stick, [0, 0]);
  wait(1);
  assert.deepEqual(state.stick, [0, -4 / 50]);
});

test('one finger holds the stick; a second one on the same side looks and taps, leaving the stick alone', () => {
  const { touches, state, wait } = rig();
  touches.down(1, 100, 200, true);
  touches.move(1, 150, 200);
  assert.equal(touches.down(2, 60, 100, true), 'look');
  wait(50);
  touches.lift(2, 60, 100);
  assert.equal(state.clicks, 1);
  assert.deepEqual(state.stick, [1, 0]);
  assert.equal(state.ends, 0);
  touches.down(3, 500, 100, false);
  touches.move(3, 520, 100);
  assert.deepEqual(state.look, [20, 0]);
});

test('releasing everything lets go of the stick and a pending click', () => {
  const { touches, state, wait, timers } = rig();
  touches.down(1, 100, 200, true);
  touches.move(1, 150, 200);
  touches.down(2, 500, 100, false);
  touches.lift(2, 500, 100);
  touches.down(3, 500, 100, false);
  touches.releaseAll();
  assert.deepEqual(state.stick, [0, 0]);
  assert.equal(state.down.size, 0);
  assert.equal(timers.length, 0);
  touches.lift(3, 500, 100);
  touches.lift(1, 150, 200);
  wait(1000);
  assert.equal(state.clicks, 1);
});
