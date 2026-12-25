import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  afterLookup, AUTO_JOIN_WINDOW_MS, autoJoin, closeKind, frameVerdict, GIVE_UP_MS, LOAD_MS, nextSeatTry, nextTry,
  SEAT_WAIT_MS, SILENCE_MS, waitsForTab,
} from '../web/src/rejoin.ts';

test('close codes: full, a lost place, refusals, and everything else is an ordinary drop', () => {
  assert.equal(closeKind(4000), 'full');
  assert.equal(closeKind(4004), 'gone');
  for (const code of [1008, 4003]) assert.equal(closeKind(code), 'refused');
  for (const code of [1000, 1001, 1005, 1006, 1011, 4001, 4002, 4999]) assert.equal(closeKind(code), 'drop');
});

test('quick tries for 30 seconds, then spread ones every 10 to 15 seconds, for 10 minutes', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 20].map((n) => nextTry(0, n)!.ms), [500, 1000, 2000, 4000, 5000, 5000]);
  assert.equal(nextTry(29_999, 9)!.slow, false);
  assert.deepEqual(nextTry(30_000, 10, 0), { ms: 10_000, slow: true });
  assert.deepEqual(nextTry(30_000, 10, 1), { ms: 15_000, slow: true });
  assert.notEqual(nextTry(30_000, 10, 0.2)!.ms, nextTry(30_000, 10, 0.8)!.ms);
  assert.equal(nextTry(GIVE_UP_MS - 1, 60)!.slow, true);
  assert.equal(nextTry(GIVE_UP_MS, 60), null);
});

test('a hidden tab waits only after the quick tries', () => {
  assert.equal(waitsForTab(true, true), true);
  assert.equal(waitsForTab(false, true), false, 'the reserved seat is short-lived');
  assert.equal(waitsForTab(true, false), false);
});

test('at most three joins without a press in two minutes, the first at once', () => {
  let times: number[] = [];
  const waits = [];
  for (const now of [1000, 2000, 3000]) {
    const join = autoJoin(times, now)!;
    waits.push(join.ms);
    times = join.times;
  }
  assert.equal(waits[0], 0);
  assert.ok(waits[1]! > 0 && waits[2]! > waits[1]!);
  assert.equal(autoJoin(times, 4000), null);
  assert.equal(autoJoin(times, 3000 + AUTO_JOIN_WINDOW_MS)!.ms, 0);
});

test('the lookup joins the same release, keeps the older-release message and tells a removed game apart', () => {
  assert.equal(afterLookup(3, { live: 3 }), 'join');
  assert.equal(afterLookup(3, { live: 4 }), 'moved');
  assert.equal(afterLookup(3, { live: null }), 'moved');
  assert.equal(afterLookup(3, { status: 404 }), 'gone');
  assert.equal(afterLookup(3, { status: 503 }), 'later');
  assert.equal(afterLookup(3, {}), 'later');
});

test('a game that is still loading gets 60 seconds, a running one that falls silent 12', () => {
  assert.equal(frameVerdict(false, false, 30_000), 'wait');
  assert.equal(frameVerdict(false, false, LOAD_MS), 'stuck');
  assert.equal(frameVerdict(true, false, SILENCE_MS), 'wait');
  assert.equal(frameVerdict(true, false, SILENCE_MS + 1), 'frozen');
  assert.equal(frameVerdict(false, true, LOAD_MS * 2), 'wait', 'the error stays on screen');
});

test('a full room is asked after 5 seconds, then every 5 to 8 spread out, for 3 minutes; being turned away waits longer', () => {
  assert.equal(nextSeatTry(1, 0, 0), 5000);
  assert.equal(nextSeatTry(1, 0, 1), 5000);
  assert.equal(nextSeatTry(2, 5000, 0), 5000);
  assert.equal(nextSeatTry(9, 60_000, 1), 8000);
  assert.notEqual(nextSeatTry(2, 5000, 0.2), nextSeatTry(2, 5000, 0.8));
  assert.equal(nextSeatTry(30, SEAT_WAIT_MS - 8000, 1), 8000);
  assert.equal(nextSeatTry(30, SEAT_WAIT_MS - 4000, 0), 'stop', 'no try after the 3 minutes');
  assert.equal(nextSeatTry(1, SEAT_WAIT_MS, 0), 'stop');
  for (const random of [0, 0.5, 1]) {
    assert.ok((nextSeatTry(2, 5000, random, true) as number) > 8000, 'longer than any ordinary wait');
    assert.ok((nextSeatTry(1, 0, random, true) as number) > (nextSeatTry(1, 0, random) as number));
  }
});
