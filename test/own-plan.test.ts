// The owner's wallet account is answered on their own Claude plan, through their PC; everybody else is not, ever.
// A local socket plays the PC and a local page plays OpenRouter, so both can be counted. No model is called.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import * as k from '@solana/kit';
import WebSocket from 'ws';
import { drawPicture, forge, genieMode, grantWish, plan } from '../genie/index.ts';
import { spentToday } from '../genie/metrics.ts';
import { engineDigest, pack, startRemote, unpack } from '../genie/remote.ts';
import { deploymentPolicy, startServers } from '../server/app.ts';
import type { GenieModule } from '../server/wish.ts';
import { png } from './glb.ts';

const KEY = 'a-made-up-key-for-this-test-only-0123456789', OWNER = 'w_owner1';
const BASE = 'export default {title:"base",setup(){},update(){}};';
const env = { ...process.env }, signal = new AbortController().signal;
let dir = '', bought = 0, asked: any[] = [], answer = '["one","two"]';
let router: ReturnType<typeof createServer>, link: Awaited<ReturnType<typeof startRemote>>, pc: WebSocket;

before(async () => {
  const scratch = path.join(import.meta.dirname, '..', 'data', 'scratch');
  await mkdir(scratch, { recursive: true });
  dir = await mkdtemp(path.join(scratch, 'own-plan-'));
  router = createServer((_, res) => { bought++; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', content: [{ type: 'text', text: '["paid"]' }], usage: { input_tokens: 1000, output_tokens: 1000 } })); }).listen(0, '127.0.0.1');
  await once(router, 'listening');
  for (const n of ['GENIE_X402', 'GENIE_MODEL', 'GENIE_WISHERS', 'TEMPLATES_DIR']) delete process.env[n];
  Object.assign(process.env, { DATA_DIR: dir, GENIE_OPENROUTER_KEY: 'made-up', GENIE_OPENROUTER_URL: `http://127.0.0.1:${(router.address() as any).port}`, GENIE_SUBSCRIPTION_USER: OWNER });
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as any).port;
  await new Promise((r) => probe.close(r));
  link = await startRemote(KEY, port);
  pc = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { authorization: `Bearer ${KEY}`, 'x-engine': await engineDigest() } });
  pc.on('message', (data) => {
    const m = unpack(String(data));
    if (m.t !== 'job') return;
    if (m.kind === 'ask') asked.push(m.args);
    const value = m.kind === 'ask' ? { text: answer, used: { input: 1e6, output: 1e6, cacheRead: 0 } } : m.kind === 'draw' ? png(8, 8) : { ok: true, errors: [], players: 2, messages: {} };
    pc.send(pack({ t: 'done', id: m.id, value }));
  });
  await once(pc, 'open');
});
after(async () => {
  pc.terminate(); await link.close(); router.closeAllConnections(); router.close();
  for (const n of Object.keys(process.env)) if (!(n in env)) delete process.env[n];
  Object.assign(process.env, env);
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});
beforeEach(() => { bought = 0; asked = []; answer = '["one","two"]'; });

test('only the named account is on the plan, and the setting must be one wallet account', () => {
  assert.deepEqual([genieMode(OWNER), genieMode('w_other'), genieMode('w_owner'), genieMode(''), genieMode()], ['subscription', 'api', 'api', 'api', 'api']);
  process.env.GENIE_SUBSCRIPTION_USER = '';
  assert.deepEqual([genieMode(''), genieMode(OWNER)], ['api', 'api']);
  process.env.GENIE_SUBSCRIPTION_USER = OWNER;
  for (const bad of ['w_a,w_b', 'g_guest', '*', 'did:privy:x']) assert.throws(() => deploymentPolicy({}, { GENIE_SUBSCRIPTION_USER: bad }), /one wallet account/, bad);
  assert.throws(() => deploymentPolicy({}, { GENIE_SUBSCRIPTION_USER: OWNER }), /configured remote tester/);
  const policy = deploymentPolicy({}, { GENIE_SUBSCRIPTION_USER: OWNER, TESTER_KEY: KEY });
  assert.equal(policy.protectedDeployment, true);
  assert.equal(policy.requireLoginToWish, true);
  assert.equal(policy.testCredits, false);
  assert.throws(() => deploymentPolicy({}, { GENIE_SUBSCRIPTION_USER: OWNER, TESTER_KEY: KEY, TEST_CREDITS: '1' }), /TEST_CREDITS/);
  assert.throws(() => deploymentPolicy({}, { GENIE_SUBSCRIPTION_USER: OWNER, TESTER_KEY: KEY, GENIE_REQUIRE_LOGIN: '0' }), /GENIE_REQUIRE_LOGIN/);
  assert.throws(() => deploymentPolicy({}, { GENIE_SUBSCRIPTION_USER: OWNER, GENIE_LOCAL_CLI: '1' }), /configured remote tester/);
  assert.equal(deploymentPolicy({}, { GENIE_SUBSCRIPTION_USER: OWNER, GENIE_LOCAL_CLI: '1', GENIE_SUBSCRIPTION_LOCAL_CLI: '1' }).protectedDeployment, true);
  const paidKey = process.env.GENIE_OPENROUTER_KEY, local = process.env.GENIE_LOCAL_CLI;
  delete process.env.GENIE_OPENROUTER_KEY; process.env.GENIE_LOCAL_CLI = '1';
  try {
    assert.equal(genieMode(OWNER), 'subscription');
    assert.equal(genieMode('w_other'), 'off');
    assert.equal(genieMode(), 'off');
  } finally { process.env.GENIE_OPENROUTER_KEY = paidKey!; if (local === undefined) delete process.env.GENIE_LOCAL_CLI; else process.env.GENIE_LOCAL_CLI = local; }
});

test('plans, drawings and Forge work go to the plan for the owner and to the paid key for others', async () => {
  process.env.GENIE_DAILY_BUDGET_USD = '0'; // the site's money for today is gone: that is not the owner's concern
  try {
    assert.deepEqual(await plan('a race', signal, undefined, OWNER), ['one', 'two']);
    answer = '<svg viewBox="0 0 512 512"></svg>';
    await drawPicture('subscription', 'a tree', signal);
    answer = '{}';
    const pictures = [{ data: png(8, 8), type: 'image/jpeg' as const }, { data: png(4, 4), type: 'image/png' as const }];
    await forge('subscription', 'sculpt', { prompt: 'this', pictures }, signal).catch(() => {}); // the made-up answer is no model
    assert.deepEqual(asked[2].pictures, pictures, 'pictures arrive whole');
    assert.equal(bought, 0);
    await assert.rejects(plan('a race', signal, undefined, 'w_other'), /budget/);
  } finally { delete process.env.GENIE_DAILY_BUDGET_USD; }
  assert.equal(await spentToday(), 0);
  const before = asked.length;
  await plan('a race', signal, undefined, 'w_other');
  assert.deepEqual([bought, asked.length], [1, before]);
});

test('a whole wish of the owner is built on the plan and leaves the purse alone', async () => {
  answer = `Done.\n\`\`\`js\n${BASE.replace('base', 'lighthouse')}\n\`\`\``;
  const said: string[] = [];
  const purse = { spend() { throw new Error('charged'); }, empty: () => true, left: () => 0, end() {} } as any;
  const r = await grantWish({ gameId: 'g1', owner: OWNER, code: BASE, wish: 'Put a big friendly lighthouse on a hill, with a winding path up to it.', history: [], purse, onEvent: (e: any) => { if (e.text) said.push(e.text); } });
  assert.match(r.code, /lighthouse/);
  assert.ok(asked.length > 0 && said.some((s) => /your own Claude plan/.test(s)));
  assert.equal(bought, 0);
});

test('with the PC away the owner is told so, and the paid key is still not used', async () => {
  const gone = once(pc, 'close');
  await link.close(); await gone;
  const probe = createServer().listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = (probe.address() as any).port; await new Promise((r) => probe.close(r));
  link = await startRemote(KEY, port); // nobody connects
  await assert.rejects(plan('a race', signal, undefined, OWNER), /resting/);
  assert.equal(bought, 0);
});

test('without a configured remote the plan cannot invoke the local CLI or paid key', async () => {
  await link.close();
  const old = process.env.GENIE_CLI_PATH, local = process.env.GENIE_SUBSCRIPTION_LOCAL_CLI;
  process.env.GENIE_CLI_PATH = '/no-such-cli';
  delete process.env.GENIE_SUBSCRIPTION_LOCAL_CLI;
  try {
    await assert.rejects(plan('a race', signal, undefined, OWNER), /resting/);
    await assert.rejects(drawPicture('subscription', 'a tree', signal), /resting/);
    assert.equal(bought, 0);
  } finally {
    if (old === undefined) delete process.env.GENIE_CLI_PATH; else process.env.GENIE_CLI_PATH = old;
    if (local === undefined) delete process.env.GENIE_SUBSCRIPTION_LOCAL_CLI; else process.env.GENIE_SUBSCRIPTION_LOCAL_CLI = local;
  }
});

test('the server decides by the proven wallet account, and takes no budget for it', async () => {
  const seen: unknown[] = [];
  let mine = '', paidAvailable = true;
  const genie = {
    genieMode: (u?: string) => (u && u === mine ? 'subscription' : paidAvailable ? 'api' : 'off'),
    async grantWish({ code, owner, purse }: any) { seen.push(['wish', owner === mine, !!purse]); return { code: `${code}\n// x`, summary: 'done' }; },
    plan: async (_: string, __: unknown, purse: any, user: string) => { seen.push(['plan', user === mine, !!purse]); return ['one']; },
    drawPicture: async (mode: string, _: string, __: unknown, purse: any) => { seen.push(['draw', mode, !!purse]); return png(8, 8); },
    makeEffect: async () => png(8, 8),
  } as unknown as GenieModule;
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', writesPerMinute: 10_000, testCredits: true, requireLoginToWish: true, loadGenie: async () => genie, chain: { networks: [] } });
  const api = async (p: string, token = '', body?: unknown) => {
    const res = await fetch(`${s.appOrigin}/api/${p}`, { method: body ? 'POST' : 'GET', headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
    const text = await res.text();
    try { return { status: res.status, text, json: JSON.parse(text) }; } catch { return { status: res.status, text, json: null }; }
  };
  const enter = async () => {
    const w = await k.generateKeyPairSigner(), q = (await api('wallets/ask', '', { address: w.address })).json;
    const signature = Buffer.from(await k.signBytes(w.keyPair.privateKey, new TextEncoder().encode(q.text))).toString('base64');
    return (await api('wallets/prove', '', { nonce: q.nonce, signature })).json;
  };
  try {
    const own = await enter(), other = await enter();
    mine = own.user.id;
    process.env.GENIE_SUBSCRIPTION_USER = mine;
    assert.match(mine, /^w_/);
    for (const who of [own, other]) {
      const id = (await api('games', who.token, { title: 'a game' })).json.id;
      assert.equal((await api(`games/${id}/budget/credits`, who.token, { amount: '50', ref: 'reference-1' })).status, 200);
      const on = await fetch(`${s.appOrigin}/api/games/${id}/budget`, { method: 'PUT', headers: { authorization: `Bearer ${who.token}` }, body: JSON.stringify({ on: true, dayLimit: '10', jobLimit: '2' }) });
      assert.equal(on.status, 200, await on.text());
      assert.match((await api(`games/${id}/wish`, who.token, { text: 'more trees' })).text, /"type":"done"/);
      assert.equal((await api(`games/${id}/plan`, who.token, { text: 'a race' })).status, 200);
      assert.equal((await api('assets/make', who.token, { kind: 'picture', prompt: 'a tree', game: id })).status, 200);
      for (let i = 0; i < 100 && seen.length % 3; i++) await new Promise((r) => setTimeout(r, 20));
      const key = (await api('keys', who.token, { name: 'Automation key', scopes: ['wish'], dayLimit: '1' })).json.key;
      assert.equal(typeof key, 'string');
      if (who === own) {
        assert.equal((await api(`games/${id}/wish`, key, { text: 'more trees' })).status, 403);
        assert.equal((await api(`games/${id}/plan`, key, { text: 'a race' })).status, 403);
      } else {
        assert.match((await api(`games/${id}/wish`, key, { text: 'more trees' })).text, /"type":"done"/);
        assert.equal((await api(`games/${id}/plan`, key, { text: 'a race' })).status, 200);
      }
    }
    assert.deepEqual(seen, [['wish', true, false], ['plan', true, false], ['draw', 'subscription', false], ['wish', false, true], ['plan', false, true], ['draw', 'api', true], ['wish', false, true], ['plan', false, true]]);
    paidAvailable = false; // owner-only mode is visible only to the authorized owner
    assert.equal((await api('config', own.token)).json.genie, 'subscription');
    assert.equal((await api('config', other.token)).json.genie, 'off');
    assert.equal((await api('config')).json.genie, 'off');
    assert.equal((await api('assets', own.token)).json.can.picture, true);
    assert.equal((await api('assets', other.token)).json.can.picture, false);
  } finally { await s.close(); }
});
