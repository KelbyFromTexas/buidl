import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-ignore engine is browser-first JavaScript, but its handoff controller is DOM-free.
import { createFrameHandoff } from '../engine/client.js';

function fixture() {
  const posts: Array<Record<string, any>> = [];
  const deliveries: Array<Record<string, any>> = [];
  const errors: string[] = [];
  let healthy = true, wallet = false, released = 0, discarded = 0;
  let snapshotError: Error | undefined, restoreError: Error | undefined, activationError: Error | undefined;
  let state = { position: 4 };
  const frame = createFrameHandoff({
    post(type: string, fields: object) { posts.push({ type, ...fields }); },
    healthy: () => healthy,
    release: () => { released++; },
    pendingWallet: () => wallet,
    capture: () => {
      assert.equal(frame.active, false, 'freeze before capture hook');
      assert.equal(frame.simulating, false);
      if (snapshotError) throw snapshotError;
      return structuredClone(state);
    },
    restore(next: typeof state) {
      assert.equal(frame.active, false, 'restore hook cannot perform app effects');
      assert.equal(frame.simulating, false);
      if (restoreError) throw restoreError;
      state = structuredClone(next);
    },
    discardEffects() { discarded++; },
    activateRendering() {
      assert.equal(frame.active, false, 'full-quality draw is still staged');
      if (activationError) throw activationError;
    },
    receive(msg: Record<string, any>) {
      if (frame.active && msg.t === 'event' && msg.requireActivated) {
        assert.equal(posts.at(-1)?.type, 'handoff-activated', 'ack before live callbacks');
      }
      deliveries.push({ ...msg, active: frame.active });
      if (msg.t === 'event') state.position += msg.add;
    },
    report(error: Error) { healthy = false; errors.push(error.message); },
  });
  return {
    frame, posts, deliveries, errors,
    state: () => state,
    released: () => released,
    discarded: () => discarded,
    healthy(value: boolean) { healthy = value; },
    wallet(value: boolean) { wallet = value; },
    failCapture(error: Error) { snapshotError = error; },
    failRestore(error: Error) { restoreError = error; },
    failActivation(error: Error) { activationError = error; },
  };
}

test('initial live boot reports readiness once after a successful draw only', () => {
  const { frame, posts } = fixture();
  frame.begin(false);
  assert.equal(frame.simulating, true);
  frame.drawn(false);
  assert.deepEqual(posts, []);
  frame.drawn(true);
  frame.drawn(true);
  assert.deepEqual(posts, [{ type: 'prepared' }]);
  for (const type of ['net', 'save', 'award', 'wallet', 'where']) assert.equal(frame.allows(type), true);
  frame.pause(true);
  assert.equal(frame.simulating, false);
  assert.equal(frame.active, true, 'ordinary pause does not disable room networking');
  frame.pause(false);
  assert.equal(frame.simulating, true);
});

test('candidate blocks setup effects, waits for room welcome, acknowledges restore only after healthy draw', () => {
  const f = fixture(), { frame, posts, deliveries } = f;
  frame.begin(true);
  frame.pause(false);
  assert.equal(frame.simulating, false);
  assert.equal(frame.active, false);
  for (const type of ['net', 'save', 'award', 'wallet', 'where', 'summon', 'layout']) assert.equal(frame.allows(type), false);
  for (const type of ['ready', 'error', 'prepared', 'handoff-state', 'handoff-restored', 'handoff-activated', 'handoff-failed']) assert.equal(frame.allows(type), true);
  frame.drawn(false);
  assert.deepEqual(posts, []);
  frame.drawn(true);
  frame.drawn(true);
  assert.deepEqual(posts, [{ type: 'prepared' }]);
  frame.restore('x', { position: 9 });
  assert.match(posts.at(-1)?.message, /welcome/);
  frame.receive({ t: 'event', add: 2 });
  assert.equal(deliveries.length, 0, 'gameplay events are not run in staged frame');
  frame.receive({ t: 'welcome', id: 'me' });
  assert.deepEqual(deliveries, [{ t: 'welcome', id: 'me', active: false }]);
  frame.restore('x', { position: 9 });
  assert.deepEqual(f.state(), { position: 9 });
  assert.equal(f.discarded(), 1);
  assert.equal(frame.activate('x', false), false, 'must wait until restored draw');
  frame.drawn(false);
  assert.notEqual(posts.at(-1)?.type, 'handoff-restored');
  frame.drawn(true);
  assert.deepEqual(posts.at(-1), { type: 'handoff-restored', id: 'x' });
  assert.equal(frame.simulating, false);
  frame.receive({ t: 'event', add: 3, requireActivated: true });
  assert.equal(deliveries.length, 1);
  assert.equal(frame.activate('stale', false), false);
  assert.equal(frame.activate('x', true), true);
  assert.deepEqual(posts.at(-1), { type: 'handoff-activated', id: 'x' });
  assert.equal(frame.active, true);
  assert.equal(frame.simulating, false, 'activation preserves caller pause');
  assert.deepEqual(deliveries.slice(1), [{ t: 'event', add: 2, active: true }, { t: 'event', add: 3, requireActivated: true, active: true }]);
  assert.deepEqual(f.state(), { position: 14 });
  assert.equal(f.discarded(), 2);
  frame.pause(false);
  assert.equal(frame.simulating, true);
  assert.equal(frame.activate('x', false), false, 'cannot activate twice');
});

test('wallet questions prevent capture; rollback preserves old state and queued events exactly once', () => {
  const f = fixture(), { frame, posts, deliveries } = f;
  frame.drawn(true);
  f.wallet(true);
  frame.capture('first');
  assert.match(posts.at(-1)?.message, /wallet/i);
  assert.equal(frame.simulating, true, 'pending wallet does not freeze current game');
  assert.equal(frame.resume('first', false), false);
  f.wallet(false);
  frame.capture('draw\n');
  assert.equal(frame.simulating, true, 'invalid correlation IDs are ignored');
  frame.capture('good');
  assert.equal(frame.simulating, false);
  assert.deepEqual(posts.at(-1), { type: 'handoff-state', id: 'good', state: { position: 4 } });
  frame.pause(false);
  frame.receive({ t: 'event', add: 7 });
  assert.equal(deliveries.length, 0);
  assert.deepEqual(f.state(), { position: 4 });
  assert.equal(frame.resume('stale', false), false);
  assert.equal(frame.resume('good', true), true);
  assert.deepEqual(f.state(), { position: 11 });
  assert.deepEqual(deliveries, [{ t: 'event', add: 7, active: true }]);
  assert.equal(frame.simulating, false);
  assert.ok(f.released() >= 2);
  assert.equal(frame.resume('good', false), false);
  frame.pause(false);
  assert.equal(frame.simulating, true);
});

test('capture hook failure leaves a frozen but resumable original', () => {
  const f = fixture(), { frame, posts } = f;
  frame.drawn(true);
  f.failCapture(new Error('capture crashed'));
  frame.capture('oops');
  assert.deepEqual(posts.at(-1), { type: 'handoff-failed', id: 'oops', message: 'capture crashed' });
  assert.equal(frame.active, false);
  frame.receive({ t: 'event', add: 11 });
  assert.equal(frame.resume('oops', false), true);
  assert.equal(frame.simulating, true);
  assert.deepEqual(f.state(), { position: 15 });
});

test('setup, restore-hook, and render errors never produce a false prepare/restore acknowledgement', () => {
  const badSetup = fixture();
  badSetup.frame.begin(true);
  badSetup.healthy(false);
  badSetup.frame.drawn(true);
  assert.deepEqual(badSetup.posts, []);
  for (const mode of ['hook', 'draw', 'afterDraw']) {
    const f = fixture(), { frame, posts } = f;
    frame.begin(true);
    frame.drawn(true);
    frame.receive({ t: 'welcome' });
    if (mode === 'hook') f.failRestore(new Error('restore crashed'));
    frame.restore('bad', { position: 99 });
    if (mode === 'afterDraw') frame.drawn(true);
    f.healthy(false);
    frame.drawn(false);
    assert.equal(posts.at(-1)?.type, 'handoff-failed');
    assert.equal(posts.at(-1)?.id, 'bad');
    assert.equal(frame.activate('bad', false), false);
    assert.equal(frame.simulating, false);
    assert.equal(frame.allows('wallet'), false);
    assert.equal(posts.filter((m) => m.type === 'handoff-restored').length, mode === 'afterDraw' ? 1 : 0);
  }
});

test('bounded room backlog rejects candidate and retains every original event on rollback', () => {
  const candidate = fixture();
  candidate.frame.begin(true);
  for (let i = 0; i < 1025; i++) candidate.frame.receive({ t: 'event', add: 1 });
  assert.match(candidate.errors[0], /Too many room messages/);
  assert.equal(candidate.frame.active, false);
  assert.equal(candidate.deliveries.length, 0);
  const original = fixture();
  original.frame.drawn(true);
  original.frame.capture('full');
  for (let i = 0; i < 1025; i++) original.frame.receive({ t: 'event', add: 1 });
  assert.equal(original.posts.at(-1)?.type, 'handoff-failed');
  assert.equal(original.frame.active, true);
  assert.equal(original.deliveries.length, 1025);
  assert.equal(original.state().position, 1029);
});

test('activation preflight failure emits handoff-failed and leaves candidate inert before callbacks', () => {
  const f = fixture(), { frame, posts, deliveries } = f;
  frame.begin(true);
  frame.drawn(true);
  frame.receive({ t: 'welcome' });
  frame.restore('resize', { position: 9 });
  frame.drawn(true);
  assert.deepEqual(posts.at(-1), { type: 'handoff-restored', id: 'resize' });
  frame.receive({ t: 'event', add: 7 });
  f.failActivation(new Error('full-resolution draw failed'));
  assert.equal(frame.activate('resize', false), false);
  assert.equal(frame.active, false);
  assert.equal(frame.simulating, false);
  assert.deepEqual(deliveries, [{ t: 'welcome', active: false }]);
  assert.deepEqual(f.state(), { position: 9 });
  assert.deepEqual(posts.at(-1), { type: 'handoff-failed', id: 'resize', message: 'full-resolution draw failed' });
  assert.equal(posts.some((m) => m.type === 'handoff-activated'), false);
});
