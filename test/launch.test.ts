// A game's token on Meteora's real program, on a private chain: the launch, trades, and every share of the fees.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import * as k from '@solana/kit';
import * as t from '@solana-program/token';
import { startServers } from '../server/app.ts';
import { createChain, units } from '../server/chain.ts';
import { createLauncher, divide } from '../server/launch.ts';
import { openLedger } from '../server/ledger.ts';
import { rewardKey } from '../server/tokens.ts';
import { hasMeteora, hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');
const skip = hasValidator && hasMeteora ? false : 'needs a test chain with Meteora on it';
let tmp: string, s: Awaited<ReturnType<typeof startServers>>, v: Awaited<ReturnType<typeof startValidator>>;
const real = { id: 'mainnet', name: 'Real', url: 'http://127.0.0.1:1', test: false, sends: true }; // launches not switched on
before(async () => {
  if (skip) return;
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'launch-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.TEMPLATES_DIR = path.join(tmp, 'templates');
  await mkdir(path.join(tmp, 'templates', 'open-world'), { recursive: true });
  await writeFile(path.join(tmp, 'templates', 'open-world', 'game.js'), 'export default { setup() {} };\n');
  v = await startValidator();
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir: tmp, writesPerMinute: 10_000, guestsPerMinute: 10_000,
    chain: { networks: [{ id: 'localnet', name: 'Local', url: v.url, test: true, sends: true }, real] },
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
async function person() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  const signer = await k.createKeyPairSignerFromBytes(new Uint8Array([...privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32), ...raw]));
  const c = (await api('wallets/ask', undefined, { address: signer.address })).body;
  const r = (await api('wallets/prove', undefined, { nonce: c.nonce, signature: sign(null, Buffer.from(c.text), privateKey).toString('base64') })).body;
  const signTx = async (tx: string) => k.getBase64EncodedWireTransaction(await k.partiallySignTransaction([signer.keyPair], k.getTransactionDecoder().decode(Buffer.from(tx, 'base64'))) as never) as string;
  return { signer, address: signer.address as string, token: r.token as string, signTx };
}

test('every share adds up to what came in, whatever the amount', () => {
  for (const n of [1n, 7n, 8n, 999_999n, 1_000_001n, 123_456_789n]) {
    const d = divide(n);
    assert.equal(d.inference + d.rewards + d.creator + d.platform, n);
    assert.ok(d.inference >= d.rewards && d.rewards >= d.creator);
  }
  // 2% of 1000 dollars traded: 10 for the genie, 5 for rewards, 2.50 each for the creator and the platform
  assert.deepEqual(divide(20_000_000n), { total: 20_000_000n, inference: 10_000_000n, rewards: 5_000_000n, creator: 2_500_000n, platform: 2_500_000n });
});

test('fees count once, only when they landed, and only as credits where those are allowed', () => {
  for (const testCredits of [true, false]) {
    const l = openLedger({ file: ':memory:', testCredits });
    const claim = (sig: string) => l.claimSent({ sig, game: 'g', network: 'localnet', valid: '9', ...divide(8_000_000n) });
    claim('one');
    assert.throws(() => claim('two'), /UNIQUE/, 'one at a time');
    assert.equal(l.view('g').balance, '0', 'nothing before it has landed');
    l.claimEnd('one', 'done'); l.claimEnd('one', 'done');
    claim('three'); l.claimEnd('three', 'expired');
    assert.equal(l.view('g').balance, testCredits ? '4' : '0');
    assert.deepEqual(l.claimed('g'), { times: 1, total: '8', inference: '4', rewards: '2', creator: '1', platform: '1', creatorCoins: '0' });
    l.close();
  }
});

test('a token is launched, traded, and its fees reach everybody', { skip }, async () => {
  const [owner, ann] = await Promise.all([person(), person()]);
  // what the person running the site does once: the terms, on the chain
  const networks = [{ id: 'localnet', name: 'Local', url: v.url, test: true, sends: true }, real];
  const books = openLedger({ file: ':memory:', testCredits: true });
  const desk = createLauncher({ chain: createChain({ networks }), ledger: books, networks });
  await Promise.all([owner.address, ann.address, await desk.claimer()].map((a) => v.fund(a, 5)));
  const usd = await v.token(ann.signer, ann.address, 100_000_000_000n, 6);
  const game = (await api('games', owner.token, { title: 'Coin' })).body.id ?? (await api('games/mine', owner.token)).body.games?.[0]?.id;
  assert.ok(game);
  assert.equal((await api(`games/${game}/publish`, owner.token, {})).status, 200);
  const ask = { network: 'localnet', name: 'Lamp Coin', symbol: 'LAMP', from: owner.address };
  assert.equal((await api(`games/${game}/launch`, owner.token, ask)).status, 503, 'not before it is set up');
  assert.equal((await api(`games/${game}/launch`, owner.token, { ...ask, network: 'mainnet' })).status, 403, 'never on the real network');
  await assert.rejects(desk.setUp('mainnet', { start: 3000, graduate: 25_000, send: true }), /switched off here/);
  assert.equal((await desk.setUp('localnet', { quote: usd, start: 3000, graduate: 25_000, send: false })).config, null, 'a try writes nothing');
  assert.ok((await desk.setUp('localnet', { quote: usd, start: 3000, graduate: 25_000, send: true })).config);

  assert.equal((await api(`games/${game}/launch`, ann.token, { ...ask, from: ann.address })).status >= 403, true, 'only the owner');
  assert.equal((await api(`games/${game}/launch`, owner.token, { ...ask, from: ann.address })).status, 400, 'only to a wallet of their own');
  const p = await api(`games/${game}/launch`, owner.token, ask);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal((await api(`games/${game}/launch`, owner.token)).body.launch, null, 'asked for is not launched');
  const again = await api(`games/${game}/launch`, owner.token, ask);
  assert.equal((await api(`games/${game}/launch/send`, owner.token, { tx: await owner.signTx(p.body.tx) })).status, 400, 'only the newest one');
  const tx = await owner.signTx(again.body.tx);
  await Promise.all([1, 2].map(() => api(`games/${game}/launch/send`, owner.token, { tx })));
  const until = async (is: (b: any) => boolean) => { for (let i = 0; i < 80; i++) { const { body } = await api(`games/${game}/launch`, owner.token); if (is(body)) return body; await new Promise((r) => setTimeout(r, 250)); } throw new Error('never came'); };
  const born = await until((b) => b.launch?.status === 'done');
  const mint = born.launch.mint;
  assert.ok(Math.abs(born.market.value - 3000) < 5, `starts at 3000, not ${born.market.value}`);
  assert.equal(born.market.stage, 'curve');
  const set = (await api(`games/${game}/token`, ann.token)).body;
  assert.deepEqual([set.mint, set.symbol, set.treasury], [mint, 'LAMP', owner.address], 'the game uses it from now on');
  assert.equal((await api(`games/${game}/launch`, owner.token, ask)).status, 409, 'one token for each game');

  const held = async (who: string, m: string) => units((await api(`chain/localnet/holdings/${who}`, ann.token)).body.tokens.find((t: any) => t.mint === m)?.amount ?? '0.000001', 6);
  const trade = async (body: object) => {
    const r = await api(`games/${game}/launch/trade`, ann.token, { from: ann.address, ...body });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sent = await api('chain/localnet/send', ann.token, { tx: await ann.signTx(r.body.prepared.tx) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    await v.landed(sent.body.signature);
    return r.body;
  };
  const bought = await trade({ side: 'buy', amount: '1000' });
  assert.equal(bought.fee, '25', '2.5% of 1000');
  assert.equal(await held(ann.address, mint), units(bought.out, 6), 'what was shown is what came');
  assert.equal(await held(ann.address, usd), 99_000_000_000n);
  const { market, fees } = await until((b) => b.fees.waiting !== '0');
  assert.equal(fees.waiting, '20', 'Meteora keeps a fifth of the 25');
  assert.ok(market.value > 3000);
  assert.equal((await api(`games/${game}/launch`, ann.token)).body.fees, undefined, 'the books are for the owner');
  assert.equal((await api(`games/${game}/launch/trade`, ann.token, { from: ann.address, side: 'buy', amount: '1', atLeast: '900000000' })).status, 400, 'a promise that cannot be kept is not sent');

  const pot = (await rewardKey(game)).address;
  const took = await api(`games/${game}/launch/collect`, owner.token, {});
  assert.deepEqual(took.body, { collected: '20' });
  assert.deepEqual([await held(owner.address, usd), await held(pot, usd), await held(await desk.claimer(), usd)], [2_500_000n, 5_000_000n, 12_500_000n], 'creator, rewards, and the genie with the platform');
  assert.equal((await api(`games/${game}/budget`, owner.token)).body.balance, '10', 'the genie can work with it');
  assert.deepEqual((await api(`games/${game}/launch/collect`, owner.token, {})).body, { collected: null }, 'nothing twice');
  assert.equal((await api(`games/${game}/launch/collect`, ann.token, {})).status >= 403, true);

  const sold = await trade({ side: 'sell', amount: bought.out });
  assert.ok(Number(sold.out) > 940 && Number(sold.out) < 960, `1000 in and out costs two fees, got ${sold.out}`);
  const both = await Promise.all([1, 2, 3].map(() => api(`games/${game}/launch/collect`, owner.token, {})));
  assert.equal(both.filter((r) => r.body.collected).length, 1, 'asked three times at once, collected once');
  const all = (await api(`games/${game}/launch`, owner.token)).body.fees;
  assert.equal(all.times, 2);
  const sum = (a: string[]) => a.reduce((n, x) => n + units(x, 6), 0n);
  assert.equal(sum([all.inference, all.rewards, all.creator, all.platform]), units(all.total, 6));
  assert.equal(await held(owner.address, usd), units(all.creator, 6), 'the books say what the chain says');
  assert.equal(await held(pot, usd), units(all.rewards, 6));
  assert.equal(await held(await desk.claimer(), usd), sum([all.inference, all.platform]));

  // enough is bought to fill the curve; Meteora then moves the token, which here the test does for it
  const { raised, goal } = (await api(`games/${game}/launch`, owner.token)).body.market;
  const had = await held(ann.address, usd);
  const rest = await trade({ side: 'buy', amount: '90000' });
  assert.ok(Math.abs(Number(rest.pays) - (goal - raised) / 0.975) < 0.01, `pays only for what is left, not ${rest.pays}`);
  assert.equal(had - await held(ann.address, usd), units(rest.pays, 6), 'and that is what left the wallet');
  await until((b) => b.market.stage === 'moving');
  assert.equal((await api(`games/${game}/launch/trade`, ann.token, { from: ann.address, side: 'buy', amount: '1' })).status, 409);
  await moveOn(v.url, set.mint);
  const moved = await until((b) => b.market.stage === 'open');
  assert.ok(Math.abs(moved.market.value - 25_000) < 600, `moves on near 25000, not ${moved.market.value}`);
  // the very first trade there, on a computer whose clock is behind the chain's
  const clock = Date.now;
  Date.now = () => clock() - 60_000;
  const more = await trade({ side: 'buy', amount: '1000' }).finally(() => { Date.now = clock; });
  assert.equal(more.fee, '25', 'the same fee on the open market');
  const open = await until((b) => Number(b.fees.waiting) > Number(moved.fees.waiting));
  assert.ok(Math.abs(Number(open.fees.waiting) - Number(moved.fees.waiting) - 20) < 0.001, 'and the same part of it for the site');
  const before = open.fees;
  const last = await api(`games/${game}/launch/collect`, owner.token, {});
  assert.equal(last.body.collected, before.waiting, 'from the curve and from the open market');
  await trade({ side: 'sell', amount: '20000000' });
  // a trade that slips in while the site collects leaves its fee in the box: the next collection counts it
  const box = await k.createAddressWithSeed({ baseAddress: k.address(await desk.claimer()), programAddress: t.TOKEN_PROGRAM_ADDRESS, seed: `fees-${game}` });
  const [annUsd] = await t.findAssociatedTokenPda({ owner: ann.signer.address, mint: k.address(usd), tokenProgram: t.TOKEN_PROGRAM_ADDRESS });
  const early = (await api(`games/${game}/launch`, owner.token)).body.fees.waiting;
  await v.send(ann.signer, [t.getTransferCheckedInstruction({ source: annUsd, mint: k.address(usd), destination: box, authority: ann.signer, amount: 3_000_000n, decimals: 6 })]);
  const late = (await until((b) => Number(b.fees.waiting) > Number(early))).fees.waiting;
  assert.equal(units(late, 6) - units(early, 6), 3_000_000n);
  assert.equal((await api(`games/${game}/launch/collect`, owner.token, {})).body.collected, late, 'and again, with what was late');
  const end = (await until((b) => b.fees.waiting === '0')).fees;
  assert.equal(await held(owner.address, usd), units(end.creator, 6));
  assert.equal(await held(pot, usd), units(end.rewards, 6));
  assert.equal(await held(await desk.claimer(), usd), sum([end.inference, end.platform]));
  assert.equal((await api(`games/${game}/budget`, owner.token)).body.balance, end.inference);
  books.close();
});

test('real money: only the wallet that was named collects, and nothing else opens with it', { skip }, async () => {
  const [owner, ann, boss] = await Promise.all([person(), person(), k.generateKeyPairSigner(true)]);
  const feeKeyFile = path.join(tmp, 'boss.json');
  const raw = async (key: CryptoKey, format: 'pkcs8' | 'raw') => [...new Uint8Array(await crypto.subtle.exportKey(format, key))].slice(-32);
  await writeFile(feeKeyFile, JSON.stringify([...await raw(boss.keyPair.privateKey, 'pkcs8'), ...await raw(boss.keyPair.publicKey, 'raw')]));
  const networks = [{ id: 'mainnet', name: 'Real', url: v.url, test: false, sends: false, launches: true }];
  const books = openLedger({ file: ':memory:', testCredits: false }), chain = createChain({ networks });
  const none = createLauncher({ chain, ledger: books, networks, pump: {}, feeKeyFile: path.join(tmp, 'nobody.json') });
  await assert.rejects(none.setUp('mainnet', { start: 3000, graduate: 25_000, send: true }), /cannot be read/, 'a key is never made up');
  const keeper = await person();
  const desk = createLauncher({ chain, ledger: books, networks, pump: {}, feeKeyFile, feesTo: keeper.address, origin: 'https://site.example' });
  assert.equal(await desk.claimer('mainnet'), boss.address);
  await Promise.all([owner.address, ann.address, boss.address].map((a) => v.fund(a, 1)));
  const usd = await v.token(ann.signer, ann.address, 10_000_000_000n, 6);
  const before = (await v.rpc.getBalance(boss.address).send()).value;
  assert.ok((await desk.setUp('mainnet', { quote: usd, start: 3000, graduate: 25_000, send: true, payer: ann.signer })).config);
  assert.equal((await v.rpc.getBalance(boss.address).send()).value, before, 'somebody else can pay for the terms');
  const [keeps] = await t.findAssociatedTokenPda({ owner: keeper.signer.address, mint: k.address(usd), tokenProgram: t.TOKEN_PROGRAM_ADDRESS });
  await v.send(ann.signer, [t.getCreateAssociatedTokenIdempotentInstruction({ payer: ann.signer, ata: keeps, owner: keeper.signer.address, mint: k.address(usd) })]);
  await assert.rejects(desk.setUp('mainnet', { quote: usd, start: 3000, graduate: 25_000, send: true }), /set up already/);

  const me = { id: (await api('me', owner.token)).body.id, name: 'Olive' }, game = 'realmoney1';
  const p = await desk.prepare(me, game, { network: 'mainnet', name: 'Real Coin', symbol: 'REAL', from: owner.address, website: 'site.example/play', x: 'x.com/real_coin' });
  for (const bad of [{ website: 'javascript:alert(1)' }, { website: 'http://site.example' }, { x: 'https://evil.example/real' }]) await assert.rejects(desk.prepare(me, 'badlinks01', { network: 'mainnet', name: 'Bad', symbol: 'BAD', from: owner.address, ...bad }), /link|X account/);
  assert.equal(p.fee, '0.00008', 'two signatures and the place in line');
  await desk.send(game, await owner.signTx(p.tx));
  const until = async (is: (b: any) => boolean) => { for (let i = 0; i < 80; i++) { const b = await desk.view(game, true); if (is(b)) return b as any; await new Promise((r) => setTimeout(r, 250)); } throw new Error('never came'); };
  assert.equal((await until((b) => b.launch?.status === 'done')).networks[0].test, false);
  const card = await desk.card(game);
  assert.deepEqual([card.name, card.symbol, card.website, card.twitter, card.image], ['Real Coin', 'REAL', 'https://site.example/play', 'https://x.com/real_coin', `https://site.example/api/games/${game}/coin.png`]);
  const pda = (await k.getProgramDerivedAddress({ programAddress: k.address('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'), seeds: ['metadata', k.getAddressEncoder().encode(k.address('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')), k.getAddressEncoder().encode(k.address(((await desk.view(game, false)) as any).launch.mint))] }))[0];
  const written = Buffer.from((await v.rpc.getAccountInfo(pda, { encoding: 'base64' }).send()).value.data[0], 'base64').toString('latin1');
  assert.ok(written.includes(`https://site.example/api/games/${game}/coin.json`), 'the token itself names it');
  const { prepared } = await desk.trade(game, { from: ann.address, side: 'buy', amount: '1000' });
  await v.landed((await chain.send('mainnet', await ann.signTx(prepared.tx))).signature);
  await until((b) => b.fees.waiting === '20');
  assert.equal((await desk.collect(game)).collected, '20');
  const held = async (who: string) => (await chain.holdings('mainnet', who)).tokens.find((x) => x.mint === usd)?.amount;
  assert.deepEqual([await held(boss.address), await held(keeper.address), await held(owner.address), await held((await rewardKey(game)).address)], [undefined, '12.5', '2.5', '5']);
  assert.equal(books.view(game).balance, '10', 'real fees are credits, also where test credits are not allowed');
  // switched off again: nobody new gets in, and nobody who is in gets stuck
  const offNets = networks.map((n) => ({ ...n, launches: false })), offChain = createChain({ networks: offNets });
  const off = createLauncher({ chain: offChain, ledger: books, networks: offNets, pump: {}, feeKeyFile });
  await assert.rejects(off.prepare(me, 'realmoney2', { network: 'mainnet', name: 'Late', symbol: 'LATE', from: owner.address }), /switched off here/);
  await assert.rejects(off.trade(game, { from: ann.address, side: 'buy', amount: '10' }), /switched off here/);
  assert.equal(((await off.view(game, true)) as any).market.stage, 'curve', 'it can still be seen');
  const sale = await off.trade(game, { from: ann.address, side: 'sell', amount: '100000000' });
  await v.landed((await offChain.send('mainnet', await ann.signTx(sale.prepared.tx))).signature);
  assert.notEqual((await off.collect(game)).collected, null, 'fees still arrive');
  // only what this site built goes out there: a signed transaction of somebody's own does not
  const foreign = await createChain({ networks: [{ ...networks[0]!, sends: true }] }).prepare('mainnet', me.id, { do: 'send', from: ann.address, to: owner.address, amount: '0.1' });
  for (const c of [chain, offChain]) await assert.rejects(c.send('mainnet', await ann.signTx(foreign.tx)), /switched off/);
  await assert.rejects(chain.prepare('mainnet', me.id, { do: 'send', from: ann.address, to: owner.address, amount: '0.1' }), /switched off/, 'games still cannot ask for real payments');
  books.close();
});

/** What Meteora's own machines do on the real network: moves a token whose curve is full. */
async function moveOn(url: string, mint: string) {
  const [m, w] = await Promise.all([import('@meteora-ag/dynamic-bonding-curve-sdk'), import('@solana/web3.js')]);
  const c = new w.Connection(url, 'confirmed'), dbc = new m.DynamicBondingCurveClient(c, 'confirmed');
  const pool = (await dbc.state.getPoolByBaseMint(mint))!.publicKey, helper = w.Keypair.generate();
  await v.fund(helper.publicKey.toBase58(), 1);
  await v.fund(m.deriveDbcPoolAuthority().toBase58(), 1); // it pays for the new accounts, and has coins on the real network
  const r = await dbc.migration.migrateToDammV2({ payer: helper.publicKey, pool });
  const tx = new w.Transaction().add(...r.transaction.instructions);
  tx.feePayer = helper.publicKey;
  tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash;
  tx.sign(helper, r.firstPositionNftKeypair, r.secondPositionNftKeypair);
  await v.landed(await c.sendRawTransaction(tx.serialize()));
}
