// Being reachable by strangers: who is let in, who may wish, what a key may use, and moving an account to a new address.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { startServers } from '../server/app.ts';
import { createAuth } from '../server/auth.ts';
import { openLedger } from '../server/ledger.ts';

const root = path.resolve(import.meta.dirname, '..'), SECRET = 'x'.repeat(40);
let tmp: string, s: Awaited<ReturnType<typeof startServers>>;
const wishers: string[] = [];
const genie = { genieMode: () => 'api', plan: async (_: string, __: unknown, p: any) => { p?.spend(0.1); return ['one']; }, grantWish: async ({ code, wish, purse }: any) => { purse?.spend(0.4); return { code: `${code}\n// ${wish}`, summary: 'done' }; } } as any;
const start = (more: object) => startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir: tmp, writesPerMinute: 10_000, guestsPerMinute: 10_000, testCredits: true, requireLoginToWish: false, loadGenie: async () => genie, chain: { networks: [] } as any, ...more });
const front = (ip = '1.2.3.4') => ({ 'x-genie-proxy': SECRET, 'x-genie-ip': ip });
async function call(port: number, p: string, o: { token?: string; body?: unknown; method?: string; headers?: Record<string, string> } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { method: o.method ?? (o.body ? 'POST' : 'GET'), redirect: 'manual', headers: { ...o.headers, ...(o.token && { Authorization: `Bearer ${o.token}` }) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const text = await res.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, text, json, to: res.headers.get('location') };
}
before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'online-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  delete process.env.TEMPLATES_DIR;
  const auth = await createAuth({ dataDir: process.env.DATA_DIR });
  wishers.push('g_theowner00');
  s = await start({ proxySecret: SECRET, wishers, appOrigin: 'https://app.example', gameOrigin: 'https://games.example' });
  owner = auth.issue({ id: 'g_theowner00', name: 'Owner' }).token;
  link = auth.moveCode({ id: 'g_theowner00', name: 'Owner' });
});
let owner: string, link: string;
after(async () => { await s?.close(); await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

test('only the program in front is let in, and it says who is asking', async () => {
  for (const headers of [{}, { 'x-genie-proxy': 'y'.repeat(40), 'x-genie-ip': '1.1.1.1' }, { 'x-genie-proxy': SECRET }] as Record<string, string>[]) {
    for (const port of [s.port, s.gamePort]) {
      const r = await call(port, '/api/games', { headers });
      assert.deepEqual([r.status, r.to, r.text], [302, 'https://app.example', '']);
    }
  }
  assert.equal((await call(s.port, '/api/games', { headers: front() })).status, 200);
  const socket = (headers: Record<string, string>) => new Promise<string>((r) => { const w = new WebSocket(`ws://127.0.0.1:${s.port}/ws?game=aaaaaaaaaa`, { headers }); w.on('error', (e) => r(e.message)); w.on('open', () => { w.close(); r('open'); }); });
  assert.match(await socket({}), /hang up|ECONNRESET/);
  assert.doesNotMatch(await socket(front()), /hang up|ECONNRESET/);
  await assert.rejects(start({ proxySecret: 'short' }), /too short/);
});

test('limits count each visitor, not the program in front', async () => {
  const t = await start({ proxySecret: SECRET, guestsPerMinute: 2 });
  try {
    const guest = (ip: string) => call(t.port, '/api/guest', { body: { name: 'x' }, headers: { ...front(ip), 'x-forwarded-for': '9.9.9.9' } });
    assert.deepEqual([(await guest('1.1.1.1')).status, (await guest('1.1.1.1')).status, (await guest('1.1.1.1')).status, (await guest('2.2.2.2')).status], [200, 200, 429, 200]);
  } finally { await t.close(); }
});

test('only the people on the list can use the genie; everybody else can build by hand', async () => {
  const visitor = (await call(s.port, '/api/guest', { body: { name: 'V' }, headers: front() })).json.token;
  const id = (await call(s.port, '/api/games', { body: { title: 'V' }, token: visitor, headers: front() })).json.id;
  for (const [p, body] of [[`games/${id}/wish`, { text: 'hi' }], [`games/${id}/plan`, { text: 'hi' }], ['assets/make', { kind: 'picture', prompt: 'x' }]] as const) {
    const r = await call(s.port, `/api/${p}`, { body, token: visitor, headers: front() });
    assert.equal(r.status, 403, p); assert.match(r.text, /Wishes are closed/);
  }
  const key = (await call(s.port, '/api/keys', { body: { scopes: ['wish'] }, token: visitor, headers: front() })).json.key;
  assert.equal((await call(s.port, `/api/games/${id}/wish`, { body: { text: 'hi' }, token: key, headers: front() })).status, 403, 'nor with a key');
  const mode = async (token?: string) => (await call(s.port, '/api/config', { token, headers: front() })).json.genie;
  assert.deepEqual([await mode(), await mode('nonsense'), await mode(visitor), await mode(owner)], ['off', 'off', 'off', 'api']);
  const mine = (await call(s.port, '/api/games', { body: { title: 'O' }, token: owner, headers: front() })).json.id;
  assert.match((await call(s.port, `/api/games/${mine}/wish`, { body: { text: 'hi' }, token: owner, headers: front() })).text, /"type":"done"/);
});

test('a wish comes through the relay bit by bit, and ends when the visitor leaves', async () => {
  const mine = (await call(s.port, '/api/games', { body: { title: 'R' }, token: owner, headers: front() })).json.id;
  const relay = (path: string, token: string, seen?: (w: WebSocket, chunk: string) => void) => new Promise<string[]>((r) => {
    const got: string[] = [], w = new WebSocket(`ws://127.0.0.1:${s.port}/relay`, { headers: front() });
    w.on('open', () => w.send(JSON.stringify({ path, headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ text: 'slow one' }) })));
    w.on('message', (d) => { const chunk = String(d); got.push(chunk); seen?.(w, chunk); });
    w.on('close', (c) => r([...got, `closed ${c}`]));
  });
  let left = false;
  const usual = genie.grantWish;
  genie.grantWish = async ({ code, signal, onEvent }: any) => {
    onEvent({ type: 'status', text: 'first' });
    await new Promise<void>((ok, no) => { setTimeout(ok, 300); signal.addEventListener('abort', () => { left = true; no(new Error('left')); }); });
    return { code, summary: 'done' };
  };
  try {
    const got = await relay(`/api/games/${mine}/wish`, owner);
    assert.equal(JSON.parse(got[0]!).status, 200);
    assert.match(got[1]!, /first/); assert.doesNotMatch(got[1]!, /"done"/); assert.match(got.at(-2)!, /"type":"done"/); assert.equal(got.at(-1), 'closed 1000');
    // Wait until the provider has started. A disconnect before this point now
    // correctly cancels context loading without ever starting a provider call.
    await relay(`/api/games/${mine}/wish`, owner, (w, chunk) => { if (chunk.includes('"text":"first"')) w.close(); });
    for (let i = 0; i < 40 && !left; i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(left);
    assert.deepEqual(await relay('/api/keys', owner), ['closed 1008']);
    assert.equal(JSON.parse((await relay(`/api/games/${mine}/wish`, 'nobody'))[0]!).status, 401);
  } finally { genie.grantWish = usual; }
});

test('an account moves with a link that works once', async () => {
  const move = (code: unknown) => call(s.port, '/api/move', { body: { code }, headers: front() });
  for (const bad of [undefined, '', 'a.b', `${link}x`, `${link}.x`, owner]) assert.equal((await move(bad)).status, 403);
  const r = await move(link);
  assert.deepEqual(r.json.user, { id: 'g_theowner00', name: 'Owner' });
  assert.equal((await call(s.port, '/api/games?mine=1', { token: r.json.token, headers: front() })).status, 200);
  assert.equal((await move(link)).status, 403);
  assert.equal((await call(s.port, '/api/games?mine=1', { token: link, headers: front() })).status, 401, 'the link itself is not a sign-in');
});

test('an old address only hands an account over to the new one', async () => {
  const old = 'https://old.example', t = await start({ appOrigin: 'https://app.example', gameOrigin: 'https://games.example', oldOrigins: [old] });
  try {
    const { token, user } = (await call(t.port, '/api/guest', { body: { name: 'Ann' } })).json;
    const from = (p: string, origin: string, body: unknown, tok?: string) => call(t.port, p, { body, token: tok, headers: { origin } });
    const config = (await call(t.port, '/api/config')).json;
    assert.deepEqual([config.appOrigin, config.oldOrigins], ['https://app.example', [old]]);
    assert.equal((await from('/api/games', old, { title: 'G' }, token)).status, 403, 'nothing else works from there');
    assert.equal((await from('/api/move/code', 'https://evil.example', {}, token)).status, 403);
    assert.equal((await from('/api/move/code', old, {})).status, 401);
    const { code } = (await from('/api/move/code', old, {}, token)).json;
    assert.deepEqual((await from('/api/move', 'https://app.example', { code })).json.user, { id: user.id, name: user.name });
  } finally { await t.close(); }
});

test('a key has a daily limit over all games of its owner', async () => {
  const t = await start({ markup: 1 });
  try {
    const ann = (await call(t.port, '/api/guest', { body: { name: 'Ann' } })).json.token;
    const game = async () => {
      const id = (await call(t.port, '/api/games', { body: { title: 'G' }, token: ann })).json.id;
      await call(t.port, `/api/games/${id}/budget`, { method: 'PUT', body: { on: true, dayLimit: '20', jobLimit: '1' }, token: ann });
      const r = await call(t.port, `/api/games/${id}/budget/credits`, { body: { amount: '10', ref: `credit-${id}` }, token: ann });
      assert.equal(r.status, 200, r.text);
      return id as string;
    };
    const [a, b] = [await game(), await game()];
    const wish = (id: string, token: string) => call(t.port, `/api/games/${id}/wish`, { body: { text: 'hi' }, token });
    const made = await call(t.port, '/api/keys', { body: { name: 'bot', scopes: ['wish'], dayLimit: '0.8' }, token: ann });
    assert.equal(made.json.dayLimit, '0.8');
    assert.match((await wish(a, made.json.key)).text, /"done"/);
    assert.match((await wish(b, made.json.key)).text, /"done"/);
    const no = await wish(a, made.json.key);
    assert.equal(no.status, 402); assert.match(no.text, /Today.s limit for the key \\"bot\\" is used up/);
    assert.match((await wish(a, ann)).text, /"done"/, 'the owner goes on');
    const other = (await call(t.port, '/api/keys', { body: { scopes: ['wish'] }, token: ann })).json;
    assert.equal(other.dayLimit, '2');
    assert.match((await wish(a, other.key)).text, /"done"/, 'and so does another key');
    assert.deepEqual((await call(t.port, '/api/keys', { token: ann })).json.map((k: any) => k.usedToday).sort(), ['0.4', '0.8']);
    const lines = (await call(t.port, `/api/games/${b}/budget`, { token: ann })).text;
    assert.match(lines, /wish: hi \(the key \\"bot\\"\)/);
    for (const dayLimit of ['0', '-1', '1001', 'x']) assert.equal((await call(t.port, '/api/keys', { body: { scopes: ['wish'], dayLimit }, token: ann })).status, 400, dayLimit);
  } finally { await t.close(); }
});

test('work at the same moment cannot pass the limit together, and unused money comes back', () => {
  const l = openLedger({ file: ':memory:', testCredits: true, markup: 1 });
  for (const g of ['a', 'b']) { l.setRules(g, { on: true, dayLimit: '20', jobLimit: '1' }); l.credit(g, '10', `credit-${g}xx`); }
  const by = { id: 'key:1', name: 'It', day: 1_500_000 };
  const one = l.hold('a', 'wish', 'x', undefined, by)!, two = l.hold('b', 'wish', 'x', undefined, by)!;
  assert.equal(l.usedBy('key:1'), '1.5');
  assert.throws(() => l.hold('a', 'wish', 'x', undefined, by), /Today.s limit for It is used up/);
  one.spend(0.2); one.end(); two.spend(9); assert.ok(two.empty()); two.end();
  assert.equal(l.usedBy('key:1'), '0.7', 'the second one held only what was left');
  l.close();
});

test('the program that uses the developer\'s own account stays off in public, unless one person alone may wish', async () => {
  const { genieMode } = await import('../genie/index.ts');
  const names = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_PROFILE', 'GENIE_LOCAL_CLI', 'HOST', 'APP_ORIGIN', 'GENIE_WISHERS'], old = names.map((n) => process.env[n]);
  const mode = (o: Record<string, string>) => { for (const n of names) delete process.env[n]; Object.assign(process.env, { GENIE_LOCAL_CLI: '1', APP_ORIGIN: 'https://app.example', ...o }); return genieMode(); };
  try {
    assert.deepEqual([mode({}), mode({ GENIE_WISHERS: ' , ' }), mode({ GENIE_WISHERS: 'a,b' }), mode({ GENIE_WISHERS: 'a', HOST: '0.0.0.0' }), mode({ GENIE_WISHERS: 'a' })], ['off', 'off', 'off', 'off', 'claude-cli']);
  } finally { names.forEach((n, i) => { if (old[i] === undefined) delete process.env[n]; else process.env[n] = old[i]; }); }
});
