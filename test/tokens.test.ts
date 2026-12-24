// Tokens in games on a private chain: making one, selling, crafting, burning, doors and rewards.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import * as k from '@solana/kit';
import { WebSocket } from 'ws';
import { startServers } from '../server/app.ts';
import { hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');
const skip = hasValidator ? false : 'needs a test chain';
let tmp: string, s: Awaited<ReturnType<typeof startServers>>, v: Awaited<ReturnType<typeof startValidator>>;
before(async () => {
  if (skip) return;
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'tokens-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.TEMPLATES_DIR = path.join(tmp, 'templates');
  await mkdir(path.join(tmp, 'templates', 'open-world'), { recursive: true });
  await writeFile(path.join(tmp, 'templates', 'open-world', 'game.js'), 'export default { setup() {} };\n');
  v = await startValidator();
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir: tmp, writesPerMinute: 10_000, guestsPerMinute: 10_000,
    chain: { networks: [{ id: 'localnet', name: 'Local', url: v.url, test: true, sends: true }], sponsor: true },
    loadGenie: async () => ({ genieMode: () => 'off', grantWish: async () => { throw new Error('no'); } }) });
});
after(async () => {
  await s?.close();
  await v?.stop();
  if (tmp) await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});
async function api(p: string, token?: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  const res = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any };
}
/** Somebody signed in with a wallet of their own. */
async function person() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const signer = await k.createKeyPairSignerFromBytes(new Uint8Array([...privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32), ...raw]));
  const c = (await api('wallets/ask', undefined, { address: signer.address })).body;
  const r = (await api('wallets/prove', undefined, { nonce: c.nonce, signature: sign(null, Buffer.from(c.text), privateKey).toString('base64') })).body;
  const signTx = async (tx: string) => k.getBase64EncodedWireTransaction(await k.partiallySignTransaction([signer.keyPair], k.getTransactionDecoder().decode(Buffer.from(tx, 'base64'))) as never) as string;
  return { address: signer.address as string, token: r.token as string, signTx };
}
type Person = Awaited<ReturnType<typeof person>>;

test('a token from birth to shop, door and reward', { skip }, async () => {
  const [owner, ann, bob] = await Promise.all([person(), person(), person()]);
  await Promise.all([owner, ann].map((p) => v.fund(p!.address, 1)));
  const amount = async (p: Person, mint: string) => (await api(`chain/localnet/holdings/${p.address}`, p.token)).body.tokens.find((t: any) => t.mint === mint)?.amount;
  const move = async (p: Person, body: object) => {
    const r = await api('chain/localnet/prepare', p.token, { from: p.address, ...body });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sent = await api('chain/localnet/send', p.token, { tx: await p.signTx(r.body.tx) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    await v.landed(sent.body.signature);
    return r.body;
  };

  // born with a name, a fixed supply, and nobody left who can print or freeze
  for (const bad of [{ name: '' }, { symbol: 'ELEVENCHARS1'.repeat(1) + '\u{1F600}', name: '' }, { decimals: 12 }, { supply: '0' }])
    assert.equal((await api('chain/localnet/prepare', owner.token, { do: 'create', from: owner.address, name: 'Gem', symbol: 'GEM', decimals: 2, supply: '1000', ...bad })).status, 400, JSON.stringify(bad));
  const { token: { mint } } = await move(owner, { do: 'create', name: 'Gem', symbol: 'GEM', decimals: 2, supply: '1000' });
  const born = (await v.rpc.getAccountInfo(mint, { encoding: 'jsonParsed' }).send()).value.data.parsed.info;
  assert.deepEqual([born.supply, born.decimals, born.mintAuthority, born.freezeAuthority], ['100000', 2, null, null]);
  await move(owner, { do: 'send', to: ann.address, amount: '100', mint });
  assert.equal((await api(`chain/localnet/holdings/${ann.address}`, ann.token)).body.tokens[0].symbol, 'GEM');

  // the owner's settings
  const g = (await api('games', owner.token, { title: 'Gems' })).body;
  await api(`games/${g.id}/publish`, owner.token, {});
  const T = `games/${g.id}/token`;
  const good = {
    network: 'localnet', mint, treasury: owner.address, door: null,
    items: [{ id: 'ore', title: 'Ore', price: '5' }, { id: 'coal', title: 'Coal', price: '2.5', burn: true }, { id: 'sword', title: 'Sword', price: '0', needs: ['ore', 'ore', 'coal'], once: true }, { id: 'crown', title: 'Crown', price: '10', once: true }],
    gates: [{ id: 'vip', title: 'VIP room', min: '50' }], rewards: [{ id: 'boss', title: 'Boss', amount: '1', perDay: 2 }],
  };
  for (const [bad, why] of [[{ treasury: ann.address }, /added to your account/], [{ mint: ann.address }, /not a token/], [{ door: 'x' }, /way in/], [{ items: [{ id: 'a', price: '0' }] }, /needs a price/],
    [{ items: [{ id: 'a', price: '1.234' }] }, /digits/], [{ items: [{ id: '__proto__', price: '1' }] }, /id is/], [{ treasury: null }, /treasury first/]] as const) assert.match((await api(T, owner.token, { ...good, ...bad }, 'PUT')).body.error, why);
  assert.equal((await api(T, ann.token, good, 'PUT')).status, 403);
  const saved = await api(T, owner.token, good, 'PUT');
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await api(`${T}/owner`, ann.token)).status, 403);

  // buying
  const buy = async (p: Person, item: string) => {
    const o = await api(`${T}/buy`, p.token, { item, from: p.address });
    if (o.status !== 200 || !o.body.prepared) return o;
    const r = await api(`${T}/orders/${o.body.order}`, p.token, { tx: await p.signTx(o.body.prepared.tx) });
    if (r.status !== 200) return r;
    await v.landed(r.body.signature);
    return { status: 200, body: { ...(await api(`${T}/orders/${o.body.order}`, p.token)).body, order: o.body.order } };
  };
  const owned = async (p: Person) => (await api(T, p.token)).body.owned;
  assert.match((await buy(ann, 'sword')).body.error, /everything it is made from/);
  const first = await buy(ann, 'ore');
  assert.equal(first.body.status, 'done', JSON.stringify(first.body));
  await Promise.all([1, 2, 3].map(() => api(`${T}/orders/${first.body.order}`, ann.token)));
  assert.deepEqual(await owned(ann), { ore: 1 }, 'looked at many times, given once');
  await buy(ann, 'ore');
  await buy(ann, 'coal');
  assert.equal(await amount(ann, mint), '87.5');
  assert.equal((await v.rpc.getTokenSupply(mint).send()).value.uiAmountString, '997.5', 'coal was burned');
  assert.equal(await amount(owner, mint), '910');
  // two orders in the same breath are two payments, not one that counts twice
  const twins = await Promise.all([1, 2].map(async () => (await api(`${T}/buy`, ann.token, { item: 'coal', from: ann.address })).body));
  const sigs = await Promise.all(twins.map(async (o) => (await api(`${T}/orders/${o.order}`, ann.token, { tx: await ann.signTx(o.prepared.tx) })).body.signature));
  assert.notEqual(sigs[0], sigs[1]);
  await Promise.all(sigs.map((x) => v.landed(x)));
  assert.equal(await amount(ann, mint), '82.5');
  await Promise.all([1, 2].map(async () => { await api(T, ann.token); }));
  assert.deepEqual(await owned(ann), { ore: 2, coal: 3 });
  await Promise.all([1, 2].map(() => api(`${T}/use`, ann.token, { item: 'coal' })));
  const made = await Promise.all([buy(ann, 'sword'), buy(ann, 'sword')]);
  assert.deepEqual(made.map((r) => r.status).sort(), [200, 409], 'two at once make one');
  assert.deepEqual(await owned(ann), { sword: 1 });
  assert.match((await buy(bob, 'ore')).body.error, /none|not enough/);

  // an order takes its own transaction and no other, from its own buyer; two crowns cannot be bought side by side
  const [c1, c2] = [await api(`${T}/buy`, ann.token, { item: 'crown', from: ann.address }), await api(`${T}/buy`, ann.token, { item: 'crown', from: ann.address })];
  const cheap = (await api('chain/localnet/prepare', ann.token, { do: 'send', from: ann.address, to: owner.address, amount: '0.01', mint })).body;
  assert.match((await api(`${T}/orders/${c1.body.order}`, ann.token, { tx: await ann.signTx(cheap.tx) })).body.error, /not the transaction/);
  assert.equal((await api(`${T}/orders/${c1.body.order}`, bob.token, { tx: await ann.signTx(c1.body.prepared.tx) })).status, 404);
  assert.equal((await api(`${T}/orders/${c1.body.order}`, ann.token, { tx: c1.body.prepared.tx })).status, 400, 'unsigned');
  const crown = await api(`${T}/orders/${c1.body.order}`, ann.token, { tx: await ann.signTx(c1.body.prepared.tx) });
  assert.equal(crown.status, 200, JSON.stringify(crown.body));
  assert.equal((await api(`${T}/orders/${c2.body.order}`, ann.token, { tx: await ann.signTx(c2.body.prepared.tx) })).status, 409);
  await v.landed(crown.body.signature);
  assert.deepEqual(await owned(ann), { sword: 1, crown: 1 }, 'found again without the page that bought it');
  assert.equal((await api(`${T}/use`, ann.token, { item: 'crown' })).status, 200);
  assert.equal((await api(`${T}/use`, ann.token, { item: 'crown' })).status, 400);

  // doors: Ann holds 72.5, Bob nothing
  assert.deepEqual([(await api(T, ann.token)).body.open, (await api(T, bob.token)).body.open, (await api(T)).body.open], [{ vip: true }, { vip: false }, { vip: false }]);
  await api(T, owner.token, { ...good, door: 'vip' }, 'PUT');
  const frame = async (key?: string) => (await fetch(`${s.gameOrigin}/frame?g=${g.id}&v=live${key ? `&k=${key}` : ''}`)).status;
  const room = (key?: string) => new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${s.port}/ws?g=${g.id}&v=live${key ? `&k=${key}` : ''}`); w.on('open', () => { w.close(); r('open'); }); w.on('error', () => r('shut')); });
  const pass = (await api(`${T}/pass`, ann.token)).body.key;
  assert.match((await api(`${T}/pass`, bob.token)).body.closed, /at least 50 GEM/);
  assert.deepEqual([await frame(), await frame('p99999999999.x'), await frame(pass), await room(), await room(pass)], [404, 404, 200, 'shut', 'open']);
  assert.equal((await fetch(`${s.gameOrigin}/frame?g=${g.id}&v=draft&k=${pass}`)).status, 404, 'a pass opens no draft');
  assert.equal((await api(`social/creator/${g.id}/remix`, owner.token, { allowed: true }, 'PUT')).status, 200);
  assert.equal((await api(`games/${g.id}/remix`, bob.token, {})).status, 403, 'no way around by copying even if remixing is enabled');
  assert.equal((await api(`${T}/claim`, bob.token, { reward: 'boss', to: bob.address })).status, 403);
  await api(T, owner.token, good, 'PUT');

  // rewards: nothing until the owner allows it, then no more than allowed, and only so many a day
  const sponsor = await k.createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(await readFile(path.join(tmp, 'data', 'sponsor.json'), 'utf8'))));
  await v.fund(sponsor.address, 1);
  const claim = (p: Person, to = p.address) => api(`${T}/claim`, p.token, { reward: 'boss', to });
  assert.match((await claim(bob)).body.error, /pot is empty/);
  assert.equal((await claim(bob, ann.address)).status, 400, 'only to a wallet of your own');
  await move(owner, { do: 'session', key: saved.body.rewardKey, amount: '3', mint });
  const got = await claim(bob);
  assert.equal(got.status, 200, JSON.stringify(got.body));
  for (let i = 0; i < 60 && (await api(`${T}/orders/${got.body.order}`, bob.token)).body.status === 'sent'; i++) await new Promise((r) => setTimeout(r, 300));
  assert.equal(await amount(bob, mint), '1');
  const more = await Promise.all([claim(bob), claim(bob), claim(bob)]);
  assert.deepEqual(more.map((r) => r.status).sort(), [200, 429, 429], 'two a day, however fast he asks');
  const last = await claim(ann);
  assert.equal(last.status, 200);
  for (let i = 0; i < 60 && (await api(`${T}/orders/${last.body.order}`, ann.token)).body.status === 'sent'; i++) await new Promise((r) => setTimeout(r, 300));
  assert.match((await claim(ann)).body.error, /pot is empty/, 'past what the owner allowed');
  const t = (await api(`${T}/owner`, owner.token)).body;
  assert.deepEqual([t.totals.sold, t.totals.burned], [3, 3]);
});
