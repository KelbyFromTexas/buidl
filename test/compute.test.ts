// Model calls bought over x402. The provider and the Solana node are stand-ins on this machine; the transactions are real ones that nobody sends.
import assert from 'node:assert/strict';
import * as k from '@solana/kit';
import { findAssociatedTokenPda, getMintEncoder, identifyTokenInstruction, parseTransferCheckedInstruction, TokenInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { asStream, computeFromEnv, createCompute, MAINNET, pickTerms, PROVIDERS, turnedDown, useCompute, USDC, type ComputeOptions, type Provider } from '../genie/compute.ts';
import { genieMode, grantWish, plan } from '../genie/index.ts';
import { meter } from '../genie/metrics.ts';
import { openLedger } from '../server/ledger.ts';

const PAY_TO = PROVIDERS.usepod!.payTo;
const answer = (text = 'hello', usage = { input_tokens: 1000, output_tokens: 500 }) => ({ id: 'msg_1', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage });
type Paid = { body: any; header: any };
type Reply = (p: Paid, res: ServerResponse) => void;

let dir: string, server: ReturnType<typeof createServer>, base: string, signer: k.KeyPairSigner, facilitator: string, keyBytes: number[];
let price = 100_000, terms: (t: any) => any = (t) => t, reply: Reply;
let young: (block: string) => unknown = () => false;
let fees: number[] = [];
let paid: Paid[] = [], asked: any[] = [], chain: { signature: string; memo: string; err: unknown; blockTime: number }[] = [];
const json = (res: ServerResponse, status: number, body: unknown, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
const good: Reply = (_, res) => json(res, 200, answer(), { 'payment-response': Buffer.from(JSON.stringify({ success: true, transaction: `tx${paid.length}` })).toString('base64') });
const read = async (req: IncomingMessage) => { let s = ''; for await (const c of req) s += c; return JSON.parse(s); };

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'x402-'));
  process.env.DATA_DIR = dir;
  const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair;
  keyBytes = [...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).slice(-32), ...new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))];
  signer = await k.createKeyPairSignerFromBytes(new Uint8Array(keyBytes));
  facilitator = (await k.generateKeyPairSigner()).address;
  const mint = Buffer.from(getMintEncoder().encode({ mintAuthority: null, supply: 1n, decimals: 6, isInitialized: true, freezeAuthority: null })).toString('base64');
  server = createServer(async (req, res) => {
    const body = await read(req);
    if (req.url === '/rpc') {
      const result = body.method === 'getAccountInfo' ? { context: { slot: 1 }, value: { data: [mint, 'base64'], executable: false, lamports: 1, owner: TOKEN_PROGRAM_ADDRESS, rentEpoch: 0, space: 82 } }
        : body.method === 'getSignaturesForAddress' ? chain.map((c) => ({ slot: 1, confirmationStatus: 'finalized', ...c }))
        : body.method === 'getRecentPrioritizationFees' ? fees.map((f, i) => ({ slot: i, prioritizationFee: f }))
        : body.method === 'isBlockhashValid' ? { context: { slot: 1 }, value: young(body.params[0]) } : null;
      return json(res, 200, { jsonrpc: '2.0', id: body.id, result });
    }
    const proof = req.headers['payment-signature'];
    if (proof) { const p = { body, header: JSON.parse(Buffer.from(String(proof), 'base64').toString()) }; paid.push(p); return reply(p, res); }
    asked.push(body);
    const accept = { scheme: 'exact', network: MAINNET, asset: USDC, payTo: PAY_TO, amount: String(price), maxTimeoutSeconds: 300, extra: { feePayer: facilitator, recentBlockhash: k.getBase58Decoder().decode(new Uint8Array(32).fill(7)), lastValidBlockHeight: '99' } };
    const quote = terms({ x402Version: 2, quote_id: `q${asked.length}`, resource: { url: `${base}/v1/messages` }, accepts: [accept] });
    json(res, 402, {}, { 'payment-required': Buffer.from(JSON.stringify(quote)).toString('base64') });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { useCompute(null); server.closeAllConnections(); server.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(() => { price = 100_000; terms = (t) => t; reply = good; young = () => false; fees = []; paid = []; asked = []; chain = []; useCompute(null); });

function shop(over: Partial<ComputeOptions> = {}, provider: Partial<Provider> = {}) {
  const ledger = openLedger({ file: ':memory:', testCredits: true });
  ledger.setRules('game', { on: true, dayLimit: '20', jobLimit: '4' });
  ledger.credit('game', '10', 'reference-1');
  const compute = createCompute({ provider: { ...PROVIDERS.usepod!, endpoint: `${base}/v1/messages`, ...provider }, signer, rpcUrl: `${base}/rpc`, payments: ledger.payments, resendMs: 1, landMs: 0, perCall: 0.75, perWish: 2, perDay: 10, ...over });
  const purse = ledger.hold('game', 'wish', 'a wish')!, run = meter(purse);
  const call = (signal?: AbortSignal) => run.time('model', () => compute.client(run).messages.stream({ model: 'claude-opus-5-6', max_tokens: 8000, messages: [{ role: 'user', content: 'hi' }] }, { signal }).finalMessage(), 0.1);
  return { ledger, compute, purse, run, call, one: () => ledger.payments.recent(1)[0]! };
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} is not ${b}`);
async function transfer(p: Paid) {
  const tx = k.getTransactionDecoder().decode(Buffer.from(p.header.payload.transaction, 'base64'));
  const message = k.decompileTransactionMessage(k.getCompiledTransactionMessageDecoder().decode(tx.messageBytes));
  const moves = message.instructions.filter((i) => i.programAddress === TOKEN_PROGRAM_ADDRESS);
  assert.equal(moves.length, 1);
  assert.equal(identifyTokenInstruction(moves[0]!.data!), TokenInstruction.TransferChecked);
  const memo = message.instructions.find((i) => i.programAddress.startsWith('Memo'));
  return { ...parseTransferCheckedInstruction(moves[0] as never), feePayer: message.feePayer.address, memo: Buffer.from(memo!.data!).toString() };
}

test('one call is one transfer of the asked price, and the game pays for what was used', async () => {
  const { call, one, ledger, purse, run } = shop();
  const m = await call();
  assert.equal(m.content[0]!.type === 'text' && m.content[0].text, 'hello');
  assert.equal(asked[0].stream, false);
  const t = await transfer(paid[0]!), [to] = await findAssociatedTokenPda({ mint: k.address(USDC), owner: k.address(PAY_TO), tokenProgram: TOKEN_PROGRAM_ADDRESS });
  assert.deepEqual([t.data.amount, t.accounts.destination.address, t.accounts.authority.address, t.feePayer], [100_000n, to, signer.address, facilitator]);
  const p = one();
  assert.equal(t.memo, p.id);
  // (1000 in at $4 + 500 out at $20) a million, and the provider's tenth on top
  assert.deepEqual([p.state, p.quoted, p.cost, p.sig], ['paid', 100_000, 15_400, 'tx1']);
  near(run.m.cost!, 0.0154);
  purse.end();
  assert.equal(ledger.view('game').balance, '9.9692'); // twice the cost
  assert.equal(ledger.payments.spentToday(), 100_000); // the wallet did send all of it
});

test('leftover credit pays for the next call, and is dropped when it is refused', async () => {
  const { call, ledger } = shop();
  await call(); await call();
  assert.equal(ledger.payments.credit('usepod', signer.address), 169_200);
  await call();
  const { header } = paid[2]!;
  assert.deepEqual([header.scheme, header.quote_id, header.payer_wallet], ['balance', 'q3', signer.address]);
  assert.ok(await k.verifySignature(signer.keyPair.publicKey, k.getBase58Encoder().encode(header.proof) as k.SignatureBytes, new TextEncoder().encode('usepod-x402-spend:q3')));
  assert.equal(ledger.payments.spentToday(), 200_000);
  assert.equal(ledger.payments.credit('usepod', signer.address), 153_800);
  reply = (p, res) => (p.header.scheme === 'balance' ? json(res, 402, { error: 'no credit' }) : good(p, res));
  await call(); await call();
  assert.deepEqual(paid.slice(3).map((p) => p.header.scheme ?? 'exact'), ['balance', 'exact', 'exact']);
});

test('credit is kept in reserve, so that wishes do not wait for the chain', async () => {
  price = 660_000;
  const { compute, call, ledger } = shop({ reserve: 3 });
  const credit = () => ledger.payments.credit('usepod', signer.address);
  await Promise.all([compute.topUp(), compute.topUp()]); // one at a time
  assert.equal(paid.length, 5);
  assert.ok(credit() >= 3_000_000);
  assert.ok(paid.every((p) => p.header.payload && p.body.max_tokens === 60_000));
  await compute.topUp();
  assert.equal(paid.length, 5, 'enough is enough');
  paid = []; price = 100_000;
  await call();
  assert.equal(paid[0]!.header.scheme, 'balance');
  // it never spends past the day's limit, and trouble is not the wish's trouble
  const poor = shop({ reserve: 3, perDay: 0.05 }); paid = [];
  await poor.compute.topUp();
  assert.equal(paid.length, 0);
});

test('a payment offers more for its place in line when the chain is busy, and more with every try', async () => {
  const tips = () => paid.map((p) => { const tx = k.getTransactionDecoder().decode(Buffer.from(p.header.payload.transaction, 'base64'));
    const m = k.decompileTransactionMessage(k.getCompiledTransactionMessageDecoder().decode(tx.messageBytes));
    return Number(Buffer.from(m.instructions.find((i) => i.programAddress.startsWith('ComputeBudget') && i.data![0] === 3)!.data!).readBigUInt64LE(1)); });
  await shop().call();
  fees = [0, 0, 400_000]; await shop().call();
  assert.deepEqual(tips(), [200_000, 600_000]);
  paid = []; reply = (_, res) => json(res, 400, { error: { message: 'Solana transaction not found' } });
  await assert.rejects(shop({ landMs: 0 }).call(), /nothing was paid/);
  assert.deepEqual([...new Set(tips())], [600_000, 2_400_000, 5_000_000]);
});

test('terms that are not exactly right are never signed', async () => {
  const wrong: [string, (a: any, q: any) => void][] = [
    ['address', (a) => { a.payTo = facilitator; }], ['coin', (a) => { a.asset = facilitator; }], ['network', (a) => { a.network = 'solana:other'; }], ['scheme', (a) => { a.scheme = 'batch-settlement'; }],
    ['a share for somebody else', (a) => { a.extra.splits = [{ payTo: facilitator, amount: '1' }]; }], ['amount', (a) => { a.amount = '1e5'; }], ['page', (_, q) => { q.resource.url = 'https://elsewhere.example/'; }], ['version', (_, q) => { q.x402Version = 1; }],
  ];
  for (const [what, change] of wrong) {
    terms = (q) => { change(q.accepts[0], q); return q; };
    const { call, ledger, run } = shop();
    await assert.rejects(call(), /could not agree on a price/, what);
    assert.deepEqual([paid.length, ledger.payments.recent().length, run.m.cost], [0, 0, undefined], what);
  }
  assert.equal(pickTerms({} as never, PROVIDERS.usepod!), null);
});

test('limits for a call, a wish, a day and the game itself stop before anything is signed', async () => {
  for (const over of [{ perCall: 0.09 }, { perWish: 0.09 }, { perDay: 0.09 }]) await assert.rejects(shop(over).call(), /budget/);
  price = 700_000;
  const poor = shop();
  poor.purse.spend(1.5); // of the 2 that its 4 are worth
  await assert.rejects(poor.call(), /budget/);
  assert.equal(paid.length, 0);
  price = 100_000;
  const day = shop({ perDay: 0.25 }, { credit: false });
  await day.call(); await day.call();
  await assert.rejects(day.call(), /budget/);
  assert.equal(paid.length, 2);
});

test('a block that was too old is signed again, and costs nothing', async () => {
  let n = 0;
  reply = (p, res) => (++n < 3 ? json(res, 402, { code: 'PAYMENT_INVALID', error: 'verification failed', invalidMessage: 'Blockhash not found' }) : good(p, res));
  const { call, ledger, run } = shop();
  await call();
  assert.deepEqual(ledger.payments.recent().map((p) => p.state).sort(), ['free', 'free', 'paid']);
  assert.equal(ledger.payments.spentToday(), 100_000);
  near(run.m.cost!, 0.0154);
});

test('an empty wallet is said plainly, and is not a payment', async () => {
  for (const [status, message] of [[402, 'Payment verification failed: insufficient_funds'], [400, 'x402 Solana broadcast rejected: Transaction simulation failed: Error processing Instruction 2: invalid account data for instruction']] as const) {
    reply = (_, res) => json(res, status, { error: { message } });
    const { call, one, run } = shop();
    await assert.rejects(call(), /no money left/);
    assert.equal(one().state, 'free');
    near(run.m.cost!, 0);
  }
  assert.equal(paid.length, 2);
  // it may have landed the first time
  assert.equal(turnedDown(400, 'Transaction simulation failed: This transaction has already been processed'), null);
  assert.equal(turnedDown(402, 'Payment settlement failed: insufficient_funds'), null);
});

test('paid without an answer: the wish stops, the game is not charged, and the chain settles it', async () => {
  for (const landed of [true, false]) {
    reply = (_, res) => json(res, 502, 'no');
    paid = []; chain = [];
    const { call, compute, ledger, purse, one, run } = shop();
    await assert.rejects(call(), /did not arrive/);
    await assert.rejects(run.time('model', () => compute.client(run).messages.create({ model: 'claude-opus-5-6', max_tokens: 10, messages: [] })), /did not arrive/);
    assert.equal(paid.length, 2);
    assert.deepEqual(paid[0], paid[1]); // the same signature, so it can only be paid once
    assert.equal(one().state, 'review');
    assert.match(one().note, /502/);
    near(run.m.cost!, 0);
    purse.end();
    assert.equal(ledger.view('game').balance, '10');
    const id = ledger.payments.waiting().at(-1)!.id;
    if (landed) chain = [{ signature: 'S'.repeat(88), memo: `[32] ${id}`, err: null, blockTime: Date.now() / 1000 }];
    await compute.review(Date.now() + 60_000);
    assert.equal(ledger.payments.get(id)!.state, 'review'); // too early to say
    await compute.review(Date.now() + 5 * 60_000);
    assert.equal(ledger.payments.get(id)!.state, landed ? 'paid' : 'review');
    await compute.review(Date.now() + 20 * 60_000);
    assert.equal(ledger.payments.get(id)!.state, landed ? 'paid' : 'free');
    assert.equal(ledger.view('game').balance, '10');
  }
});

test('a payment that did not get through is sent once more, unchanged', async () => {
  let n = 0;
  reply = (p, res) => (++n === 1 ? json(res, 400, { error: { message: 'could not confirm the transaction' } }) : good(p, res));
  const { call, ledger, run } = shop();
  await call();
  assert.deepEqual(paid[0], paid[1]);
  assert.deepEqual(ledger.payments.recent().map((p) => p.state), ['paid']);
  near(run.m.cost!, 0.0154);
  // a provider without that promise is never sent the same payment twice
  n = 0; paid = [];
  await assert.rejects(shop({}, { resend: false }).call(), /did not arrive/);
  assert.equal(paid.length, 1);
});

test('a payment the chain left out is made anew, but only once it can no longer land', async () => {
  const missing: Reply = (_, res) => json(res, 400, { error: { message: 'bad request: Solana transaction not found or not yet confirmed', type: 'bad_request' } });
  const sigs = () => paid.map((p) => p.header.payload.transaction);
  // it lands late: the same payment is asked about until then
  let n = 0;
  young = () => true;
  reply = (p, res) => (++n < 4 ? missing : good)(p, res);
  let s = shop({ landMs: 5_000 });
  await s.call();
  assert.equal(new Set(sigs()).size, 1);
  assert.deepEqual(s.ledger.payments.recent().map((p) => p.state), ['paid']);
  // it can never land any more: one new payment, and the wish pays for that one only
  let checks = 0; const blocks: string[] = [];
  young = (block) => { blocks.push(block); return ++checks < 3; };
  paid = []; let bad = '';
  reply = (p, res) => { bad ||= p.header.payload.transaction; return (p.header.payload.transaction === bad ? missing : good)(p, res); };
  s = shop({ landMs: 200 });
  await new Promise((r) => setTimeout(r, 1)); await s.call();
  assert.equal(new Set(sigs()).size, 2);
  assert.ok(checks >= 3 && blocks.every((b) => b === k.getBase58Decoder().decode(new Uint8Array(32).fill(7))));
  assert.deepEqual(s.ledger.payments.recent().map((p) => p.state).sort(), ['free', 'paid']);
  near(s.run.m.cost!, 0.0154);
  // it did land, or nobody can say: never a second payment
  for (const say of ['landed', 'unknown']) {
    paid = []; chain = [];
    young = () => (say === 'landed' ? false : undefined);
    reply = (p, res) => { if (say === 'landed') chain = [{ signature: 'S'.repeat(88), memo: `[32] ${s.one().id}`, err: null, blockTime: Date.now() / 1000 }]; missing(p, res); };
    s = shop({ landMs: 40 });
    await assert.rejects(s.call(), /did not arrive/);
    assert.equal(new Set(sigs()).size, 1, say);
    assert.equal(s.one().state, 'review');
  }
  // the chain keeps leaving them out: it stops, and says that nothing was paid
  paid = []; chain = []; young = () => false; reply = missing;
  s = shop({ landMs: 20 });
  await assert.rejects(s.call(), /nothing was paid/);
  assert.equal(new Set(sigs()).size, 4);
  near(s.run.m.cost!, 0);
});

test('a cancelled call stays charged unless the chain says it was never paid: then the game is paid back once', async () => {
  const stop = new AbortController();
  reply = () => stop.abort();
  const { call, compute, ledger, purse, one } = shop();
  await assert.rejects(call(stop.signal));
  assert.deepEqual([one().state, one().note], ['review', 'cancelled']);
  await compute.review(Date.now() + 20 * 60_000);
  assert.equal(one().state, 'review'); // the work is still open
  purse.end();
  assert.equal(ledger.view('game').balance, '9.8');
  await compute.review(Date.now() + 20 * 60_000); await compute.review(Date.now() + 20 * 60_000);
  assert.equal(one().state, 'free');
  assert.equal(ledger.view('game').balance, '10');
  assert.equal(ledger.view('game').lines[0]!.kind, 'refund');
});

test('after a crash a payment under way waits for the chain', () => {
  const file = path.join(dir, 'crash.sqlite'), first = openLedger({ file, testCredits: true });
  const p = { job: null, provider: 'usepod', model: 'm', wallet: 'w', quoted: 5 };
  first.payments.open({ ...p, id: 'a', how: 'chain' }, 100); first.payments.open({ ...p, id: 'b', how: 'credit' }, 100);
  assert.equal(first.payments.open({ ...p, id: 'c', how: 'chain', quoted: 96 }, 100), false);
  first.close();
  const again = openLedger({ file, testCredits: true });
  assert.deepEqual([again.payments.get('a')!.state, again.payments.get('b')!.state, again.payments.get('c')], ['review', 'lost', undefined]);
  again.close();
});

test('a streaming provider is passed through, its ceiling is the cost, and a stand-in model is refused', async () => {
  const br = { ...PROVIDERS.blockrun!, payTo: PAY_TO };
  reply = async (_, res) => { const s = asStream(answer('streamed') as never); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(await s.text()); };
  const a = shop({}, { ...br, endpoint: `${base}/v1/messages` });
  const m = await a.call();
  assert.equal(m.content[0]!.type === 'text' && m.content[0].text, 'streamed');
  assert.deepEqual([asked[0].stream, asked[0].model, a.one().cost], [true, 'anthropic/claude-opus-5.5', 100_000]);
  near(a.run.m.cost!, 0.1);
  reply = (_, res) => json(res, 200, answer(), { 'x-settlement-skipped': 'free-fallback' });
  const b = shop({}, { ...br, endpoint: `${base}/v1/messages` });
  await assert.rejects(b.call(), /model unavailable/);
  assert.equal(b.one().state, 'free');
  near(b.run.m.cost!, 0);
});

test('a whole message survives being turned into a stream', async () => {
  const content = [{ type: 'thinking', thinking: 'hm', signature: 'sig' }, { type: 'text', text: 'ok', citations: null }, { type: 'tool_use', id: 't', name: 'write_game', input: { code: 'a\n"b"' }, caller: { type: 'direct' } }];
  reply = (_, res) => json(res, 200, { ...answer(), content, stop_reason: 'tool_use' });
  const m = await shop().call();
  assert.equal(m.stop_reason, 'tool_use');
  assert.deepEqual(m.content.map((b: any) => b.thinking ?? b.text ?? b.input), ['hm', 'ok', { code: 'a\n"b"' }]);
  assert.equal((m.content[0] as any).signature, 'sig');
  assert.equal(m.usage.output_tokens, 500);
});

test('replies are only as long as the work needs and the money allows', () => {
  const { compute, run, purse } = shop({ maxTokens: 32_000 });
  const ask = (codeChars: number, cutOffs = 0) => compute.replyTokens({ model: 'claude-opus-5-6', codeChars, request: 'x', cutOffs, meter: run });
  assert.deepEqual([ask(300), ask(30_000), ask(30_000, 1)], [16_000, 18_000, 32_000]);
  purse.spend(1.8); // 0.2 left
  assert.ok(ask(30_000) < 9_100);
  purse.spend(0.15);
  assert.throws(() => ask(300), /budget/);
});

test('a whole wish and a plan are bought this way, and nothing falls back to another account', async (t) => {
  const { compute, ledger, purse } = shop();
  const old = { ...process.env };
  t.after(() => { process.env = old; });
  Object.assign(process.env, { GENIE_X402: 'usepod', ANTHROPIC_API_KEY: 'must-not-be-used' });
  assert.equal(genieMode(), 'off');
  useCompute(compute);
  assert.equal(genieMode(), 'api');
  reply = (_, res) => json(res, 200, answer('["Make a hill", "Add a coin"]'));
  assert.equal((await plan('a hill with a coin', undefined, purse)).length, 2);
  const code = "export default { title: 'b', setup() {}, update() {} };\n";
  const turns = [[{ type: 'tool_use', id: 't1', name: 'write_game', input: { code } }], [{ type: 'tool_use', id: 't2', name: 'test_game', input: {} }], [{ type: 'text', text: 'Rebuilt it.' }]];
  reply = (p, res) => { const content = p.body.tools ? turns.shift()! : [{ type: 'text', text: '{"route":"deep"}' }]; json(res, 200, { ...answer(), content, stop_reason: content[0]!.type === 'tool_use' ? 'tool_use' : 'end_turn' }); };
  const seen: any[] = [];
  const r = await grantWish({ gameId: 'abcdefghij', code: "export default { title: 'a', setup() {}, update() {} };\n", wish: 'rebuild the whole world as a stormy sea with ships', history: [], purse, onEvent: () => {} },
    { test: async (c, o) => { seen.push(o); return { ok: c.includes("'b'") , errors: [], screenshot: Buffer.from([0xff, 0xd8]) }; } });
  assert.equal(r.code, code);
  const last = paid.at(-1)!.body;
  assert.equal(last.messages.at(-1).content[0].content[1].source.media_type, 'image/jpeg');
  assert.ok(last.max_tokens <= 16_000 && !JSON.stringify(last.tools).includes('eager'));
  assert.ok(ledger.payments.recent().every((p) => p.state === 'paid' && p.job === purse.id));
});

test('settings that are missing or odd leave it off', async () => {
  const { ledger } = shop(), key = path.join(dir, 'key.json');
  await writeFile(key, JSON.stringify(keyBytes));
  const make = (env: Record<string, string>, rpc: string | undefined = 'http://127.0.0.1:1') => computeFromEnv(ledger.payments, rpc, { GENIE_X402: 'usepod', GENIE_X402_KEY_FILE: key, ...env });
  assert.equal((await make({})).wallet, signer.address);
  await assert.rejects(make({ GENIE_X402: 'constructor' }), /must be one of/);
  await assert.rejects(make({ GENIE_X402_KEY_FILE: '' }), /missing/);
  await assert.rejects(make({ GENIE_X402_DAY_USD: 'lots' }), /amount in dollars/);
  await assert.rejects(make({ GENIE_X402_MAX_TOKENS: '99999' }), /3000 to 64000/);
  await assert.rejects(make({ FEE_KEY_FILE: key }), /must not be the wallet/);
  await assert.rejects(computeFromEnv(ledger.payments, undefined, { GENIE_X402: 'usepod' }), /mainnet/);
});
