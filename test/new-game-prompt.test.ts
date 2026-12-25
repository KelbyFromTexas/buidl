import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cacheKey } from '../genie/cache.ts';
import { gameSource } from '../genie/code.ts';
import { MAX_CONTEXT_CHARS, MAX_WISH_CHARS, wishPrompt } from '../genie/prompt.ts';
import { startServers } from '../server/app.ts';
import type { GenieModule } from '../server/wish.ts';

const STARTER = "export default { title: 'Stars', setup() {}, update() {} };\n";
const BLOCK = /<new_game>[\s\S]*brand new game[\s\S]*<\/new_game>\n\n<wish>/;
const prompt = (o: { code?: string; starterCode?: string; wish?: string }) =>
  wishPrompt({ code: STARTER, wish: 'a fishing game', history: [], ...o });

test('only an untouched starter is called a stand-in', () => {
  assert.match(prompt({ starterCode: STARTER }), BLOCK);
  // a second look or a repair shows changed code
  assert.doesNotMatch(prompt({ starterCode: STARTER, code: STARTER + '// changed\n' }), /<new_game>/);
  assert.doesNotMatch(prompt({}), /<new_game>/);
});

test('the starting worlds reach the model unchanged, so they match themselves', async () => {
  for (const name of ['blank', 'colossus', 'field']) {
    const code = await readFile(path.join(import.meta.dirname, '..', 'games-templates', name, 'game.js'), 'utf8');
    assert.equal(gameSource(code).code, code, name);
  }
});

test('attached context survives long words, and is closed when it must be cut', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `const line${i} = ${i}; // ${'x'.repeat(60)}`).join('\n');
  const context = `\n\n<creator_context>\nConstraints: keep the controls\nCode lines 1–40:\n${lines}\n</creator_context>`;
  const words = 'w'.repeat(MAX_WISH_CHARS);
  assert.ok(prompt({ wish: words + context }).includes(`<wish>\n${words}${context}\n</wish>`));
  assert.ok(prompt({ wish: words + 'DROPPED' + context }).includes(`<wish>\n${words}${context}\n</wish>`));

  const long = prompt({ wish: `hi\n\n<creator_context>\n${'c'.repeat(20_000)}\n</creator_context>` });
  const inside = long.slice(long.indexOf('<wish>\nhi') + '<wish>\nhi'.length, long.indexOf('\n</wish>'));
  assert.equal(inside.length, MAX_CONTEXT_CHARS);
  assert.ok(inside.endsWith('c\n</creator_context>'));

  assert.ok(prompt({ wish: words + 'DROPPED' }).includes(`<wish>\n${words}\n</wish>`));
});

test('a new game does not reuse an answer made as a change to the starter', async () => {
  const o = { gameId: 'g', code: STARTER, wish: 'a fishing game', history: [], onEvent() {} };
  assert.notEqual(await cacheKey(o), await cacheKey({ ...o, starterCode: STARTER }));
});

test('the wish API passes the starter only for a described new game that is still untouched', { timeout: 20_000 }, async (t) => {
  const old = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-new-game-'));
  process.env.DATA_DIR = dir;
  const seen: { code: string; starterCode?: string }[] = [];
  const fake: GenieModule = {
    genieMode: () => 'api',
    async grantWish(o) { seen.push(o); return { code: o.code + '\n// wished', summary: 'done' }; },
  };
  const server = await startServers({ host: '127.0.0.1', port: 0, gamePort: 0, loadGenie: async () => fake, writesPerMinute: 5000, readsPerMinute: 5000, guestsPerMinute: 5000, dailyLimit: 100, ipDailyLimit: 100, globalDailyLimit: 100 });
  t.after(async () => {
    await server.close();
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  const call = (p: string, token?: string, body?: unknown) => fetch(`http://127.0.0.1:${server.port}/api/${p}`, {
    method: body === undefined ? 'GET' : 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const token = (await (await call('guest', undefined, { name: 'Maker' })).json()).token;
  const create = async (extra: object) => (await (await call('games', token, { title: 'New game fixture', ...extra })).json()).id as string;
  async function wish(id: string, base: number, intent?: 'new-game') {
    const res = await call(`games/${id}/wish`, token, { text: 'a fishing game', base, review: false, runId: randomUUID(), context: [], constraints: '', ...(intent ? { intent } : {}) });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /"type":"done"/);
    return seen.at(-1)!;
  }

  const fresh = await create({ template: 'blank' });
  const stored = (await (await call(`games/${fresh}/code`, token)).json()).code;
  assert.equal((await wish(fresh, 1, 'new-game')).starterCode, stored);
  assert.equal((await wish(fresh, 2, 'new-game')).starterCode, undefined);
  const remix = (await (await call(`games/${fresh}/remix`, token, {})).json()).id as string;
  assert.equal((await wish(remix, 1, 'new-game')).starterCode, undefined);
  const ordinary = await create({ template: 'blank' });
  assert.equal((await wish(ordinary, 1)).starterCode, undefined);
});
