import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFrameMessage } from '../web/src/protocol.ts';
import { MAX_HANDOFF_BYTES, validateHandoff } from '../engine/handoff.js';
import { HandoffBuffer } from '../web/src/handoff-buffer.ts';

const id = 'revision_5-handoff';
const fixture = () => ({
  version: 1,
  me: { pos: [1, 2, 3], vel: [0.5, 0, -0.25], yaw: 0.1, pitch: 0, onGround: true, data: { score: 7 } },
  camera: { position: [1, 4, 8], quaternion: [0, 0, 0, 1], mode: 'third' },
  authority: { isHost: true, hostId: 'local', playerId: 'local' },
  time: 4.5,
  frame: 80,
  things: [],
});
const stateMessage = (state: unknown, run: unknown = id) => ({ genie: 1, type: 'handoff-state', id: run, state });

test('frame protocol handles explicit prepared and correlated handoff acknowledgements', () => {
  assert.deepEqual(parseFrameMessage({ genie: 1, type: 'prepared' }), { type: 'prepared' });
  assert.deepEqual(parseFrameMessage({ genie: 1, type: 'handoff-restored', id }), { type: 'handoff-restored', id });
  assert.deepEqual(parseFrameMessage({ genie: 1, type: 'handoff-activated', id }), { type: 'handoff-activated', id });
  assert.deepEqual(parseFrameMessage({ genie: 1, type: 'tweaks-applied', id }), { type: 'tweaks-applied', id });
  assert.deepEqual(parseFrameMessage({ genie: 1, type: 'handoff-failed', id, message: 'Restore failed' }), { type: 'handoff-failed', id, message: 'Restore failed' });
  assert.deepEqual(parseFrameMessage({ genie: 1, type: 'handoff-restored', id: 'A'.repeat(64) }), { type: 'handoff-restored', id: 'A'.repeat(64) });
  const long = parseFrameMessage({ genie: 1, type: 'handoff-failed', id, message: 'x'.repeat(1000) });
  assert.equal(long?.type === 'handoff-failed' && long.message.length, 500);
  assert.deepEqual(parseFrameMessage({ genie: 1, type: 'ready' }), { type: 'ready' });
  assert.equal(parseFrameMessage({ genie: 1, type: 'unknown-handoff-message', id, state: fixture() }), null);
});

test('frame protocol uses the same detached handoff state validator as the runtime', () => {
  const state = fixture();
  const checked = validateHandoff(state);
  const parsed = parseFrameMessage(stateMessage(state));
  assert.deepEqual(parsed, { type: 'handoff-state', id, state: checked });
  if (parsed?.type !== 'handoff-state') throw Error('State was not accepted');
  state.me.pos[0] = 500;
  state.me.data.score = 100;
  assert.equal(parsed.state.me.pos[0], 1);
  assert.deepEqual(parsed.state.me.data, { score: 7 });
});

test('malformed handshake envelopes, identifiers and inherited/accessor fields are rejected', () => {
  for (const run of [null, undefined, '', 1, 'a'.repeat(65), 'with space', '../path', 'a.b', 'a\n', 'hello!']) {
    assert.equal(parseFrameMessage(stateMessage(fixture(), run === undefined ? null : run)), null);
    assert.equal(parseFrameMessage({ genie: 1, type: 'handoff-restored', id: run }), null);
    assert.equal(parseFrameMessage({ genie: 1, type: 'handoff-activated', id: run }), null);
    assert.equal(parseFrameMessage({ genie: 1, type: 'tweaks-applied', id: run }), null);
    assert.equal(parseFrameMessage({ genie: 1, type: 'handoff-failed', id: run, message: 'some error' }), null);
  }
  assert.equal(parseFrameMessage({ genie: 1, type: 'prepared', id }), null);
  assert.equal(parseFrameMessage({ genie: 1, type: 'handoff-restored', id, state: fixture() }), null);
  assert.equal(parseFrameMessage({ genie: 1, type: 'handoff-activated', id, state: fixture() }), null);
  assert.equal(parseFrameMessage({ genie: 1, type: 'tweaks-applied', id, state: fixture() }), null);
  assert.equal(parseFrameMessage({ genie: 1, type: 'handoff-failed', id, message: {} }), null);
  assert.equal(parseFrameMessage({ genie: 1, type: 'handoff-failed', id, message: ' ' }), null);
  assert.equal(parseFrameMessage({ genie: 2, type: 'handoff-restored', id }), null);
  assert.equal(parseFrameMessage(Object.create({ genie: 1, type: 'handoff-restored', id })), null);
  let calls = 0;
  const bad = { genie: 1, type: 'handoff-state', id, get state() { calls++; return fixture(); } };
  assert.equal(parseFrameMessage(bad), null);
  const badType = { genie: 1, get type() { calls++; return 'prepared'; } };
  assert.equal(parseFrameMessage(badType), null);
  assert.equal(calls, 0);
  assert.equal(parseFrameMessage({ genie: 1, type: 'prepared', [Symbol('extra')]: true }), null);
});

test('handoff parser fails closed on invalid versions, unsafe JSON structures, and excessive state', () => {
  const invalidStates: unknown[] = [
    null, [], {}, { ...fixture(), version: 2 },
    { ...fixture(), me: { ...fixture().me, pos: [1, 2, NaN] } },
    { ...fixture(), me: { ...fixture().me, data: { score: Infinity } } },
    { ...fixture(), me: { ...fixture().me, data: { n: 1n } } },
    { ...fixture(), me: { ...fixture().me, data: { bad: undefined } } },
    { ...fixture(), me: { ...fixture().me, data: new Map([['score', 7]]) } },
    { ...fixture(), me: { ...fixture().me, data: new Date(0) } },
    { ...fixture(), me: { ...fixture().me, data: JSON.parse('{"__proto__":{"polluted":true}}') } },
    { ...fixture(), me: { ...fixture().me, data: { constructor: { bad: true } } } },
    { ...fixture(), me: { ...fixture().me, data: { text: '🙂'.repeat(MAX_HANDOFF_BYTES / 2) } } },
  ];
  const cyclic: any = {}; cyclic.self = cyclic;
  invalidStates.push({ ...fixture(), me: { ...fixture().me, data: cyclic } });
  let deep: any = 0;
  for (let i = 0; i < 100; i++) deep = { child: deep };
  invalidStates.push({ ...fixture(), me: { ...fixture().me, data: deep } });
  for (const state of invalidStates) assert.equal(parseFrameMessage(stateMessage(state)), null);
});

test('game frames cannot request reserved parent handoff controls via the network relay', () => {
  for (const t of ['resync', 'prepared', 'tweaks-applied', 'handoff', 'handoff-state', 'handoff-restore', 'handoff-restored', 'handoff-activated', 'handoff-failed']) {
    const msg = { t, nonce: id };
    assert.equal(parseFrameMessage({ genie: 1, type: 'net', msg }), null);
    assert.equal(parseFrameMessage({ genie: 1, type: 'net', msg: JSON.stringify(msg) }), null);
  }
  for (const msg of [{ t: 'hello', name: 'Player' }, { t: 'state', s: { x: 1 } }, { t: 'event', name: 'handoff-bonus', data: { score: 1 } }]) {
    assert.deepEqual(parseFrameMessage({ genie: 1, type: 'net', msg }), { type: 'net', t: msg.t, wire: JSON.stringify(msg) });
  }
});

test('handoff packet buffer retains ordered transient events, resync delta and full rollback stream', () => {
  const buffer = new HandoffBuffer(5, 50);
  const state = { t: 'state', id: 'peer', s: { x: 1 } }, event = { t: 'event', name: 'goal' }, join = { t: 'join', player: { id: 'peer' } };
  const after = { t: 'shared', s: { score: 2 } }, last = { t: 'leave', id: 'peer' };
  assert.equal(buffer.add(state, 10), true);
  assert.equal(buffer.add(event, 10), true);
  assert.equal(buffer.add(join, 10), true);
  buffer.markWelcome();
  assert.equal(buffer.add(after, 10), true);
  const sent = buffer.candidatePackets();
  assert.deepEqual(sent, [event, after]);
  assert.equal(buffer.add(last, 10), true);
  assert.deepEqual(buffer.candidatePackets().slice(sent.length), [last]);
  assert.deepEqual(buffer.rollbackPackets(), [state, event, join, after, last]);
  assert.equal(buffer.add({ t: 'event', name: 'overflow' }, 1), false);
  assert.deepEqual(buffer.rollbackPackets(), [state, event, join, after, last]);
  const tiny = new HandoffBuffer(10, 5);
  assert.equal(tiny.add(event, 6), false);
  assert.equal(tiny.add(event, -1), false);
  assert.deepEqual(tiny.candidatePackets(), []);
});
