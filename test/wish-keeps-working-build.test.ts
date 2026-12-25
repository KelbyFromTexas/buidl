// A wish keeps its last working version when the AI drops out or time ends, and new code is tried with two players.
// Every model, tester and second player here is a stand-in: no browser and no paid call.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { grantWish } from '../genie/index.ts';
import { cacheKey, recall } from '../genie/cache.ts';
import type { testDuo } from '../genie/duo.ts';
import type { GenieEvent, Tester, WishInput } from '../genie/types.ts';

const BASE = 'export default {title:"base",setup(){},update(){}};';
const V1 = BASE.replace('base', 'one');
const V2 = BASE.replace('base', 'two');
const BROKEN = BASE.replace('base', 'broken');
const FAULT = 'Player 2: ball is undefined';
const WISH = 'Put a big friendly lighthouse on a hill in the middle of the world, with a winding path up to it, '
  + 'a little wooden door, a lamp that turns slowly at night and gulls circling above the rocks all around.';

type Turn = Error | (() => void) | { stop: string; content: unknown[] };
let ids = 0;
const write = (code: string) => ({ stop: 'tool_use', content: [{ type: 'tool_use', id: `w${ids++}`, name: 'write_game', input: { code } }, { type: 'tool_use', id: `t${ids++}`, name: 'test_game', input: {} }] });
const done = (text = 'A lighthouse stands.') => ({ stop: 'end_turn', content: [{ type: 'text', text }] });
const built = (code: string, text?: string) => [write(code), done(text)];
const down = () => new Anthropic.APIError(529, { type: 'error' }, 'overloaded', new Headers());

/** A model that says what it is told to, throws what it is told to, or hangs until the run is given up. */
function model(turns: Turn[], route = 'deep') {
  const requests: any[] = [];
  const client = {
    messages: {
      async create() { return { content: [{ type: 'text', text: JSON.stringify({ route }) }], usage: { input_tokens: 1, output_tokens: 1 } }; },
      stream(params: any, options: { signal: AbortSignal }) {
        requests.push(structuredClone(params));
        const handlers = new Map<string, (x: any) => void>();
        return {
          on(name: string, cb: (x: any) => void) { handlers.set(name, cb); },
          async finalMessage() {
            const turn = turns.shift();
            assert.ok(turn, 'no unexpected model calls');
            if (turn instanceof Error) throw turn;
            if (typeof turn === 'function') {
              turn(); // gives up the run
              assert.ok(options.signal.aborted);
              throw new Anthropic.APIUserAbortError();
            }
            for (const item of turn.content as any[]) handlers.get('contentBlock')?.(item);
            return { stop_reason: turn.stop, content: turn.content };
          },
        };
      },
    },
  } as any;
  return { client, requests };
}

const tester: Tester = async (code) => code.includes('broken') ? { ok: false, errors: ['TypeError: nothing works'] } : { ok: true, errors: [] };
const together: Awaited<ReturnType<typeof testDuo>> = { ok: true, errors: [], players: 2, messages: {} };
const fault = { ...together, ok: false, errors: [FAULT] };
/** Two players who report what they are told to, one visit after another. */
function players(...reports: (typeof together | Error)[]) {
  const seen: string[] = [];
  const duo: typeof testDuo = async (code) => {
    seen.push(code);
    const report = reports.shift();
    assert.ok(report, 'no unexpected two-player check');
    if (report instanceof Error) throw report;
    return report;
  };
  return { duo, seen };
}

async function setup(t: import('node:test').TestContext, over: Partial<WishInput> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'genie-keep-'));
  const env = { ...process.env };
  for (const key of ['GENIE_OPENROUTER_KEY', 'GENIE_X402', 'GENIE_MODEL', 'GENIE_FALLBACK_MODEL']) delete process.env[key];
  Object.assign(process.env, { DATA_DIR: dir, ANTHROPIC_API_KEY: 'fixture-no-network', GENIE_DAILY_BUDGET_USD: '1000' });
  t.after(async () => {
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
    await rm(dir, { recursive: true, force: true });
  });
  const events: GenieEvent[] = [];
  const wish: WishInput = { gameId: 'fixture', code: BASE, wish: WISH, history: [], onEvent: (e) => events.push(e), ...over };
  const said = () => events.map((e) => (e.type === 'status' ? e.text : '')).join('\n');
  return { wish, events, said };
}

const notKept = async (wish: WishInput) => assert.equal(await recall(await cacheKey(wish), 'another-game'), null);

test('a provider failure after a pass keeps the version that worked, without starting again', async (t) => {
  const { wish } = await setup(t);
  for (const failure of [[down()], [new Anthropic.APIConnectionError({ message: 'gone' })], [new Error('stream ended'), new Error('stream ended'), new Error('stream ended')]]) {
    const { client, requests } = model([write(V1), ...failure]);
    const result = await grantWish(wish, { client, test: tester });
    assert.equal(result.code, V1);
    assert.equal(result.partial, true);
    assert.equal(result.summary, 'The AI service stopped answering, so this is the last version that worked. Wish again to continue.');
    assert.equal(requests.length, 1 + failure.length, 'no second model is asked');
    await notKept(wish);
  }
});

test('before a pass a provider failure falls back or fails as before', async (t) => {
  const { wish } = await setup(t);
  const second = model([down(), ...built(V2)]);
  const result = await grantWish(wish, { client: second.client, test: tester });
  assert.equal(result.code, V2);
  assert.equal(result.partial, undefined);
  assert.notEqual(second.requests[1].model, second.requests[0].model);

  const none = model([write(BROKEN), down(), down()]);
  await assert.rejects(grantWish({ ...wish, gameId: 'other', wish: `${WISH} Red.` }, { client: none.client, test: tester }), /could not reach/);

  const quick = model([down(), ...built(V2)], 'fast');
  assert.equal((await grantWish({ ...wish, wish: 'add a lighthouse somewhere' }, { client: quick.client, test: tester })).code, V2);
  assert.notEqual(quick.requests[1].model, quick.requests[0].model, 'the small model still hands over');
});

test('a refusal or a cancel after a pass saves nothing', async (t) => {
  const { wish } = await setup(t);
  const refused = model([write(V1), { stop: 'refusal', content: [] }]);
  await assert.rejects(grantWish(wish, { client: refused.client, test: tester }), /will not grant/);

  const cancel = new AbortController();
  const cancelled = model([write(V1), () => cancel.abort()]);
  await assert.rejects(grantWish({ ...wish, signal: cancel.signal }, { client: cancelled.client, test: tester }), /cancelled/);
  await notKept(wish);
});

test('when time runs out the last working version is handed over, unless the person cancelled', async (t) => {
  const { wish } = await setup(t);
  const limit = () => { const clock = new AbortController(); return { clock, deadline: { signal: clock.signal, left: () => 20 * 60_000 } }; };

  const one = limit();
  const result = await grantWish(wish, { client: model([write(V1), () => one.clock.abort()]).client, test: tester, deadline: one.deadline });
  assert.deepEqual(result, { code: V1, partial: true, summary: 'Time ran out, so this is the last version that worked. Wish again to continue.' });
  await notKept(wish);

  const two = limit();
  await assert.rejects(grantWish(wish, { client: model([write(BROKEN), () => two.clock.abort()]).client, test: tester, deadline: two.deadline }), /took too long/);

  const three = limit();
  const person = new AbortController();
  const both = model([write(V1), () => { person.abort(); three.clock.abort(); }]);
  await assert.rejects(grantWish({ ...wish, signal: person.signal }, { client: both.client, test: tester, deadline: three.deadline }), /cancelled/);
});

test('a two-player fault is repaired once, keeping the first summary', async (t) => {
  const { wish, events, said } = await setup(t);
  const { client, requests } = model([...built(V1, 'First summary.\nREMEMBER: likes lighthouses'), ...built(V2, 'Repair words.')]);
  const two = players(fault, together);
  const result = await grantWish({ ...wish, wish: WISH.repeat(20) }, { client, test: tester, duo: two.duo });
  assert.equal(result.code, V2);
  assert.equal(result.summary, 'First summary.');
  assert.deepEqual(result.remember, ['likes lighthouses']);
  assert.deepEqual(two.seen, [V1, V2]);
  const asked = JSON.stringify(requests[2].messages);
  assert.match(asked, /<error_output>\\nPlayer 2: ball is undefined\\n<\/error_output>/, 'even after a very long wish');
  assert.match(said(), /Trying it with two players/);
  assert.ok(events.some((e) => e.type === 'test' && !e.ok && e.errors[0] === FAULT));
});

test('a two-player repair keeps the attached code whole and the errors outside it', async (t) => {
  const { wish } = await setup(t);
  const context = `\n\n<creator_context>\n${'c'.repeat(6000)} LAST LINE\n</creator_context>`;
  const { client, requests } = model([...built(V1), ...built(V2)]);
  const result = await grantWish({ ...wish, wish: WISH.repeat(20) + context }, { client, test: tester, duo: players(fault, together).duo });
  assert.equal(result.code, V2);
  const asked = JSON.stringify(requests[2].messages);
  assert.match(asked, /<\/error_output>\\n\\n<creator_context>\\nc{6000} LAST LINE\\n<\/creator_context>/);
});

test('a repair that does not work alone and together is dropped, with a heads-up', async (t) => {
  const { wish } = await setup(t);
  const cases: [Turn[], (typeof together)[]][] = [
    [[write(BROKEN), ...Array.from({ length: 5 }, () => done())], [fault]], // breaks alone, and stops after six turns
    [built(V2), [fault, fault]], // still fails together
    [[down()], [fault]],
    [[{ stop: 'refusal', content: [] }], [fault]],
  ];
  for (const [i, [repair, reports]] of cases.entries()) {
    const { client, requests } = model([...built(V1), ...repair]);
    const o = { ...wish, gameId: `game${i}`, wish: `${WISH} ${i}` };
    const result = await grantWish(o, { client, test: tester, duo: players(...reports).duo });
    assert.equal(result.code, V1);
    assert.equal(result.summary, 'A lighthouse stands. Heads-up: with two players it showed an error, so test it with a friend before you publish.');
    assert.ok(requests.length <= 8);
    await notKept(o);
  }
});

test('an empty purse or too little time means no repair call, and less time still means no check', async (t) => {
  const { wish, events } = await setup(t);
  let empty = false;
  const poor = model(built(V1));
  const result = await grantWish({ ...wish, purse: { spend() {}, empty: () => empty } }, { client: poor.client, test: tester, duo: async () => { empty = true; return fault; } });
  assert.equal(result.code, V1);
  assert.match(result.summary, /Heads-up/);
  assert.equal(poor.requests.length, 2);
  assert.ok(!events.some((e) => e.type === 'test' && !e.ok), 'the page is not told it is trying again');

  const limit = (ms: number) => ({ signal: new AbortController().signal, left: () => ms });
  const late = model(built(V1));
  assert.match((await grantWish({ ...wish, gameId: 'late' }, { client: late.client, test: tester, duo: players(fault).duo, deadline: limit(4 * 60_000) })).summary, /Heads-up/);
  assert.equal(late.requests.length, 2);
  const later = model(built(V1));
  assert.equal((await grantWish({ ...wish, gameId: 'later', wish: `${WISH} Blue.` }, { client: later.client, test: tester, duo: players().duo, deadline: limit(2 * 60_000) })).summary, 'A lighthouse stands.');
});

test('a two-player check that cannot be made leaves the wish as it is', async (t) => {
  const { wish } = await setup(t);
  const clock = new AbortController();
  const reports = [
    { ...together, ok: false, errors: ['A second player could not join the game.'] },
    { ...together, ok: false, errors: ['The two-player test was too slow to tell: try it again.'] },
    { ...together, ok: false, errors: ['Blocked request: https://example.com/x'] },
    new Error('the tester is away'),
    null, // time ends in the middle of it
  ];
  for (const [i, report] of reports.entries()) {
    const { client, requests } = model(built(V1));
    const events: GenieEvent[] = [];
    const duo: typeof testDuo = async () => {
      if (!report) { clock.abort(); throw new Error('stopped'); }
      if (report instanceof Error) throw report;
      return report;
    };
    const result = await grantWish({ ...wish, gameId: `game${i}`, wish: `${WISH} ${i}`, onEvent: (e) => events.push(e) },
      { client, test: tester, duo, deadline: { signal: clock.signal, left: () => 20 * 60_000 } });
    assert.equal(result.code, V1);
    assert.equal(result.summary, 'A lighthouse stands.');
    assert.equal(requests.length, 2);
    assert.ok(events.some((e) => e.type === 'status' && e.text === 'The two-player check could not finish, so please try it with a friend.'));
  }
});

test('cancelling during the check or the repair cancels the wish', async (t) => {
  const { wish } = await setup(t);
  const first = new AbortController();
  const checking: typeof testDuo = async () => { first.abort(); throw new Error('stopped'); };
  await assert.rejects(grantWish({ ...wish, signal: first.signal }, { client: model(built(V1)).client, test: tester, duo: checking }), /cancelled/);

  const second = new AbortController();
  const repairing = model([...built(V1), () => second.abort()]);
  await assert.rejects(grantWish({ ...wish, signal: second.signal }, { client: repairing.client, test: tester, duo: players(fault).duo }), /cancelled/);
  await notKept(wish);
});

test('settings changes and reused code are not tried with two players', async (t) => {
  const { wish } = await setup(t);
  const never = async () => assert.fail('no two-player check');
  const instant = await grantWish({ ...wish, wish: 'make it night' }, { client: model([]).client, test: tester, duo: never });
  assert.deepEqual(instant.tweaks, { sky: 'night' });

  await grantWish(wish, { client: model(built(V1)).client, test: tester, duo: async () => together });
  assert.equal((await grantWish({ ...wish, gameId: 'another' }, { client: model([]).client, test: tester, duo: never })).code, V1);
});
