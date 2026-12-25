// Free wishes: what the main token earned is a pool that pays for the genie's work and nothing else.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import * as k from '@solana/kit';
import { startServers, type ServerOptions } from '../server/app.ts';
import { divideMain, divideMainDollars } from '../server/launch.ts';
import { openLedger, POOL } from '../server/ledger.ts';
import type { GenieModule } from '../server/wish.ts';
import { png } from './glb.ts';

const root = path.resolve(import.meta.dirname, '..');
let tmp: string, mode = 'api', cost = 0.2;
const genie = {
  genieMode: () => mode,
  async grantWish({ wish, code, purse }: any) { purse?.spend(cost); return { code: `${code}\n// ${wish}`, summary: 'done' }; },
  plan: async (_: string, __: unknown, purse: any) => { purse?.spend(0.01); return ['one', 'two']; },
  drawPicture: async (_: string, __: string, ___: unknown, purse: any) => { purse?.spend(0.03); return png(8, 8); },
  makeEffect: async () => png(8, 8),
} as unknown as GenieModule;
before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'pool-test-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
});
after(() => rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

const fees = (l: ReturnType<typeof openLedger>, sig: string, dollars: number, game = 'maingame01') => {
  l.claimSent({ sig, game, network: 'mainnet', valid: '1', real: true, pool: true, ...divideMainDollars(BigInt(dollars * 1e6)) });
  l.claimEnd(sig, 'done');
};

test('all of the main token is for wishes', () => {
  assert.deepEqual(divideMain(1001n), { creator: 0n, platform: 0n, sell: 1001n });
  assert.deepEqual(divideMainDollars(1001n), { total: 1001n, inference: 1001n, rewards: 0n, creator: 0n, platform: 0n });
});

test('the pool is filled once, charged what the work costs, and never goes below zero', () => {
  const l = openLedger({ file: ':memory:', testCredits: false, pool: { job: 1, day: 1.5 } });
  const ann = l.poolSpender('ann')!, bob = l.poolSpender('bob')!;
  assert.throws(() => l.hold(POOL, 'wish', 'x', undefined, ann), /used up for now/, 'nothing in it yet');
  l.claimSent({ sig: 'failed', game: 'maingame01', network: 'mainnet', valid: '1', real: true, pool: true, ...divideMainDollars(9_000_000n) });
  l.claimEnd('failed', 'expired');
  fees(l, 'one', 2); l.claimEnd('one', 'done');
  assert.deepEqual([l.poolView().left, l.view('maingame01').balance], ['2', '0'], 'counted once, only when it landed, and not for the game');
  const a = l.hold(POOL, 'wish', 'x', undefined, ann)!;
  a.spend(0.25); a.end();
  assert.deepEqual([l.poolView().left, l.usedBy(ann.id)], ['1.75', '0.25'], 'not doubled');
  const b = l.hold(POOL, 'wish', 'x', undefined, ann)!, c = l.hold(POOL, 'wish', 'x', undefined, bob)!; // 1 and the last 0.75
  assert.throws(() => l.hold(POOL, 'wish', 'x', undefined, l.poolSpender('cat')!), /used up for now/, 'held money is not promised twice');
  b.spend(5); assert.equal(b.empty(), true); b.end();
  c.spend(5); c.end();
  assert.deepEqual([l.poolView().left, l.poolView().open, l.poolView().used, l.poolView().wishes], ['0', false, '2', 3]);
  fees(l, 'two', 10);
  l.hold(POOL, 'wish', 'x', undefined, ann)!.spend(0.25); // what was left of the day
  assert.throws(() => l.hold(POOL, 'wish', 'x', undefined, ann), /for today/);
  l.close();
  const m = openLedger({ file: ':memory:', testCredits: false, markup: 2, pool: { job: 1, day: 1 } });
  fees(m, 'three', 1);
  assert.equal(m.poolReady(), true);
  const e = m.hold(POOL, 'wish', 'x')!;
  assert.equal(e.left(), 1, 'the whole hold can be spent on work');
  e.spend(0.4);
  assert.ok(Math.abs(e.left() - 0.6) < 1e-9);
  assert.ok(m.payments.open({ id: 'pay', job: e.id, provider: 'p', model: 'm', wallet: 'w', quoted: 400_000, how: 'chain' }, 1e7));
  m.payments.end('pay', 'review'); e.end();
  assert.deepEqual([m.poolDue(), m.poolReady()], [400_000n, false]);
  m.payments.resolve('pay', false);
  assert.deepEqual([m.poolView().left, m.poolView().used, m.poolDue()], ['1', '0', 0n], 'a payment that never went through comes back once, not doubled');
  m.close();
  assert.equal(openLedger({ file: ':memory:', testCredits: false }).poolSpender('ann'), null);
  assert.throws(() => openLedger({ file: ':memory:', testCredits: false, pool: { job: 2, day: 1 } }), /POOL_/);
});

test('strangers wish from the pool and from nothing else', async () => {
  const start = (o: ServerOptions = {}) => startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', writesPerMinute: 10_000, guestsPerMinute: 1000, loadGenie: async () => genie, wishers: ['w_boss'], mainGame: 'maingame01', chain: { networks: [] }, ...o });
  let s = await start();
  const api = async (p: string, token = '', body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const res = await fetch(`${s.appOrigin}/api/${p}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json: any; try { json = JSON.parse(text); } catch { json = null; }
    return { status: res.status, text, json };
  };
  const wallet = async () => {
    const w = await k.generateKeyPairSigner(), q = (await api('wallets/ask', '', { address: w.address })).json;
    const signature = Buffer.from(await k.signBytes(w.keyPair.privateKey, new TextEncoder().encode(q.text))).toString('base64');
    return (await api('wallets/prove', '', { nonce: q.nonce, signature })).json.token as string;
  };
  const put = (sig: string, dollars: number) => { const l = openLedger({ testCredits: false, pool: { job: 1, day: 1 } }); fees(l, sig, dollars); l.close(); };
  try {
    const ann = await wallet(), bob = await wallet(), guest = (await api('guest', '', { name: 'x' })).json.token;
    const game = (await api('games', ann, { title: 'mine' })).json.id, guests = (await api('games', guest, { title: 'his' })).json.id;
    const wish = (token: string, id = game) => api(`games/${id}/wish`, token, { text: 'more trees' });
    assert.deepEqual([(await api('config', ann)).json.genie, (await api('pool', ann)).json.open, (await wish(ann)).status], ['off', false, 402], 'an empty pool');

    // test credits are free to add, so they must not open anything
    await api(`games/${game}/budget`, ann, { on: true, dayLimit: '100', jobLimit: '10' }, 'PUT');
    assert.equal((await api(`games/${game}/budget/credits`, ann, { amount: '500', ref: 'reference-1' })).json.balance, '500');
    assert.equal((await wish(ann)).status, 402, 'play money buys no real work');

    put('sig-1', 5);
    assert.deepEqual([(await api('config', ann)).json.genie, (await api('config')).json.genie], ['api', 'api']);
    assert.match((await wish(ann)).text, /"type":"done"/);
    let p = (await api('pool', ann)).json;
    assert.deepEqual([p.left, p.mine, p.wishes, p.coin], ['4.8', '0.2', 1, null]);
    assert.equal((await api(`games/${game}/budget`, ann)).json.balance, '500', 'the game paid nothing');
    assert.equal((await api(`games/${game}/plan`, ann, { text: 'a race' })).status, 200);
    assert.equal((await api('pool', ann)).json.left, '4.79');

    const no = async (r: Promise<{ status: number; text: string }>, why: RegExp) => { const { status, text } = await r; assert.equal(status, 403); assert.match(text, why); };
    await no(wish(guest, guests), /Sign in with Google, email or a wallet/);
    assert.equal((await wish(bob)).status, 404, 'a draft of somebody else is not even there');
    const key = (await api('keys', ann, { name: 'bot', scopes: ['read', 'wish'], dayLimit: '2' })).json;
    await no(wish(key.key), /not with a key/);
    await no(api('assets/make', ann, { kind: 'model', prompt: 'a chest' }), /pictures and sound effects only/);
    assert.equal((await api('assets/make', ann, { kind: 'picture', prompt: 'a chest' })).status, 200);
    for (let i = 0; i < 100 && (await api('pool', ann)).json.left !== '4.76'; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal((await api('pool', ann)).json.left, '4.76');
    // the Forge's own modelling is genie work: the pool pays, and asking a price costs nothing
    (genie as any).forge = async (_: string, task: string, _o: unknown, _s: unknown, purse: any) => { forged.push([task, purse?.left() > 0]); return { motion: { name: 'nod', keys: [] } }; };
    const forged: [string, boolean][] = [], made = await api('assets/make', ann, { kind: 'motion', prompt: 'a nod', rig: 'humanoid' }); assert.equal(made.status, 200, made.text);
    for (let i = 0; i < 100 && !forged.length; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(forged, [['motion', true]]); await new Promise((r) => setTimeout(r, 100)); assert.equal((await api('pool', ann)).json.left, '4.76');
    assert.doesNotMatch((await api('assets/make', ann, { kind: 'model', prompt: 'a chest', quote: true })).text, /effects only/);

    cost = 5; // a wish that runs over its limit
    assert.match((await wish(ann)).text, /"type":"done"/);
    p = (await api('pool', ann)).json;
    assert.deepEqual([p.mine, p.left], ['1', '4'], 'one person cannot take more than a day’s share');
    assert.match((await wish(ann)).text, /for today/);
    cost = 0.2;

    // the owner's own Claude account is never lent out, however full the pool is
    mode = 'claude-cli';
    assert.deepEqual([(await api('config', bob)).json.genie, (await api('pool')).json.open], ['off', false]);
    const his = (await api('games', bob, { title: 'bobs' })).json.id;
    await no(wish(bob, his), /Wishes are closed/);
    mode = 'api';
    assert.match((await wish(bob, his)).text, /"type":"done"/);

    await s.close();
    await new Promise((r) => setTimeout(r, 50));
    s = await start({ mainGame: '' }); // no main token: as it was
    assert.equal((await api('pool')).json, null);
    await no(wish(bob, his), /Wishes are closed/);

    // where everybody may wish, the pool pays while it can and the site does otherwise: nobody is shut out
    await s.close();
    await new Promise((r) => setTimeout(r, 50));
    s = await start({ wishers: [] });
    const left = async () => (await api('pool')).json.left, before = Number(await left());
    assert.equal((await api('pool')).json.all, true);
    assert.match((await wish(guest, guests)).text, /"type":"done"/, 'guests as before');
    assert.equal(Math.round((before - Number(await left())) * 100), 20, 'paid by the pool');
    cost = 1; // empty it
    for (let i = 0; i < 9 && Number(await left()) >= 1; i++) assert.match((await wish(bob, his)).text, /"type":"done"/);
    const rest = await left();
    assert.ok(Number(rest) < 1);
    assert.match((await wish(guest, guests)).text, /"type":"done"/, 'the site pays when the pool cannot');
    assert.equal(await left(), rest);
    cost = 0.2;
  } finally { mode = 'api'; await s.close(); await new Promise((r) => setTimeout(r, 50)); }
  await assert.rejects(start({ mainGame: '../secret' }), /MAIN_TOKEN_GAME/);
});
