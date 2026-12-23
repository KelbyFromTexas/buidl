// Paying USDC into a game's budget: only the payment that was asked for counts, once, when it has landed.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import * as k from '@solana/kit';
import { chromium } from 'playwright-core';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';
import { startServers } from '../server/app.ts';
import { openLedger } from '../server/ledger.ts';
import { fakeWallet } from './fake-wallet.ts';
import { hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');

test('the books take a payment once, and only the one that was asked for', () => {
  const l = openLedger({ file: ':memory:', testCredits: true });
  const open = (id: string) => l.depositOpen({ id, game: 'g', network: 'n', amount: 5_000_000n, hash: `h${id}`, valid: '9' });
  open('a');
  assert.equal(l.depositSent('g', 'a', 'other', 's'), null, 'another transaction');
  assert.equal(l.depositSent('x', 'a', 'ha', 's'), null, 'another game');
  l.depositEnd('a', 'done');
  assert.equal(l.view('g').balance, '0', 'never sent, never counted');
  assert.equal(l.depositSent('g', 'a', 'ha', 'sig1')!.sig, 'sig1');
  assert.equal(l.depositSent('g', 'a', 'ha', 'sig2')!.sig, 'sig1', 'the first signature stays');
  assert.equal(l.view('g').coming, '5');
  open('b'); open('c');
  assert.deepEqual([l.deposit('a')!.state, l.deposit('b'), l.deposit('c')!.state], ['sent', null, 'open'], 'asking again forgets only what was not sent');
  l.depositEnd('a', 'done'); l.depositEnd('a', 'done'); l.depositEnd('a', 'failed');
  assert.deepEqual([l.view('g').balance, l.view('g').coming, l.view('g').lines.length], ['5', '0', 1]);
  l.depositSent('g', 'c', 'hc', 'sig3'); l.depositEnd('c', 'expired');
  assert.equal(l.view('g').balance, '5');
  l.close();
});

test('an owner adds USDC, in the browser and over the API', { skip: hasValidator && existsSync(path.join(root, 'web', 'dist', 'index.html')) ? false : 'needs a test chain and the built site' }, async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  const tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'funding-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  const [v, browser] = await Promise.all([startValidator(), chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--mute-audio'] })]);
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => null, chain: { networks: [{ id: 'localnet', name: 'Test chain', url: v.url, test: true, sends: true }, { id: 'mainnet', name: 'Real', url: 'http://127.0.0.1:1', test: false, sends: true }] } });
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const raw = [...publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)];
    const signer = await k.createKeyPairSignerFromBytes(new Uint8Array([...privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32), ...raw]));
    await v.fund(signer.address, 5);
    const usd = await v.token(signer, signer.address, 100_000_000n, 6);
    await writeFile(path.join(tmp, 'launch.json'), JSON.stringify({ localnet: { config: '', quote: usd } }));

    const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(NO_POINTER_LOCK);
    await page.addInitScript(fakeWallet, { jwk: privateKey.export({ format: 'jwk' }), address: signer.address as string, raw });
    await page.goto(s.appOrigin);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Test wallet' }).click();
    await page.locator('a.who', { hasText: signer.address.slice(0, 4) }).waitFor();
    const token = await page.evaluate(() => JSON.parse(localStorage.getItem('genie.session')!).token as string);
    const api = async (p: string, body?: object, who = token) => {
      const r = await fetch(`${s.appOrigin}/api/${p}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${who}` }, body: body && JSON.stringify(body) });
      return { status: r.status, body: await r.json() as any };
    };
    const g = (await api('games', { title: 'Lamp town' })).body.id, other = (await api('games', { title: 'Another' })).body.id;

    // over the API
    const want = { network: 'localnet', from: signer.address, amount: '20' };
    assert.equal((await api(`games/${g}/budget/deposit`, { ...want, network: 'mainnet' })).status, 403, 'no real money before the review');
    for (const amount of ['0.5', '1001', '-3', 'x']) assert.equal((await api(`games/${g}/budget/deposit`, { ...want, amount })).status, 400, amount);
    assert.match((await api(`games/${g}/budget/deposit`, { ...want, amount: '500' })).body.error, /not enough/);
    const guest = (await (await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', body: '{}' })).json() as any).token;
    assert.ok(guest);
    assert.ok([403, 404].includes((await api(`games/${g}/budget/deposit`, want, guest)).status), 'only the owner');
    const key = (await api('keys', { name: 'tool', scopes: ['read', 'edit', 'wish', 'publish'] })).body.key;
    assert.match(key, /^gk_/);
    assert.equal((await api(`games/${g}/budget/deposit`, want, key)).status, 403, 'and no access key');
    const signTx = async (tx: string) => k.getBase64EncodedWireTransaction(await k.partiallySignTransaction([signer.keyPair], k.getTransactionDecoder().decode(Buffer.from(tx, 'base64'))) as never) as string;
    const d = (await api(`games/${g}/budget/deposit`, want)).body, e = (await api(`games/${other}/budget/deposit`, want)).body;
    const [mine, theirs] = await Promise.all([signTx(d.prepared.tx), signTx(e.prepared.tx)]);
    assert.notEqual(mine, theirs, 'two equal payments are still two');
    assert.equal((await api(`games/${g}/budget/deposit/${d.id}`, { tx: theirs })).status, 400, 'the payment of another game');
    assert.equal((await api(`games/${g}/budget/deposit/${d.id}`, { tx: d.prepared.tx })).status, 400, 'not signed');
    await Promise.all([1, 2, 3].map(() => api(`games/${g}/budget/deposit/${d.id}`, { tx: mine })));
    let status = '';
    for (let i = 0; i < 60 && status !== 'done'; i++) { await new Promise((r) => setTimeout(r, 250)); status = (await api(`games/${g}/budget/deposit/${d.id}`)).body.status; }
    assert.equal(status, 'done');
    await api(`games/${g}/budget/deposit/${d.id}`, { tx: mine });
    const b = (await api(`games/${g}/budget`)).body;
    assert.deepEqual([b.balance, b.coming, b.lines.length, b.usdc.map((n: any) => n.id)], ['20', '0', 1, ['localnet']]);
    assert.equal((await api(`games/${other}/budget`)).body.balance, '0');
    assert.equal((await api(`games/${other}/budget/deposit/${d.id}`)).status, 404);

    // in the browser
    await page.goto(`${s.appOrigin}/g/${g}`);
    await page.getByRole('button', { name: 'Budget', exact: true }).click();
    await page.getByLabel('USDC to add').fill('10');
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'f1.png') });
    await page.getByRole('button', { name: /^Add USDC/ }).click();
    const desk = page.getByRole('dialog', { name: 'Wallet' });
    await desk.getByRole('button', { name: 'Test wallet' }).click();
    await desk.getByText('cannot be taken out again').waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'f2.png') });
    await desk.getByRole('button', { name: 'Approve' }).click();
    await page.getByText('$30 free to spend').waitFor();
    await page.getByText('It arrived.').waitFor();
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'f3.png') });
    const held = (await api(`chain/localnet/holdings/${signer.address}`)).body.tokens[0].amount;
    assert.equal(held, '70', 'and exactly that left the wallet');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await s.close();
    await v.stop();
    await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});
