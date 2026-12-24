import assert from 'node:assert/strict';
import { sign, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import * as k from '@solana/kit';
import { startServers } from '../server/app.ts';
import { networksFromEnv, shown, units } from '../server/chain.ts';
import { hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;
let v: Awaited<ReturnType<typeof startValidator>> | null = null;
const real = { skip: hasValidator ? false : 'solana-test-validator is not installed' };

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'chain-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.TEMPLATES_DIR = path.join(tmp, 'templates');
  await mkdir(path.join(tmp, 'templates', 'open-world'), { recursive: true });
  await writeFile(path.join(tmp, 'templates', 'open-world', 'game.js'), 'export default { setup() {} };\n');
  if (hasValidator) v = await startValidator();
  s = await startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', webDir: tmp, writesPerMinute: 10_000, guestsPerMinute: 10_000,
    chain: { networks: [{ id: 'localnet', name: 'Local', url: v?.url ?? 'http://127.0.0.1:1', test: true, sends: true }, { id: 'mainnet', name: 'Solana', url: 'http://127.0.0.1:1', test: false, sends: false }], sponsor: true, sponsorPerUser: 8 },
    loadGenie: async () => ({ genieMode: () => 'off', grantWish: async () => { throw new Error('no'); } }),
  });
});
after(async () => {
  await s?.close();
  await v?.stop();
  await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

async function api(p: string, token?: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  const res = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any };
}
const guest = async (name: string) => (await api('guest', undefined, { name })).body as { token: string; user: { id: string } };
const wallet = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { address: k.getBase58Decoder().decode(raw), sign: (text: string) => sign(null, Buffer.from(text), privateKey).toString('base64') };
};
const signTx = async (wire: string, who: k.KeyPairSigner) =>
  k.getBase64EncodedWireTransaction(await k.partiallySignTransaction([who.keyPair], k.getTransactionDecoder().decode(Buffer.from(wire, 'base64'))) as never);

test('amounts are exact', () => {
  assert.equal(units('1.5', 6), 1_500_000n);
  assert.equal(units('0.1', 1), 1n);
  assert.equal(units('12.500', 1), 125n);
  assert.equal(shown(1_500_000n, 6), '1.5');
  assert.equal(shown(1n, 9), '0.000000001');
  assert.equal(shown(100n, 0), '100');
  for (const bad of ['0', '-1', '1e3', '', 'x', '1.1234567', '99999999999999999999']) assert.throws(() => units(bad, 6), undefined, bad);
});

test('the real network can be looked at but not sent on unless the owner of the site says so', () => {
  assert.deepEqual(networksFromEnv({}).map((n) => [n.id, n.sends]), [['devnet', true], ['mainnet', false]]);
  assert.equal(networksFromEnv({ SOLANA_NETWORKS: 'mainnet', SOLANA_MAINNET_SENDS: '1' })[0]!.sends, true);
  assert.deepEqual(networksFromEnv({ SOLANA_NETWORKS: 'constructor,localnet' }).map((n) => n.id), ['localnet']);
});

test('a wallet signs in, comes back to the same account, and cannot be replayed or faked', async () => {
  const w = wallet();
  const ask = async (token?: string, address = w.address) => (await api('wallets/ask', token, { address })).body as { text: string; nonce: string };
  const c = await ask();
  assert.match(c.text, new RegExp(`${w.address}[\\s\\S]*moves nothing`));
  const first = await api('wallets/prove', undefined, { nonce: c.nonce, signature: w.sign(c.text) });
  assert.equal(first.status, 200);
  assert.match(first.body.user.id, /^w_/);
  assert.equal((await api('wallets/prove', undefined, { nonce: c.nonce, signature: w.sign(c.text) })).status, 400, 'used once');
  const c2 = await ask();
  assert.equal((await api('wallets/prove', undefined, { nonce: c2.nonce, signature: wallet().sign(c2.text) })).status, 401);
  const c3 = await ask();
  assert.equal((await api('wallets/prove', undefined, { nonce: c3.nonce, signature: w.sign(c3.text) })).body.user.id, first.body.user.id);

  // a guest links a second wallet; what was asked while signed out does not count, and a taken wallet stays taken
  const ann = await guest('Ann');
  const w2 = wallet();
  const out = await ask(undefined, w2.address);
  assert.equal((await api('wallets/prove', ann.token, { nonce: out.nonce, signature: w2.sign(out.text) })).status, 400);
  const l = await ask(ann.token, w2.address);
  assert.equal((await api('wallets/prove', ann.token, { nonce: l.nonce, signature: w2.sign(l.text) })).status, 200);
  assert.deepEqual((await api('wallets', ann.token)).body.map((x: any) => x.address), [w2.address]);
  const taken = await ask(ann.token);
  assert.equal((await api('wallets/prove', ann.token, { nonce: taken.nonce, signature: w.sign(taken.text) })).status, 409);
  const back = await ask(undefined, w2.address);
  assert.equal((await api('wallets/prove', undefined, { nonce: back.nonce, signature: w2.sign(back.text) })).body.user.id, ann.user.id);
  assert.equal((await api(`wallets/${w.address}`, ann.token, undefined, 'DELETE')).status, 404);
  assert.equal((await api(`wallets/${w2.address}`, ann.token, undefined, 'DELETE')).status, 200);
  assert.equal((await api(`wallets/${w.address}`, first.body.token, undefined, 'DELETE')).status, 400, 'the only way in');
});

test('an access key for outside tools reaches no wallet and no chain', async () => {
  const ann = await guest('Ann');
  const { body } = await api('keys', ann.token, { name: 'x', scopes: ['read', 'edit', 'wish', 'publish'] });
  const key = body.key ?? body.secret ?? body.token;
  assert.match(key, /^gk_/);
  for (const [p, b] of [['wallets', undefined], ['wallets/prove', { nonce: 'x' }], ['chain/localnet/prepare', { do: 'send' }], ['chain/localnet/send', { tx: '' }]] as const)
    assert.equal((await api(p, key, b)).status, 403, p);
});

test('sending, sponsored fees and limited play sessions on a real chain', real, async () => {
  const [shop, ann, bob, session, thief] = await Promise.all(Array.from({ length: 5 }, () => k.generateKeyPairSigner()));
  const user = await guest('Ann');
  const call = (p: string, body?: unknown) => api(`chain/localnet/${p}`, user.token, body);
  const prep = (body: Record<string, unknown>) => call('prepare', { from: ann!.address, ...body });
  await v!.fund(shop!.address, 10);
  const mint = await v!.token(shop!, ann!.address, 10_000_000n, 6);
  const nft = await v!.token(shop!, ann!.address, 1n, 0);

  // what a wallet holds
  const held = (await call(`holdings/${ann!.address}`)).body;
  assert.equal(held.sol, '0');
  assert.deepEqual(held.tokens.map((x: any) => [x.mint, x.amount, x.nft]).sort(), [[mint, '10', false], [nft, '1', true]].sort());

  // the site cannot pay yet, and Ann has no SOL: refused before anybody signs
  assert.match((await prep({ do: 'send', to: bob!.address, amount: '1', mint })).body.error, /not enough|none/);
  // Ann pays her own way
  await v!.fund(ann!.address, 1);
  const own = await prep({ do: 'send', to: bob!.address, amount: '1.5', mint });
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.deepEqual([own.body.sponsored, own.body.opensAccount, own.body.token.decimals], [false, true, 6]);
  assert.equal((await call('send', { tx: own.body.tx })).status, 400, 'nobody has signed');
  const signed = await signTx(own.body.tx, ann!);
  const sent = await call('send', { tx: signed });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal((await call('send', { tx: signed })).body.signature, sent.body.signature, 'sending twice pays once');
  await v!.landed(sent.body.signature);
  assert.equal((await call(`status/${sent.body.signature}?last=${own.body.lastValid}`)).body.status, 'done');
  assert.equal((await call(`holdings/${bob!.address}`)).body.tokens[0].amount, '1.5');
  const lost = k.getBase58Decoder().decode(new Uint8Array(64).fill(7));
  assert.equal((await call(`status/${lost}?last=1`)).body.status, 'expired');

  // too much, nonsense, and the switched-off network
  assert.match((await prep({ do: 'send', to: bob!.address, amount: '999', mint })).body.error, /not enough/);
  for (const bad of [{ to: 'x' }, { to: ann!.address }, { amount: '1e3' }, { mint: bob!.address }, { do: 'drain' }]) assert.equal((await prep({ do: 'send', to: bob!.address, amount: '1', mint, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await api('chain/mainnet/prepare', user.token, { do: 'send', from: ann!.address, to: bob!.address, amount: '1' })).status, 403);
  assert.equal((await api('chain/localnet/prepare', undefined, {})).status, 401);

  // now the site pays the fees
  const payer = JSON.parse(await readFile(path.join(tmp, 'data', 'sponsor.json'), 'utf8'));
  const sponsor = await k.createKeyPairSignerFromBytes(new Uint8Array(payer));
  await v!.fund(sponsor.address, 1);
  const before = (await v!.rpc.getBalance(ann!.address).send()).value;
  const go = async (body: Record<string, unknown>, who: k.KeyPairSigner) => {
    const p = await prep(body);
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(p.body.sponsored, true);
    const r = await call('send', { tx: await signTx(p.body.tx, who) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await v!.landed(r.body.signature);
  };
  assert.equal((await prep({ do: 'send', to: sponsor.address, amount: '0.1' })).status, 400, 'the fee account is not a target');
  assert.equal((await prep({ do: 'send', from: sponsor.address, to: bob!.address, amount: '0.1' })).status, 400, 'nor a source');
  await go({ do: 'session', key: session!.address, amount: '2', mint }, ann!);
  await go({ do: 'spend', key: session!.address, to: bob!.address, amount: '1.25', mint }, session!);
  assert.equal((await v!.rpc.getBalance(ann!.address).send()).value, before, 'Ann paid no fee');
  assert.match((await prep({ do: 'spend', key: session!.address, to: bob!.address, amount: '1', mint })).body.error, /not enough/, 'past the limit');
  assert.equal((await prep({ do: 'spend', key: thief!.address, to: bob!.address, amount: '0.1', mint })).status, 400, 'another key');
  await go({ do: 'end', mint }, ann!);
  assert.match((await prep({ do: 'spend', key: session!.address, to: bob!.address, amount: '0.1', mint })).body.error, /session is over/);
  assert.equal((await call(`holdings/${bob!.address}`)).body.tokens[0].amount, '2.75');

  // a changed transaction loses the site's signature
  const p = (await prep({ do: 'send', to: bob!.address, amount: '0.5', mint })).body;
  const raw = Buffer.from(await signTx(p.tx, ann!), 'base64');
  raw[raw.length - 12]! ^= 1;
  assert.notEqual((await call('send', { tx: raw.toString('base64') })).status, 200);

  // and there is a daily end to it
  let last = 200;
  for (let i = 0; i < 9 && last === 200; i++) last = (await prep({ do: 'send', to: bob!.address, amount: '0.1', mint })).status;
  assert.equal(last, 429);
});
