import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runApiWish } from '../genie/api.ts';
import { cacheKey, recall, remember } from '../genie/cache.ts';
import type { Meter, Usage } from '../genie/metrics.ts';
import { acquireTestSlot } from '../genie/test-game.ts';
import type { WishInput } from '../genie/types.ts';
import type { Ledger } from '../server/ledger.ts';
import type { Game } from '../server/store.ts';
import { createWisher } from '../server/wish.ts';

const wish: WishInput = { gameId: 'a', code: 'export default { title: "old" };', wish: 'one wish', history: [], owner: 'one', onEvent() {} };

test('cache isolates owners and incorporates their saved add-on content', async () => {
  const addon = { name: 'race', title: 'Race', block: 'one' };
  const key = await cacheKey(wish, [addon]);
  assert.equal(await cacheKey({ ...wish, gameId: 'b' }, [addon]), key);
  assert.notEqual(await cacheKey({ ...wish, owner: 'two' }, [addon]), key);
  assert.notEqual(await cacheKey(wish, [{ ...addon, block: 'two' }]), key);
});

test('cache marks are atomic and survive simultaneous re-generation', async (t) => {
  const old = process.env.DATA_DIR;
  const dir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'genie-cache-audit-'));
  t.after(async () => { if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old; await rm(dir, { recursive: true, force: true }); });
  const key = await cacheKey(wish);
  const first = { code: 'first', summary: 'done' };
  await remember(key, 'a', first);
  const same = await Promise.all(Array.from({ length: 8 }, () => recall(key, 'b')));
  assert.equal(same.filter(Boolean).length, 1, 'only one caller can claim this result');
  await Promise.all(['c', 'd', 'e', 'f'].map((game) => recall(key, game)));
  await Promise.all([remember(key, 'z', { code: 'second', summary: 'done' }), remember(key, 'y', first)]);
  for (const game of ['a', 'b', 'c', 'd', 'e', 'f', 'z', 'y']) assert.equal(await recall(key, game), null);
  assert.ok(await recall(key, 'fresh'));
});

test('partial stream usage is metered once, even when the call fails and is retried', async () => {
  const usage: Partial<Usage>[] = [];
  const biller = {
    time: (_kind: string, work: () => Promise<unknown>) => work(),
    use: (u: Partial<Usage>) => usage.push(u),
  } as unknown as Meter;
  let calls = 0;
  const client = {
    messages: {
      stream() {
        calls++;
        const handlers = new Map<string, (event: any) => void>();
        return {
          on(name: string, fn: (event: any) => void) { handlers.set(name, fn); },
          async finalMessage() {
            const report = handlers.get('streamEvent')!;
            report({ type: 'message_start', message: { usage: { input_tokens: 100, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 1 } } });
            report({ type: 'message_delta', usage: { output_tokens: 4 } });
            if (calls === 1) throw new Error('dropped connection');
            if (calls === 2) {
              return {
                stop_reason: 'tool_use',
                content: [{ type: 'tool_use', name: 'write_game', id: 'tool', input: { code: 'export default { title: "new" };' } }],
                usage: { input_tokens: 100, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 7 },
              };
            }
            return { stop_reason: 'end_turn', content: [], usage: { input_tokens: 110, cache_creation_input_tokens: 10, cache_read_input_tokens: 20, output_tokens: 8 } };
          },
        };
      },
    },
  } as any;
  const result = await runApiWish(wish, { client, test: async () => ({ ok: true, errors: [] }), meter: biller });
  assert.match(result.code, /new/);
  assert.deepEqual(usage, [
    { input: 110, output: 4, cacheRead: 20 },
    { input: 110, output: 7, cacheRead: 20 },
    { input: 120, output: 8, cacheRead: 20 },
  ]);
});

test('an aborted model reply cannot run a test or return game code', async () => {
  const controller = new AbortController();
  const client = {
    messages: {
      stream: () => ({
        on() {},
        async finalMessage() {
          controller.abort();
          return { stop_reason: 'tool_use', content: [
            { type: 'tool_use', name: 'write_game', id: 'write', input: { code: 'export default { title: "new" };' } },
            { type: 'tool_use', name: 'test_game', id: 'test', input: {} },
          ] };
        },
      }),
    },
  } as any;
  await assert.rejects(runApiWish({ ...wish, signal: controller.signal }, {
    client, test: async () => assert.fail('must not run the canceled test'),
  }), { name: 'AbortError' });
});

test('a canceled browser queue waiter leaves immediately without stealing a slot', async () => {
  const first = await acquireTestSlot();
  const second = await acquireTestSlot();
  try {
    const cancel = new AbortController();
    const queued = acquireTestSlot(cancel.signal);
    const rejected = assert.rejects(queued, { name: 'AbortError' });
    cancel.abort();
    await rejected;
    const following = acquireTestSlot(AbortSignal.timeout(1000));
    first();
    const release = await following;
    release();
  } finally {
    first();
    second();
  }
});

test('paid plans share wish concurrency limits and can be interrupted', async (t) => {
  const old = process.env.DATA_DIR;
  const dir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'genie-plan-audit-'));
  t.after(async () => { if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old; await rm(dir, { recursive: true, force: true }); });
  const user = { id: 'u', name: 'user' };
  const game = { id: 'a', ownerId: user.id, title: 'game', createdAt: 0, draft: 1, live: null } satisfies Game;
  let started!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  let complete!: (steps: string[]) => void;
  const blocked = new Promise<string[]>((resolve) => { complete = resolve; });
  const wisher = createWisher(async () => ({
    genieMode: () => 'api', grantWish: async () => assert.fail('no model call'),
    plan: async (text) => { if (text === 'blocked') { started(); return blocked; } return ['done']; },
  }), { perUser: 20, perIp: 20, overall: 20, concurrency: 2, ipConcurrency: 1, timeoutMs: 2000 }, {
    hold: () => null,
  } as unknown as Ledger);
  const job = wisher.plan('127.0.0.1', user, game, 'blocked');
  try {
    await entered;
    assert.equal(wisher.isRunning(game.id), true);
    await assert.rejects(wisher.plan('127.0.0.2', user, game, 'duplicate'), /already working/);
    await assert.rejects(wisher.plan('127.0.0.1', user, { ...game, id: 'b' }, 'second'), /One wish at a time/);
    const stopped = assert.rejects(job, /aborted/i);
    wisher.abortAll();
    await stopped;
    assert.equal(wisher.isRunning(game.id), false);
    assert.deepEqual(await wisher.plan('127.0.0.1', user, game, 'retry'), ['done']);
  } finally {
    complete(['late']);
    await job.catch(() => {});
  }
});
