// A game's token on pump.fun's real programs, on a private chain: the launch in $PUMP, trades, and every share of the 1%.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import * as k from '@solana/kit';
import * as t from '@solana-program/token';
import { createChain, units } from '../server/chain.ts';
import { createLauncher, divideDollars, dividePump, retire } from '../server/launch.ts';
import { openLedger, POOL } from '../server/ledger.ts';
import { ataOf, PUMP_ON, T22 } from '../server/pump.ts';
import { rewardKey } from '../server/tokens.ts';
import { challenge, prove } from '../server/wallets.ts';
import { hasPump, hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');
const skip = hasValidator && hasPump ? false : 'needs a test chain with pump.fun on it';
const { quote: PUMP, usd: USDC } = PUMP_ON.mainnet!;
let tmp: string, v: Awaited<ReturnType<typeof startValidator>>, ann: k.KeyPairSigner;
before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'pump-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  await mkdir(path.join(tmp, 'data'), { recursive: true });
  if (skip) return;
  ann = await k.generateKeyPairSigner();
  v = await startValidator({ pump: ann.address });
});
after(async () => { await v?.stop(); await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

test('every share of a $PUMP fee adds up, whatever the amount', () => {
  for (const n of [1n, 3n, 7n, 9n, 999_999n, 1_000_001n, 123_456_789n]) {
    const s = dividePump(n), d = divideDollars(n);
    assert.equal(s.creator + s.platform + s.sell, n);
    assert.equal(d.inference + d.rewards, n);
    assert.ok(s.sell >= n / 2n && s.creator >= s.platform);
  }
  // 1% of 1000 traded is 10: 3 for the creator, 2 for the platform, 5 sold for the genie and the players
  assert.deepEqual(dividePump(10_000_000n), { creator: 3_000_000n, platform: 2_000_000n, sell: 5_000_000n });
});

test('a pump.fun coin is launched, traded and shared out, on the curve and after it', { skip }, async () => {
  const [owner, boss, keeper] = await Promise.all([1, 2, 3].map(() => k.generateKeyPairSigner(true)));
  const raw = async (key: CryptoKey, format: 'pkcs8' | 'raw') => [...new Uint8Array(await crypto.subtle.exportKey(format, key))].slice(-32);
  const feeKeyFile = path.join(tmp, 'boss.json');
  await writeFile(feeKeyFile, JSON.stringify([...await raw(boss!.keyPair.privateKey, 'pkcs8'), ...await raw(boss!.keyPair.publicKey, 'raw')]));
  const networks = [{ id: 'mainnet', name: 'Real', url: v.url, test: false, sends: false, launches: true }];
  const books = openLedger({ file: ':memory:', testCredits: false }), chain = createChain({ networks });
  const desk = createLauncher({ chain, ledger: books, networks, feeKeyFile, feesTo: keeper!.address, origin: 'https://buidl.alpha-frontier-funnel.workers.dev' });
  await Promise.all([owner!, ann, boss!].map((a) => v.fund(a.address, 2)));
  const c = challenge('https://site.example', owner!.address, null);
  const me = await prove(c.nonce, Buffer.from(await k.signBytes(owner!.keyPair.privateKey, new TextEncoder().encode(c.text))).toString('base64'), null), game = 'pumpgame01', other = 'pumpgame02';
  const sign = async (who: k.KeyPairSigner, tx: string) => k.getBase64EncodedWireTransaction(await k.partiallySignTransaction([who.keyPair], k.getTransactionDecoder().decode(Buffer.from(tx, 'base64'))) as never) as string;
  const held = async (who: string, mint: string, program?: k.Address) => (await chain.held('mainnet', await ataOf(who, mint, program))) ?? 0n;
  const until = async (id: string, is: (b: any) => boolean) => { for (let i = 0; i < 80; i++) { const b = await desk.view(id, true); if (is(b)) return b as any; await new Promise((r) => setTimeout(r, 250)); } throw new Error('never came'); };
  const launch = async (id: string, name: string, symbol: string) => {
    const p = await desk.prepare(me, id, { network: 'mainnet', name, symbol, from: owner!.address, website: 'site.example', x: '@real' });
    await desk.send(id, await sign(owner!, p.tx));
    return until(id, (b) => b.launch?.status === 'done');
  };
  const trade = async (id: string, body: object, who = ann) => {
    const r = await desk.trade(id, { from: who.address, ...body });
    await v.landed((await chain.send('mainnet', await sign(who, r.prepared.tx))).signature);
    return r;
  };

  assert.deepEqual((await desk.view(game, true)).networks.map((n) => n.coin), ['PUMP']);
  const born = await launch(game, 'A name that is thirty-two long..', 'TENLETTERS'); // the longest that is allowed still fits
  const mint = born.launch.mint;
  assert.deepEqual([born.launch.coin, born.market.stage], ['PUMP', 'curve']);
  assert.ok(born.market.value > 500 && born.market.value < 20_000, `starts at ${born.market.value}`);
  assert.equal((await chain.token('mainnet', mint)).symbol, 'TENLETTERS', 'its own name is read');
  await launch(other, 'Other', 'OTHER');

  const before = await held(ann.address, PUMP, T22);
  const bought = await trade(game, { side: 'buy', amount: '100000' });
  assert.equal(before - await held(ann.address, PUMP, T22), 100_000_000_000n, 'pays what was said');
  assert.ok(await held(ann.address, mint, T22) >= units(bought.atLeast, 6));
  assert.ok(Math.abs(Number(bought.fee) - 100_000 * 0.0195 / 1.0195) < 1, `1% and pump.fun's 0.95%, not ${bought.fee}`);
  const { fees } = await until(game, (b) => b.fees.waiting !== '0');
  assert.ok(Math.abs(Number(fees.waiting) - 100_000 / 1.0195 * 0.01) < 1, `1% of it waits here, not ${fees.waiting}`);
  assert.equal((await until(other, () => true)).fees.waiting, '0', 'another game of the same site sees none of it');
  await assert.rejects(desk.trade(game, { from: ann.address, side: 'buy', amount: '10', atLeast: '900000000' }), 'a promise that cannot be kept is not sent');

  const pot = (await rewardKey(game)).address, start = await held(owner!.address, PUMP, T22);
  const both = await Promise.all([1, 2, 3].map(() => desk.collect(game)));
  assert.equal(both.filter((r) => r.collected).length, 1, 'asked three times at once, collected once');
  const got = units(both.find((r) => r.collected)!.collected, 6);
  assert.equal(got, units(fees.waiting, 6));
  const check = async () => {
    const c = books.claimed(game), second = books.claimed(other); // one creator, one platform, two games
    assert.equal(await held(owner!.address, PUMP, T22) - start, units(c.creatorCoins, 6) + sum(second.creatorCoins), 'the books say what the chain says');
    assert.equal(await held(pot, USDC), units(c.rewards, 6));
    assert.equal(await held(keeper!.address, USDC), units(c.inference, 6) + sum(second.inference));
    assert.equal(books.view(game).balance, c.inference, 'the genie can work with it');
    assert.equal(await held(boss!.address, USDC) + await held(boss!.address, PUMP, T22), 0n, 'nothing stays with the key that collects');
  };
  assert.equal(await held(owner!.address, PUMP, T22) - start, got * 3n / 10n, '0.3% of the 1%');
  assert.equal(await held(keeper!.address, PUMP, T22), got / 5n, '0.2% of the 1%');
  await check();
  assert.deepEqual(await desk.collect(game), { collected: null }, 'nothing twice');

  const sold = await trade(game, { side: 'sell', amount: bought.atLeast });
  assert.ok(Number(sold.out) > 90_000 && Number(sold.out) < 97_000, `in and out costs two fees, got ${sold.out}`);
  assert.notEqual((await desk.collect(game)).collected, null, 'a sale pays too');
  await check();

  // taken off its game: another token can follow, and the old one keeps its card and its fees
  await desk.trade(other, { from: ann.address, side: 'buy', amount: '100000' }).then(async (r) => v.landed((await chain.send('mainnet', await sign(ann, r.prepared.tx))).signature));
  assert.equal((await retire(other)).symbol, 'OTHER');
  await assert.rejects(retire(other), /no launched token/);
  assert.equal((await desk.view(other, true)).launch, null);
  assert.equal((await launch(other, 'Second', 'TENLETTER2')).launch.symbol, 'TENLETTER2');
  assert.deepEqual([(await desk.card(other)).symbol, (await desk.card(other, 2)).symbol], ['OTHER', 'TENLETTER2']);
  await assert.rejects(desk.card(other, 3), /no token/);
  assert.equal(books.claimed(other).times, 0);
  await desk.collectAll();
  assert.equal(books.claimed(other).times, 1, 'the old token still pays its shares');

  // switched off: nobody new gets in, and nobody who is in gets stuck
  const offNets = networks.map((n) => ({ ...n, launches: false })), offChain = createChain({ networks: offNets });
  const off = createLauncher({ chain: offChain, ledger: books, networks: offNets, feeKeyFile, feesTo: keeper!.address });
  await assert.rejects(off.prepare(me, 'pumpgame03', { network: 'mainnet', name: 'Late', symbol: 'LATE', from: owner!.address }), /switched off here/);
  await assert.rejects(off.trade(game, { from: ann.address, side: 'buy', amount: '10' }), /switched off here/);
  await off.trade(game, { from: ann.address, side: 'sell', amount: '100' });
  // another key can never collect, nor take the coin for its own
  const thief = createLauncher({ chain, ledger: books, networks, feeKeyFile: await (async () => { const f = path.join(tmp, 'thief.json'), x = await k.generateKeyPairSigner(true); await writeFile(f, JSON.stringify([...await raw(x.keyPair.privateKey, 'pkcs8'), ...await raw(x.keyPair.publicKey, 'raw')])); return f; })() });
  await assert.rejects(thief.collect(game), /not the one they were promised to/);

  // the rest of the curve is bought; pump.fun then moves the coin, which here the test does for it
  await trade(game, { side: 'buy', amount: '9000000' });
  await until(game, (b) => b.market.stage === 'moving');
  await assert.rejects(desk.trade(game, { from: ann.address, side: 'buy', amount: '1' }), /moving to the open market/);
  await moveOn(mint);
  const open = await until(game, (b) => b.market.stage === 'open');
  assert.ok(open.market.value > born.market.value * 5, `worth more by then: ${open.market.value}`);
  assert.notEqual((await desk.collect(game)).collected, null, 'what the curve still owed');
  await check();
  const quiet = (await until(game, () => true)).fees.waiting;
  const more = await trade(game, { side: 'sell', amount: '5000000' });
  assert.ok(Number(more.out) > 0);
  const some = await until(game, (b) => Number(b.fees.waiting) > Number(quiet));
  const gross = Number(more.out) + Number(more.fee);
  assert.ok(Math.abs((Number(some.fees.waiting) - Number(quiet)) / gross - 0.01) < 0.0005, 'the same 1% on the open market');
  await trade(game, { side: 'buy', amount: '50000' });
  assert.notEqual((await desk.collect(game)).collected, null);
  await check();
  books.close();
});

test('of the main token everything becomes free wishes', { skip }, async () => {
  const [owner, boss, keeper] = await Promise.all([1, 2, 3].map(() => k.generateKeyPairSigner(true)));
  const raw = async (key: CryptoKey, format: 'pkcs8' | 'raw') => [...new Uint8Array(await crypto.subtle.exportKey(format, key))].slice(-32);
  const feeKeyFile = path.join(tmp, 'boss2.json'), game = 'maingame01';
  await writeFile(feeKeyFile, JSON.stringify([...await raw(boss!.keyPair.privateKey, 'pkcs8'), ...await raw(boss!.keyPair.publicKey, 'raw')]));
  const networks = [{ id: 'mainnet', name: 'Real', url: v.url, test: false, sends: false, launches: true }];
  const books = openLedger({ file: ':memory:', testCredits: false, pool: { job: 1, day: 1 } }), chain = createChain({ networks });
  const desk = createLauncher({ chain, ledger: books, networks, feeKeyFile, feesTo: keeper!.address, mainGame: game }), vault = (await desk.poolWallet())!;
  assert.ok(![owner!.address, boss!.address, keeper!.address].includes(vault as never), 'a wallet of its own');
  await Promise.all([owner!, ann, boss!].map((x) => v.fund(x.address, 2)));
  const c = challenge('https://site.example', owner!.address, null);
  const me = await prove(c.nonce, Buffer.from(await k.signBytes(owner!.keyPair.privateKey, new TextEncoder().encode(c.text))).toString('base64'), null);
  const sign = async (who: k.KeyPairSigner, tx: string) => k.getBase64EncodedWireTransaction(await k.partiallySignTransaction([who.keyPair], k.getTransactionDecoder().decode(Buffer.from(tx, 'base64'))) as never) as string;
  const held = async (who: string, mint: string, program?: k.Address) => (await chain.held('mainnet', await ataOf(who, mint, program))) ?? 0n;
  const until = async (is: (b: any) => boolean) => { for (let i = 0; i < 80; i++) { const b = await desk.view(game, true); if (is(b)) return b as any; await new Promise((r) => setTimeout(r, 250)); } throw new Error('never came'); };

  assert.equal(await desk.mainCoin(), null);
  const p = await desk.prepare(me, game, { network: 'mainnet', name: 'Pump Engine', symbol: 'pENGINE', from: owner!.address });
  await desk.send(game, await sign(owner!, p.tx));
  const born = await until((b) => b.launch?.status === 'done');
  assert.deepEqual([born.launch.main, await desk.mainCoin()], [true, { game, mint: born.launch.mint, symbol: 'pENGINE' }]);
  const r = await desk.trade(game, { from: ann.address, side: 'buy', amount: '100000' });
  await v.landed((await chain.send('mainnet', await sign(ann, r.prepared.tx))).signature);
  const { fees } = await until((b) => b.fees.waiting !== '0'), start = await held(owner!.address, PUMP, T22);
  assert.equal((await desk.collect(game)).collected, fees.waiting);
  const got = await held(vault, USDC), pool = books.poolView();
  assert.ok(Math.abs(Number(got) / 1e6 / fees.waitingDollars - 1) < 0.05, `all of it was sold: ${got} of ${fees.waitingDollars}`);
  assert.equal(units(pool.left, 6), got, 'the pool holds what the wallet holds');
  assert.equal(books.view(game).balance, '0');
  assert.deepEqual([await held(owner!.address, PUMP, T22) - start, await held(keeper!.address, USDC), await held(keeper!.address, PUMP, T22), await held((await rewardKey(game)).address, USDC), await held(boss!.address, USDC)], [0n, 0n, 0n, 0n, 0n], 'nobody else gets any');
  assert.deepEqual(await desk.collect(game), { collected: null }, 'nothing twice');

  // what wishes use goes on to the site's wallet, and only that
  assert.equal(await desk.forwardUsed(), null, 'nothing used yet');
  const work = (who: string, dollars: number) => { const w = books.hold(POOL, 'wish', 'x', undefined, books.poolSpender(who)!)!; w.spend(dollars); w.end(); };
  work('ann', 0.6);
  assert.equal(await desk.forwardUsed(), null, 'under a dollar waits');
  work('bob', 0.7);
  const sent = await Promise.all([1, 2, 3].map(() => desk.forwardUsed()));
  assert.deepEqual(sent.filter(Boolean), ['1.3'], 'asked three times at once, sent once');
  assert.deepEqual([await held(keeper!.address, USDC), await held(vault, USDC)], [1_300_000n, got - 1_300_000n]);
  assert.equal(units(books.poolView().left, 6), await held(vault, USDC), 'the wallet still holds what the pool has left');
  // one that never arrived is sent again; one that may still arrive is not
  work('cat', 1);
  books.forwardSent({ sig: k.getBase58Decoder().decode(crypto.getRandomValues(new Uint8Array(64))), network: 'mainnet', amount: 1_000_000n, valid: '1' });
  for (let i = 0; i < 10 && (await held(keeper!.address, USDC)) < 2_300_000n; i++) await desk.forwardUsed();
  assert.deepEqual([await held(keeper!.address, USDC), books.poolDue()], [2_300_000n, 0n]);
  books.close();
});

const sum = (n: string) => (n === '0' ? 0n : units(n, 6));
/** What pump.fun's own machines do on the real network: moves a coin whose curve is full. */
async function moveOn(mint: string) {
  const [p, w] = await Promise.all([import('@pump-fun/pump-sdk'), import('@solana/web3.js')]);
  const c = new w.Connection(v.url, 'confirmed'), online = new p.OnlinePumpSdk(c as never), helper = w.Keypair.generate(), m = new w.PublicKey(mint) as never;
  await v.fund(helper.publicKey.toBase58(), 2);
  const [global, curve] = await Promise.all([online.fetchGlobal(), online.fetchBondingCurve(mint)]);
  const ix = await p.PUMP_SDK.migrateV2Instruction({ withdrawAuthority: global.withdrawAuthority, mint: m, user: helper.publicKey, quoteMint: curve.quoteMint, quoteTokenProgram: new w.PublicKey(T22), baseTokenProgram: new w.PublicKey(T22), tokenProgram: new w.PublicKey(T22) } as never);
  const msg = new w.TransactionMessage({ payerKey: helper.publicKey, recentBlockhash: (await c.getLatestBlockhash()).blockhash, instructions: [w.ComputeBudgetProgram.setComputeUnitLimit({ units: 900_000 }), ...[ix].flat() as never[]] }).compileToV0Message();
  const tx = new w.VersionedTransaction(msg);
  tx.sign([helper]);
  await v.landed(await c.sendRawTransaction(tx.serialize()));
}
