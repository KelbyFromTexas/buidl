import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyUpdate, createAuthority, NetworkError, projectSnapshot } from '../portable/net/index.mjs';

const initial = () => ({
  version: 1, tick: 0, tickHz: 30, rngState: 987654, schemaVersions: { beacon: 1 },
  entities: [
    { id: 'p1', components: { player: { x: 0, charge: 2, hand: ['red secret'], proof: 'authority-only', preview: 'local-only', unlisted: 'hidden-by-default' }, owner: { clientId: 'p1' } } },
    { id: 'p2', components: { player: { x: 2, charge: 3, hand: ['blue secret'], proof: 'authority-only', preview: 'local-only', unlisted: 'hidden-by-default' }, owner: { clientId: 'p2' } } },
    { id: 'beacon', components: { beacon: { active: false, presses: 0, seed: 724 } } },
    { id: 'internal-id', components: { serverData: { hidden: true } } },
  ],
});
const policies = {
  player: { x: 'shared', charge: 'owner', hand: 'private', proof: 'server', preview: 'local' },
  beacon: { active: 'shared', presses: 'shared' },
};
type Snapshot = ReturnType<typeof initial>;
const get = (s: any, id: string, component: string) => s.entities.find((e: any) => e.id === id)?.components[component];
const code = (name: string) => (e: unknown) => e instanceof NetworkError && e.code === name;
const command = (seq: number, tick: number, type = 'interact', payload: any = { held: true }) => ({ seq, tick, type, payload });
const make = () => createAuthority({
  snapshot: initial(), policies, maxClients: 2,
  commands: {
    interact: {
      validate: ({ actor, state }: any, payload: any) => typeof payload?.held === 'boolean' && payload.held && get(state, actor, 'player')?.charge > 0,
      apply: ({ actor, state, setOwnerField }: any) => {
        const player = get(state, actor, 'player');
        setOwnerField(actor, 'player', 'charge', player.charge - 1);
        get(state, 'beacon', 'beacon').presses++;
      },
    },
    spoof: {
      validate: () => true,
      apply: ({ setOwnerField }: any, payload: any) => setOwnerField(payload.actor, 'player', payload.field, 0),
    },
    broken: {
      validate: () => true,
      apply: ({ state }: any) => { get(state, 'beacon', 'beacon').presses = 99; state.entities.push(state.entities[0]); },
    },
    wrongTick: {
      validate: () => true,
      apply: ({ state }: any) => { state.tick++; },
    },
    asynchronous: {
      validate: () => true,
      apply: async () => { throw new Error('private async failure'); },
    },
  },
});

test('per-client replica omits every secret field, metadata and hidden entity', () => {
  const state = initial();
  const one = projectSnapshot(state, 'p1', policies);
  const two = projectSnapshot(state, 'p2', policies);
  assert.deepEqual(get(one, 'p1', 'player'), { x: 0, charge: 2, hand: ['red secret'] });
  assert.deepEqual(get(one, 'p2', 'player'), { x: 2 });
  assert.deepEqual(get(two, 'p1', 'player'), { x: 0 });
  assert.deepEqual(get(two, 'p2', 'player'), { x: 2, charge: 3, hand: ['blue secret'] });
  for (const view of [one, two]) {
    assert.deepEqual(Object.keys(view).sort(), ['entities', 'tick', 'version']);
    assert.ok(!JSON.stringify(view).match(/authority-only|local-only|hidden-by-default|internal-id|clientId|seed/));
    assert.deepEqual(get(view, 'beacon', 'beacon'), { active: false, presses: 0 });
  }
  get(one, 'p1', 'player').hand.push('local mutation');
  assert.deepEqual(get(state, 'p1', 'player').hand, ['red secret']);
  assert.deepEqual(get(projectSnapshot(state, 'outsider', policies), 'p1', 'player'), { x: 0 });
  assert.deepEqual(get(projectSnapshot(state, 'p1', policies, () => 'p2'), 'p1', 'player'), { x: 0 });
  assert.deepEqual(get(projectSnapshot(state, 'p1', { beacon: 'shared' }), 'beacon', 'beacon'), { active: false, presses: 0, seed: 724 });
});

test('authority validates session, sequence, current tick, payload and owner-only setter', () => {
  const a = make(), { session: p1 } = a.join('p1');
  a.join('p2');
  assert.deepEqual(a.command({ ...p1 }, command(1, 0)), { ok: false, code: 'invalid-session' });
  assert.deepEqual(a.command(p1, command(2, 0)), { ok: false, code: 'out-of-order' });
  assert.deepEqual(a.command(p1, command(1, 1)), { ok: false, code: 'wrong-tick' });
  assert.deepEqual(a.command(p1, command(1, 0, 'unknown')), { ok: false, code: 'unknown-command' });
  assert.deepEqual(a.command(p1, command(1, 0, 'interact', { held: false })), { ok: false, code: 'rejected-command' });
  assert.deepEqual(a.command(p1, command(1, 0, 'spoof', { actor: 'p2', field: 'charge' })), { ok: false, code: 'rejected-command' });
  for (const field of ['hand', 'proof', 'preview', 'x', 'unlisted']) {
    assert.deepEqual(a.command(p1, command(1, 0, 'spoof', { actor: 'p1', field })), { ok: false, code: 'rejected-command' });
  }
  assert.equal(get(a.snapshot(), 'p2', 'player').charge, 3);
  assert.deepEqual(a.command(p1, command(1, 0)), { ok: true, seq: 1, tick: 0 });
  assert.deepEqual(a.command(p1, command(1, 0)), { ok: false, code: 'replay' });
  assert.equal(get(a.snapshot(), 'beacon', 'beacon').presses, 1);
  assert.equal(a.advance(), 1);
  assert.deepEqual(a.command(p1, command(2, 0)), { ok: false, code: 'wrong-tick' });
  assert.deepEqual(a.command(p1, command(2, 1)), { ok: true, seq: 2, tick: 1 });
  assert.equal(get(a.snapshot(), 'p1', 'player').charge, 0);
  assert.equal(get(a.snapshot(), 'beacon', 'beacon').presses, 2);
  assert.equal(a.command(p1, command(3, 1)).ok, false);
});

test('invalid reducers and non-JSON commands cannot partially mutate authority or consume a sequence', async () => {
  const a = make(), { session } = a.join('p1');
  const before = a.snapshot();
  for (const type of ['broken', 'wrongTick', 'asynchronous']) assert.equal(a.command(session, command(1, 0, type)).ok, false);
  const cycle: any = {}; cycle.self = cycle;
  assert.equal(a.command(session, command(1, 0, 'interact', cycle)).ok, false);
  assert.equal(a.command(session, command(1, 0, 'interact', JSON.parse('{"__proto__":{"x":1}}'))).ok, false);
  assert.deepEqual(a.command(session, command(1, 0, 'interact', { held: 'x'.repeat(9000) })), {ok:false,code:'too-large'});
  assert.equal(a.command(session, { ...command(1, 0), state: before }).ok, false);
  assert.deepEqual(a.snapshot(), before);
  const leaked = a.snapshot();
  get(leaked, 'beacon', 'beacon').presses = 123;
  assert.deepEqual(a.snapshot(), before);
  assert.equal(a.command(session, command(1, 0)).ok, true);
  const after = a.snapshot();
  assert.throws(() => a.advance(s => ({ ...s, tick: 900 })), code('wrong-tick'));
  assert.deepEqual(a.snapshot(), after);
  await new Promise(resolve => setImmediate(resolve)); // rejected asynchronous handlers are consumed
});

test('two clients see shared beacon progress, only their own data, and exact delta/full resync ordering', () => {
  const authority = make();
  const one = authority.join('p1'), two = authority.join('p2');
  let p = applyUpdate(null, one.packet), q = applyUpdate(null, two.packet);
  assert.equal(authority.command(one.session, command(1, 0)).ok, true);
  assert.equal(authority.command(two.session, command(1, 0)).ok, true);
  authority.advance(s => { get(s, 'beacon', 'beacon').active = get(s, 'beacon', 'beacon').presses === 2; });
  const dp = authority.sync(one.session, p.revision), dq = authority.sync(two.session, q.revision);
  assert.equal(dp.kind, 'delta'); assert.equal(dq.kind, 'delta');
  assert.ok(!JSON.stringify(dp).includes('blue secret'));
  assert.ok(!JSON.stringify(dq).includes('red secret'));
  p = applyUpdate(p, dp); q = applyUpdate(q, dq);
  assert.equal(get(p.snapshot, 'beacon', 'beacon').active, true);
  assert.equal(get(q.snapshot, 'beacon', 'beacon').active, true);
  assert.equal(get(p.snapshot, 'p1', 'player').charge, 1);
  assert.equal(get(q.snapshot, 'p2', 'player').charge, 2);
  assert.equal(get(p.snapshot, 'p2', 'player').charge, undefined);
  assert.throws(() => applyUpdate(q, dq), code('stale-packet'));
  // Miss a delta; applying a subsequent packet cannot silently skip it.
  authority.advance();
  const missed = authority.sync(two.session, q.revision);
  authority.advance();
  const future = authority.sync(two.session, missed.revision);
  assert.throws(() => applyUpdate(q, future), code('resync-required'));
  const full = authority.sync(two.session, q.revision);
  assert.equal(full.kind, 'full');
  q = applyUpdate(q, full);
  assert.deepEqual(q.snapshot, projectSnapshot(authority.snapshot(), 'p2', policies));
  assert.equal(q.snapshot.tick, 3);
  assert.ok(!JSON.stringify(full).includes('red secret'));
});

test('reconnect rotates opaque session, preserves authoritative sequence and supplies fresh full view', () => {
  const a = make(), one = a.join('p1'), two = a.join('p2');
  assert.throws(() => a.join('p3'), code('room-full'));
  assert.equal(a.command(one.session, command(1, 0)).ok, true);
  a.disconnect(one.session);
  a.advance();
  assert.equal(a.command(two.session, command(1, 1)).ok, true);
  assert.throws(() => a.sync(one.session, one.packet.revision), code('invalid-session'));
  assert.throws(() => a.resume({ ...one.session }), code('invalid-session'));
  const back = a.resume(one.session);
  assert.equal(back.packet.kind, 'full'); assert.equal(back.lastSequence, 1);
  const view = applyUpdate(applyUpdate(null, one.packet), back.packet);
  assert.equal(get(view.snapshot, 'beacon', 'beacon').presses, 2);
  assert.equal(a.command(one.session, command(2, 1)).code, 'invalid-session');
  assert.equal(a.command(back.session, command(1, 1)).code, 'replay');
  assert.equal(a.command(back.session, command(2, 1)).ok, true);
  a.disconnect(back.session); a.forget(back.session);
  assert.equal(a.join('p3').packet.kind, 'full');
});

test('projections and deltas detach baseline, and removing access removes the previously visible entity', () => {
  const a = make(), one = a.join('p1');
  const v = applyUpdate(null, one.packet);
  get(one.packet.snapshot, 'beacon', 'beacon').presses = 999; // baseline cannot be poisoned by caller
  const d = a.sync(one.session, v.revision);
  assert.deepEqual(d.upsert, []);
  let next = applyUpdate(v, d);
  a.advance(s => { s.entities = s.entities.filter(e => e.id !== 'beacon'); });
  const gone = a.sync(one.session, next.revision);
  assert.deepEqual(gone.remove, ['beacon']);
  next = applyUpdate(next, gone);
  assert.ok(!next.snapshot.entities.some((e: any) => e.id === 'beacon'));
  assert.throws(() => applyUpdate(next, { ...gone, revision: gone.revision + 1, base: gone.revision, remove: ['internal-id'] }), code('invalid-packet'));
});

test('transferring ownership withdraws private fields from the old owner and shows them only to the new owner', () => {
  const a = make(), one = a.join('p1'), two = a.join('p2');
  const p = applyUpdate(null, one.packet), q = applyUpdate(null, two.packet);
  a.advance(s => { get(s,'p1','owner').clientId = 'p2'; });
  const dp = a.sync(one.session, p.revision), dq = a.sync(two.session, q.revision);
  assert.ok(!JSON.stringify(dp).includes('red secret'));
  assert.deepEqual(get(applyUpdate(p, dp).snapshot, 'p1', 'player'), { x: 0 });
  assert.equal(get(applyUpdate(q, dq).snapshot, 'p1', 'player').hand[0], 'red secret');
});
