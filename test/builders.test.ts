// Building together: who may do what, invites that end, keys that die, and two people's edits both kept.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { mergeLayouts } from '../engine/merge.js';
import { startServers } from '../server/app.ts';
import type { GenieModule } from '../server/wish.ts';
import { parseLive } from '../web/src/team.ts';

const root = path.resolve(import.meta.dirname, '..');
// each wish costs the site 25 cents, so a game 50; one that says "wait" goes on until it is stopped
const genie: GenieModule = {
  genieMode: () => 'api',
  plan: async (_goal, _signal, purse) => { purse?.spend(0.05); return ['one', 'two']; },
  async grantWish({ code, wish, purse, signal }) {
    purse?.spend(0.25);
    if (wish === 'wait') await new Promise((_, no) => signal!.addEventListener('abort', () => no(signal!.reason)));
    return { code: `${code}\n// ${wish}`, summary: 'Done' };
  },
};
let tmp: string, s: Awaited<ReturnType<typeof startServers>>;
before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'builders-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => genie, ipConcurrency: 9, ipDailyLimit: 999, writesPerMinute: 10_000, guestsPerMinute: 1000,
    live: { key: 'pk_test_12345678', sdk: 'http://127.0.0.1:9/mp.js', endpoint: 'ws://127.0.0.1:9' } });
});
after(async () => { await s?.close(); await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

async function call(token: string | null, method: string, p: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const guest = async (name: string) => (await call(null, 'POST', 'guest', { name })).body as { token: string; user: { id: string } };
async function team() {
  const [owner, sam, eve] = await Promise.all(['Olive', 'Sam', 'Eve'].map(guest)) as [any, any, any];
  const g = (await call(owner.token, 'POST', 'games', { title: 'Shared' })).body;
  const { invite } = (await call(owner.token, 'POST', `games/${g.id}/builders/invite`)).body;
  assert.equal((await call(sam.token, 'POST', `games/${g.id}/builders`, { invite })).status, 200);
  return { owner: owner.token as string, sam: sam.token as string, eve: eve.token as string, samId: sam.user.id as string, id: g.id as string, invite: invite as string };
}
const tree = (id: string, x: number) => ({ id, what: 'tree', x, z: 0, r: 0, s: 1 });
const zone = (id: string, name: string) => ({ id, name, x: 0, z: 0, radius: 3, does: 'nothing' });

test('two people\'s edits are both kept', () => {
  const base = { added: [tree('a', 1), tree('b', 2), tree('c', 3)], land: [[1, 1, 4, 1], [2, 2, 4, 1]], moved: [{ k: 'tree', f: [5, 0, 5], x: 1, z: 1, r: 0, s: 1 }], spawn: { x: 1, z: 1, r: 0 } };
  const mine = { ...base, added: [tree('a', 10), tree('c', 3), tree('m', 7)], land: [[1, 1, 4, 1], [3, 3, 4, 1]], zones: [zone('z1', 'zone 1')] };
  const theirs = { ...base, added: [tree('a', 1), tree('b', 2), tree('c', 30), tree('t', 8)], land: [[1, 1, 4, 1], [2, 2, 4, 1], [9, 9, 4, 1]], zones: [zone('z2', 'zone 1')], moved: [{ k: 'tree', f: [5, 0, 5], gone: 1 }], spawn: { x: 9, z: 9, r: 0 } };
  const m: any = mergeLayouts(base, mine, theirs);
  assert.deepEqual(Object.fromEntries(m.added.map((a: any) => [a.id, a.x])), { a: 10, c: 30, t: 8, m: 7 }, 'moved, deleted and added on both sides');
  assert.deepEqual(m.land, [[1, 1, 4, 1], [9, 9, 4, 1], [3, 3, 4, 1]]);
  assert.deepEqual(m.zones.map((z: any) => z.name), ['zone 1', 'zone 1 2'], 'a game finds zones by name');
  assert.equal(m.moved[0].gone, 1);
  assert.equal(m.spawn.x, 9);
  assert.deepEqual((mergeLayouts({ added: [tree('a', 1)] }, {}, { added: [tree('a', 5)] }) as any).added[0].x, 5, 'a change outlives a delete');
  assert.deepEqual((mergeLayouts({ added: [tree('a', 1)] }, { added: [tree('a', 5)] }, {}) as any).added[0].x, 5);
  const many = (p: string) => ({ added: Array.from({ length: 200 }, (_, i) => tree(`${p}${i}`, i)) });
  assert.equal(mergeLayouts({}, many('a'), many('b')), null, 'too much together is refused, never cut off');
});

test('a builder may build and nothing else; a stranger may do neither', async () => {
  const t = await team();
  const g = `games/${t.id}`;
  for (const p of [g, `${g}/code`, `${g}/layout`, `${g}/versions`, `${g}/key`, `${g}/builders`, `${g}/builders/news?from=1`]) {
    assert.equal((await call(t.sam, 'GET', p)).status, 200, p);
    assert.equal((await call(t.eve, 'GET', p)).status, 404, `stranger ${p}`);
  }
  const { code } = (await call(t.sam, 'GET', `${g}/code`)).body;
  assert.equal((await call(t.sam, 'PUT', `${g}/code`, { code: `${code}\n// sam`, base: 1 })).body.version, 2);
  assert.equal((await call(t.owner, 'GET', `${g}/versions`)).body.at(-1).by, 'Sam');
  assert.equal((await call(t.sam, 'PUT', `${g}/code`, { code, base: 1 })).status, 409, 'code is never merged');
  assert.equal((await call(t.sam, 'PUT', `${g}/settings`, { tweaks: { speed: 9 } })).status, 200);
  assert.equal((await call(t.sam, 'POST', `${g}/undo`, { version: 2 })).status, 200);
  assert.deepEqual((await call(t.sam, 'GET', 'games?building=1')).body.map((x: any) => x.id), [t.id]);
  for (const [m, p, body] of [
    ['POST', '/publish', {}], ['POST', '/unpublish', {}], ['PATCH', '', { title: 'Mine' }], ['DELETE', ''], ['POST', '/wish', { text: 'x' }], ['POST', '/plan', { text: 'x' }],
    ['GET', '/budget'], ['GET', '/budget/csv'], ['PUT', '/budget', { on: false }], ['POST', '/budget/credits', { amount: '1', ref: 'x' }],
    ['POST', '/budget/deposit', {}], ['GET', '/budget/deposit/x'], ['GET', '/token/owner'], ['PUT', '/token', {}], ['DELETE', '/token'], ['POST', '/launch', {}], ['POST', '/launch/collect', {}],
    ['GET', '/files'], ['GET', '/shares'], ['POST', '/builders/invite'], ['DELETE', '/builders/invite'], ['DELETE', '/builders/owner'],
  ] as [string, string, unknown?][]) assert.equal((await call(t.sam, m, g + p, body)).status, 403, `${m} ${p}`);
  assert.equal((await call(t.sam, 'POST', 'assets/make', { kind: 'model', prompt: 'x', game: t.id })).status, 403, 'nor spend its credits on things');
  const { id: wish } = (await call(t.sam, 'POST', `${g}/wishes`, { text: 'a boss' })).body;
  assert.equal((await call(t.sam, 'POST', `wishes/${wish}/grant`)).status, 403);
  const { key } = (await call(t.sam, 'POST', 'keys', { name: 'bot', scopes: ['edit'] })).body;
  assert.equal((await call(key, 'PUT', `${g}/code`, { code, base: 2 })).status, 403, 'a builder\'s access key does not reach other people\'s games');
  assert.ok(!JSON.stringify((await call(t.owner, 'GET', `${g}/builders`)).body).includes(t.samId), 'no account ids');
  await call(t.owner, 'POST', `${g}/publish`, {});
  assert.deepEqual((await call(t.eve, 'GET', `${g}/builders`)).body, { me: null }, 'a player learns nothing about the team');
  assert.equal((await call(t.eve, 'GET', `${g}/builders/news?from=1`)).status, 403);
});

test('builders wish on the game\'s money, each up to a daily limit the owner sets', async () => {
  const t = await team();
  const g = `games/${t.id}`;
  const wish = async (token: string, text: string) => {
    const res = await fetch(`http://127.0.0.1:${s.port}/api/${g}/wish`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ text }) });
    return { status: res.status, text: await res.text() };
  };
  const seen = async (token: string) => (await call(token, 'GET', `${g}/builders`)).body.wishes;
  const limit = (token: string, wishLimit: unknown) => call(token, 'PUT', `${g}/builders`, { wishLimit }).then((r) => r.status);
  assert.equal(await seen(t.sam), null);
  assert.equal((await wish(t.sam, 'early')).status, 403, 'closed until the owner opens it');
  assert.equal(await limit(t.sam, '5'), 403, 'a builder does not raise their own limit');
  for (const bad of ['', '-1', '0.001', '1001', 5e9, undefined]) assert.equal(await limit(t.owner, bad), 400, String(bad));
  assert.equal(await limit(t.owner, '1.2'), 200);
  assert.equal((await wish(t.sam, 'no budget')).status, 403, 'never on the site\'s own account');
  await call(t.owner, 'POST', `${g}/budget/credits`, { amount: '10', ref: 'credits-1' });
  const { rev } = (await call(t.sam, 'GET', `${g}/builders`)).body;
  await call(t.owner, 'PUT', `${g}/budget`, { on: true, dayLimit: '5', jobLimit: '1' });
  assert.ok((await call(t.sam, 'GET', `${g}/builders/news`)).body.rev > rev, 'open studios hear of it');
  assert.deepEqual(await seen(t.sam), { limit: '1.2', on: true, mine: '0', left: true });
  assert.match((await wish(t.sam, 'a boss')).text, /"done"/);
  assert.equal((await call(t.owner, 'GET', `${g}/versions`)).body.at(-1).by, 'Sam');
  assert.deepEqual((await call(t.sam, 'POST', `${g}/plan`, { text: 'more' })).body.steps, ['one', 'two']);
  assert.equal((await seen(t.sam)).mine, '0.6');
  assert.match((await wish(t.sam, 'a moon')).text, /"done"/);
  const member = (await call(t.sam, 'GET', `${g}/builders`)).body.me;
  assert.deepEqual((await seen(t.owner)).used, { [member]: '1.1' });
  assert.match((await wish(t.sam, 'a lake')).text, /"done"/, 'the last one may use what is left');
  assert.deepEqual([(await seen(t.sam)).mine, (await seen(t.sam)).left], ['1.2', false], 'and is charged no more than that');
  assert.equal((await wish(t.sam, 'a star')).status, 402);
  // leaving and coming back does not start a new day
  assert.equal((await call(t.sam, 'DELETE', `${g}/builders/${member}`)).status, 200);
  assert.equal((await wish(t.sam, 'gone')).status, 404);
  const { invite } = (await call(t.owner, 'POST', `${g}/builders/invite`)).body;
  await call(t.sam, 'POST', `${g}/builders`, { invite });
  assert.equal((await wish(t.sam, 'a star')).status, 402);
  assert.match((await wish(t.owner, 'mine')).text, /"done"/, 'the owner is not held back');
  assert.equal((await call(t.owner, 'GET', `${g}/versions`)).body.at(-1).by, undefined);
  // a builder who is removed in the middle of a wish stops spending, and nothing of it is saved
  await call(t.eve, 'POST', `${g}/builders`, { invite });
  const { draft } = (await call(t.owner, 'GET', g)).body;
  const under = wish(t.eve, 'wait');
  while (!(await call(t.owner, 'GET', `${g}/builders/news`)).body.busy) await new Promise((r) => setTimeout(r, 20));
  await call(t.owner, 'DELETE', `${g}/builders/${(await call(t.eve, 'GET', `${g}/builders`)).body.me}`);
  assert.match((await under).text, /"error"/);
  assert.equal((await call(t.owner, 'GET', g)).body.draft, draft);
  // keys: neither a builder's nor the owner's can move the limit, and a builder's cannot wish here
  const key = async (token: string) => (await call(token, 'POST', 'keys', { name: 'bot', scopes: ['edit', 'wish'] })).body.key as string;
  assert.equal(await limit(await key(t.owner), '9'), 403);
  assert.equal((await wish(await key(t.sam), 'x')).status, 403);
  assert.equal(await limit(t.owner, null), 200);
  assert.equal((await wish(t.sam, 'x')).status, 403);
});

test('where wishes are for named people only, being a builder opens nothing', async () => {
  const t = await team();
  const g = `games/${t.id}`;
  const only = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => genie, wishers: ['somebody'], live: null });
  try {
    await call(t.owner, 'POST', `${g}/budget/credits`, { amount: '10', ref: 'credits-1' });
    await call(t.owner, 'PUT', `${g}/budget`, { on: true, dayLimit: '5', jobLimit: '1' });
    await call(t.owner, 'PUT', `${g}/builders`, { wishLimit: '1' });
    for (const p of ['wish', 'plan']) {
      const res = await fetch(`http://127.0.0.1:${only.port}/api/${g}/${p}`, { method: 'POST', headers: { Authorization: `Bearer ${t.sam}` }, body: JSON.stringify({ text: 'x' }) });
      assert.equal(res.status, 403);
      assert.match(await res.text(), /closed here for now/);
    }
  } finally { await only.close(); }
});

test('removing a builder ends their key, their room and the invite at once', async () => {
  const t = await team();
  const g = `games/${t.id}`;
  const frame = (k: string) => fetch(`http://127.0.0.1:${s.gamePort}/game/${t.id}/draft/game.js?k=${encodeURIComponent(k)}`).then((r) => r.status);
  const { key } = (await call(t.sam, 'GET', `${g}/key`)).body;
  const [exp, mac, member] = key.split('.');
  assert.equal(await frame(key), 200);
  for (const forged of [`${exp}.${mac}`, `${exp}.${mac}.`, `${exp}.${mac}.aaaaaaaaaa`, `${key}.x`]) assert.equal(await frame(forged), 404, forged);
  const before = (await call(t.owner, 'GET', `${g}/builders`)).body;
  assert.match(before.room, /^b-[\w-]{24}$/);
  assert.equal((await call(t.owner, 'DELETE', `${g}/builders/${member}`)).status, 200);
  assert.equal(await frame(key), 404);
  assert.equal((await call(t.sam, 'GET', `${g}/code`)).status, 404);
  assert.equal((await call(t.sam, 'POST', `${g}/builders`, { invite: t.invite })).status, 404, 'the old link is closed too');
  const { invite } = (await call(t.owner, 'POST', `${g}/builders/invite`)).body;
  assert.equal((await call(t.sam, 'POST', `${g}/builders`, { invite })).status, 200);
  assert.equal(await frame(key), 404, 'coming back does not wake an old key');
  const now = (await call(t.owner, 'GET', `${g}/builders`)).body;
  assert.notEqual(now.room, before.room);
  for (const bad of [undefined, 5, '', `${invite}x`]) assert.equal((await call(t.eve, 'POST', `${g}/builders`, { invite: bad })).status, 404);
  assert.equal((await call(t.sam, 'DELETE', `${g}/builders/${now.people[1].id}`)).status, 200, 'a builder can leave');
});

test('arrangements saved at the same moment are merged on the server', async () => {
  const t = await team();
  const p = `games/${t.id}/layout`;
  const saves = await Promise.all(Array.from({ length: 6 }, (_, i) => call(i % 2 ? t.sam : t.owner, 'PUT', p, { layout: { added: [tree(`t${i}`, i)] }, base: 1 })));
  assert.deepEqual(saves.map((r) => r.status), [200, 200, 200, 200, 200, 200].slice(0, saves.length));
  const { layout, version } = (await call(t.owner, 'GET', p)).body;
  assert.equal(layout.added.length, 6);
  const news = (await call(t.sam, 'GET', `games/${t.id}/builders/news?from=1`)).body;
  assert.deepEqual([news.draft, news.sameCode, news.layout.added.length], [version, true, 6]);
  const { code } = (await call(t.owner, 'GET', `games/${t.id}/code`)).body;
  await call(t.owner, 'PUT', `games/${t.id}/code`, { code: `${code}\n// new`, base: version });
  const late = (await call(t.sam, 'PUT', p, { layout: { added: [...layout.added, tree('late', 1)] }, base: version })).body;
  assert.deepEqual([late.sameCode, late.layout.added.length], [false, 7]);
  assert.match((await call(t.owner, 'GET', `games/${t.id}/code`)).body.code, /\/\/ new/, 'the code somebody wrote meanwhile stays');
});

test('the live page can reach its room server and nothing else, and what it says is checked', async () => {
  const res = await fetch(`http://127.0.0.1:${s.gamePort}/live`);
  const csp = res.headers.get('content-security-policy')!;
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src ws:\/\/127\.0\.0\.1:9 http:\/\/127\.0\.0\.1:9;/);
  assert.match(csp, /sandbox allow-scripts$/);
  assert.ok(!(await res.text()).includes('__'));
  assert.equal(parseLive({ type: 'saved' }), null);
  assert.equal(parseLive({ live: 1, type: 'wallet' }), null);
  assert.deepEqual(parseLive({ live: 1, type: 'people', list: [{ member: 'm', at: 'bank', on: 5 }, null, {}] }), { type: 'people', list: [{ member: 'm', at: 'play', on: '' }] });
  assert.equal((parseLive({ live: 1, type: 'say', member: 'm', text: `a\u202e\n${'b'.repeat(999)}` }) as any).text.length, 300);
});
