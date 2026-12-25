// What happens while the computer that tests games is away. A local socket plays that computer and a stand-in plays
// the model: no browser and no paid call.
import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, afterEach, before, beforeEach } from 'node:test';
import WebSocket from 'ws';
import { grantWish } from '../genie/index.ts';
import { engineDigest, pack, remote, startRemote, testerThere, unpack, waits } from '../genie/remote.ts';
import type { GenieEvent, WishInput } from '../genie/types.ts';
import { RESTING } from '../server/tester-words.ts';

const KEY = 'a-made-up-key-for-this-test-only-0123456789';
const BASE = 'export default {title:"base",setup(){},update(){}};';
const V1 = BASE.replace('base', 'one');
const V2 = BASE.replace('base', 'two');
const WISH = 'Put a big friendly lighthouse on a hill in the middle of the world, with a winding path up to it.';
const NOT_STARTED = 'The test robot is resting, so I did not start your wish. No AI work was done and your game was not changed. Try again soon.';
const PASS = { ok: true, errors: [] };
const TWO = { ...PASS, players: 2, messages: {} };

const usual = { ...waits };
const env = { ...process.env };
let port = 0, digest = '', dir = '';
let stop: () => void;
const computers: WebSocket[] = [];

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'genie-away-'));
  for (const key of ['GENIE_OPENROUTER_KEY', 'GENIE_X402', 'GENIE_MODEL', 'GENIE_FALLBACK_MODEL']) delete process.env[key];
  Object.assign(process.env, { DATA_DIR: dir, ANTHROPIC_API_KEY: 'fixture-no-network', GENIE_DAILY_BUDGET_USD: '1000' });
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  port = (probe.address() as { port: number }).port;
  await new Promise((r) => probe.close(r));
  digest = await engineDigest();
  const service = await startRemote(KEY, port);
  stop = () => void service.close();
});
after(async () => {
  stop();
  for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
  Object.assign(process.env, env);
  await rm(dir, { recursive: true, force: true });
});
beforeEach(() => { Object.assign(waits, { job: 5000, wish: 5000 }); });
afterEach(async () => {
  Object.assign(waits, usual);
  for (const ws of computers.splice(0)) ws.terminate();
  while (await testerThere(0)) await sleep(10);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean) {
  for (let i = 0; !ok(); i++) { assert.ok(i < 500, 'timed out'); await sleep(10); }
}

type Message = { t: string; id: number; kind?: string; args?: any };
type Computer = { ws: WebSocket; got: Message[]; jobs(): Message[]; done(id: number, value: unknown): void };

/** A pretend test computer. `work` says what it does with each job; by default every test passes. */
async function computer(work?: (job: Message, pc: Computer) => void, engine = digest): Promise<Computer> {
  for (let attempt = 0; ; attempt++) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { authorization: `Bearer ${KEY}`, 'x-engine': engine } });
    const got: Message[] = [];
    const pc: Computer = { ws, got, jobs: () => got.filter((m) => m.t === 'job'), done: (id, value) => ws.send(pack({ t: 'done', id, value })) };
    ws.on('error', () => {});
    ws.on('message', (data) => {
      const m = unpack(String(data)) as Message;
      got.push(m);
      if (m.t !== 'job') return;
      if (work) work(m, pc);
      else pc.done(m.id, m.kind === 'duo' ? TWO : PASS);
    });
    const open = await new Promise<boolean>((r) => { ws.once('open', () => r(true)); ws.once('close', () => r(false)); });
    if (open) { computers.push(ws); return pc; }
    assert.ok(attempt < 100, 'the server never listened');
    await sleep(20);
  }
}
const silent = () => {};

/** A model that writes and tests each game it is given, in turn, and counts every call. */
function model(games: string[], route = 'deep') {
  const calls = { n: 0 };
  let ids = 0;
  const turns = games.map((code) => ({ stop_reason: 'tool_use', content: [
    { type: 'tool_use', id: `w${ids++}`, name: 'write_game', input: { code } },
    { type: 'tool_use', id: `t${ids++}`, name: 'test_game', input: {} },
  ] }));
  const client = {
    messages: {
      async create() { calls.n++; return { content: [{ type: 'text', text: JSON.stringify({ route }) }], usage: { input_tokens: 1, output_tokens: 1 } }; },
      stream() {
        calls.n++;
        return { on() {}, async finalMessage() { return turns.shift() ?? { stop_reason: 'end_turn', content: [{ type: 'text', text: 'A lighthouse stands.' }] }; } };
      },
    },
  } as any;
  return { client, calls };
}

let games = 0;
function wish(over: Partial<WishInput> = {}) {
  const said: string[] = [];
  const input: WishInput = {
    gameId: `game${++games}`, code: BASE, wish: `${WISH} Number ${games}.`, history: [],
    onEvent: (e: GenieEvent) => { if (e.type === 'status') said.push(e.text); }, ...over,
  };
  return { input, said };
}

const resting = (work: Promise<unknown>) => assert.rejects(work, { message: RESTING });
const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;

test('with no tester a build wish asks no model, and a settings change is still granted', async () => {
  waits.wish = 100;
  for (const over of [{}, { wish: 'add a lighthouse somewhere' }, { requiredGameplay: true, wish: 'make it night' }]) {
    const { client, calls } = model([V1], 'fast');
    const { input, said } = wish(over);
    await assert.rejects(grantWish(input, { client }), { message: NOT_STARTED });
    assert.equal(calls.n, 0);
    assert.ok(said.includes('Waiting for the test robot...'));
  }
  const { client, calls } = model([]);
  const result = await grantWish(wish({ wish: 'make it night' }).input, { client });
  assert.deepEqual(result.tweaks, { sky: 'night' });
  assert.equal(calls.n, 0);
});

test('a tester that connects during the wait lets the wish go on', async () => {
  const { client, calls } = model([V1]);
  const { input, said } = wish();
  const granted = grantWish(input, { client });
  await until(() => said.includes('Waiting for the test robot...'));
  assert.equal(calls.n, 0);
  const pc = await computer();
  assert.equal((await granted).code, V1);
  assert.deepEqual(pc.jobs().map((j) => j.kind), ['test', 'duo']);
});

test('a test cut off by a drop or a new connection is sent once more, and the wish succeeds', async () => {
  for (const replaced of [false, true]) {
    let second: Promise<Computer> | undefined;
    const first = await computer((_job, pc) => {
      if (!replaced) pc.ws.terminate();
      second ??= sleep(replaced ? 0 : 100).then(() => computer());
    });
    const { client } = model([V1]);
    assert.equal((await grantWish(wish().input, { client })).code, V1);
    const next = await second!;
    assert.equal(first.jobs().length, 1);
    assert.deepEqual(next.jobs().map((j) => j.kind), ['test', 'duo']);
    assert.notEqual(next.jobs()[0]!.id, first.jobs()[0]!.id, 'so a late answer to the old number counts for nothing');
    assert.deepEqual(next.jobs()[0]!.args, first.jobs()[0]!.args);
    next.ws.terminate();
    while (await testerThere(0)) await sleep(10);
  }
});

test('a second drop fails the job', async () => {
  for (const kind of ['test', 'duo'] as const) {
    const first = await computer((_job, pc) => pc.ws.terminate());
    const failed = resting(remote(kind, {}));
    await until(() => first.ws.readyState === WebSocket.CLOSED);
    const second = await computer((_job, pc) => pc.ws.terminate());
    await failed;
    assert.equal(second.jobs().length, 1);
    const third = await computer();
    await sleep(50);
    assert.equal(third.jobs().length, 0);
    third.ws.terminate();
    while (await testerThere(0)) await sleep(10);
  }
});

test('the wait for a job is limited, and drawing and asking neither wait nor repeat', async () => {
  waits.job = 100;
  await resting(remote('test', {}));
  await resting(remote('draw', {}));
  await assert.rejects(remote('ask', {}), { message: 'The Genie is resting. Try again soon.' });

  waits.job = 5000;
  for (const kind of ['draw', 'ask'] as const) {
    for (const replaced of [false, true]) {
      const first = await computer(silent);
      const failed = resting(remote(kind, {}));
      await until(() => first.jobs().length === 1);
      if (!replaced) first.ws.terminate();
      const second = await computer();
      await failed;
      await sleep(50);
      assert.equal(second.jobs().length, 0);
      second.ws.terminate();
      while (await testerThere(0)) await sleep(10);
    }
  }
});

test('an answer counts only for the number the job has now', async () => {
  const first = await computer(silent);
  const answer = remote<{ n: number }>('test', {});
  await until(() => first.jobs().length === 1);
  await computer((job, pc) => { pc.done(first.jobs()[0]!.id, { n: 1 }); pc.done(job.id, { n: 2 }); });
  assert.deepEqual(await answer, { n: 2 });
});

test('cancelling ends the wait at once and leaves nothing behind', async () => {
  waits.job = waits.wish = 60_000;
  const before = timers();
  const stopped = new Error('stopped by the player');
  for (const start of [(s: AbortSignal) => remote('test', {}, s), (s: AbortSignal) => testerThere(60_000, s)]) {
    const cancel = new AbortController();
    const waiting = assert.rejects(start(cancel.signal), (e) => e === stopped);
    cancel.abort(stopped);
    await waiting;
    assert.equal(getEventListeners(cancel.signal, 'abort').length, 0);
  }
  const person = new AbortController();
  const { client, calls } = model([V1]);
  const { input, said } = wish({ signal: person.signal });
  const granted = assert.rejects(grantWish(input, { client }), /cancelled/);
  await until(() => said.includes('Waiting for the test robot...'));
  person.abort();
  await granted;
  assert.equal(calls.n, 0);
  assert.equal(timers(), before);
  const pc = await computer(silent);
  await sleep(50);
  assert.equal(pc.got.length, 0);

  // the computer that has the job is the one told to stop
  const cancel = new AbortController();
  const running = assert.rejects(remote('test', {}, cancel.signal), (e) => e === stopped);
  await until(() => pc.jobs().length === 1);
  const next = await computer(silent);
  await until(() => next.jobs().length === 1);
  cancel.abort(stopped);
  await running;
  await until(() => next.got.some((m) => m.t === 'cancel' && m.id === next.jobs()[0]!.id));
  assert.equal(getEventListeners(cancel.signal, 'abort').length, 0);
});

test('only so many jobs may wait', async () => {
  const cancel = new AbortController();
  const waiting = Array.from({ length: 50 }, () => remote('test', {}, cancel.signal).catch(() => 'stopped'));
  await resting(remote('test', {}));
  cancel.abort();
  assert.equal((await Promise.all(waiting)).length, 50);
  const again = new AbortController();
  const one = assert.rejects(remote('test', {}, again.signal), /aborted/);
  again.abort();
  await one;
});

test('a computer with another engine is not used', async () => {
  const other = await computer(undefined, 'another-engine');
  await until(() => other.ws.readyState === WebSocket.CLOSED);
  assert.equal(await testerThere(0), false);
  waits.wish = 100;
  const { client, calls } = model([V1]);
  await assert.rejects(grantWish(wish().input, { client }), { message: NOT_STARTED });
  assert.equal(calls.n, 0);
});

test('when the tester goes for good the working version is handed over, and no model is asked again', async () => {
  waits.job = 200;
  for (const route of ['deep', 'fast']) {
    let tests = 0;
    await computer((job, pc) => { if (++tests === 1) pc.done(job.id, PASS); else pc.ws.terminate(); });
    const { client, calls } = model([V1, V2, V2], route);
    const result = await grantWish(wish({ wish: `add a lighthouse somewhere ${route}` }).input, { client });
    assert.equal(result.code, V1);
    assert.equal(result.partial, true);
    assert.match(result.summary, /last version that worked/);
    assert.equal(calls.n, 3, 'the route and two turns');
  }
  // with nothing that passed, the wish ends there: the small model does not hand over to the large one
  await computer((_job, pc) => pc.ws.terminate());
  const { client, calls } = model([V1, V2], 'fast');
  await assert.rejects(grantWish(wish({ wish: 'add a lighthouse over there' }).input, { client }), { message: RESTING });
  assert.equal(calls.n, 2);
});
