// What a game can and cannot do with a wallet: the message filter, the engine's side, and the whole way in a browser.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import * as k from '@solana/kit';
import { chromium } from 'playwright-core';
// @ts-ignore plain JavaScript
import { createWallet } from '../engine/wallet.js';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { parseFrameMessage } from '../web/src/protocol.ts';
import { hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');
const A = 'So11111111111111111111111111111111111111112';

test('only well-formed questions get through from the game', () => {
  const ask = (a: unknown) => (parseFrameMessage({ genie: 1, type: 'wallet', id: 1, ask: a }) as any)?.ask;
  assert.deepEqual(ask({ do: 'connect', extra: 1 }), { do: 'connect' });
  assert.deepEqual(ask({ do: 'send', to: A, amount: '1.5', note: 'a\u202Eb\nc' }), { do: 'send', to: A, amount: '1.5', mint: undefined, note: 'abc' });
  assert.equal(ask({ do: 'session', to: A, amount: '1', mint: A, minutes: 1e9 }).minutes, 240);
  for (const bad of [null, { do: 'sign' }, { do: 'send', to: 'x', amount: '1' }, { do: 'send', to: A, amount: '1e9' }, { do: 'send', to: A, amount: 5 }, { do: 'send', to: A, amount: '1', mint: 'x' }, { do: 'session', to: A, amount: '1' }, { do: 'spend', amount: '-1' }])
    assert.equal(ask(bad), null, JSON.stringify(bad));
  assert.equal(parseFrameMessage({ genie: 1, type: 'wallet', id: 'x', ask: { do: 'connect' } }), null);
});

test('the engine answers calmly with no wallet, and keeps what it is told', async () => {
  assert.deepEqual(await createWallet().connect(), { ok: false, error: 'There is no wallet here' });
  const asked: any[] = [];
  let changes = 0;
  const w = createWallet(async (a: any) => { asked.push(a); if (a.do === 'send') throw new Error('gone'); return { ok: true, state: { address: 'me', sol: '1.5', tokens: [{ mint: 'm', amount: '3' }, { mint: 'n', amount: '1', nft: true }] } }; }, () => changes++);
  assert.deepEqual(await w.connect(), { ok: true });
  assert.deepEqual([w.connected, w.sol, w.holds('m', 3), w.holds('m', 4), w.holds('x'), w.nfts.length, changes], [true, 1.5, true, false, false, 1, 1]);
  assert.deepEqual(await w.send({ to: 'x', amount: 0.0000001 }), { ok: false, error: 'gone' });
  assert.equal(asked[1].amount, '0.0000001');
  assert.equal((await w.send()).ok, false);
});

// a browser wallet that says yes to everything; the key is made for this test
function fakeWallet({ jwk, address, raw }: { jwk: JsonWebKey; address: string; raw: number[] }) {
  const key = crypto.subtle.importKey('jwk', jwk, 'Ed25519', false, ['sign']);
  const sign = async (m: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', await key, m as BufferSource));
  const account = { address, publicKey: new Uint8Array(raw), chains: ['solana:localnet'], features: [] };
  const wallet = {
    version: '1.0.0', name: 'Test wallet', icon: 'data:image/svg+xml;base64,PHN2Zy8+', chains: ['solana:localnet'], accounts: [] as object[],
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { wallet.accounts = [account]; return { accounts: [account] }; } },
      'solana:signMessage': { version: '1.0.0', signMessage: async (i: any) => [{ signedMessage: i.message, signature: await sign(i.message) }] },
      'solana:signTransaction': {
        version: '1.0.0',
        signTransaction: async ({ transaction }: { transaction: Uint8Array }) => {
          const tx = transaction.slice(), n = tx[0]!, m = tx.subarray(1 + 64 * n);
          let at = 0;
          while (!raw.every((b, i) => m[5 + at * 32 + i] === b)) at++; // the keys start after the version, the header and their count
          if ((globalThis as any).tamper) m[m.length - 3]! ^= 1;
          tx.set(await sign(m), 1 + 64 * at);
          return [{ signedTransaction: tx }];
        },
      },
    },
  };
  const register = (api: any) => api.register(wallet);
  addEventListener('wallet-standard:app-ready', (e: any) => register(e.detail));
  dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register }));
}

const ready = hasValidator && existsSync(path.join(root, 'web', 'dist', 'index.html'));
test('connect, pay, refuse and play a session, in a real browser on a real chain', { skip: ready ? false : 'needs a test chain and the built site' }, async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  const tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'wallet-test-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  const [v, browser] = await Promise.all([startValidator(), chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--mute-audio'] })]);
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', chain: { networks: [{ id: 'localnet', name: 'Test chain', url: v.url, test: true, sends: true }], sponsor: true } });
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const raw = [...publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)];
    const address = k.getBase58Decoder().decode(new Uint8Array(raw)) as string;
    const shop = await k.generateKeyPairSigner();
    await Promise.all([v.fund(shop.address, 5), v.fund(address, 1)]);
    const mint = await v.token(shop, address, 10_000_000n, 6);
    const page = await (await browser.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(NO_POINTER_LOCK);
    await page.addInitScript(fakeWallet, { jwk: privateKey.export({ format: 'jwk' }), address, raw });
    await page.goto(s.appOrigin);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Test wallet' }).click();
    await page.locator('a.who', { hasText: address.slice(0, 4) }).waitFor();
    const token = await page.evaluate(() => JSON.parse(localStorage.getItem('genie.session')!).token as string);
    const api = async (p: string, body?: object, method = body ? 'POST' : 'GET') => (await fetch(`${s.appOrigin}/api/${p}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) })).json() as any;
    const g = await api('games', { title: 'Shop' });
    const { version } = await api(`games/${g.id}/code`);
    const code = `export default { title: 'Shop', setup(world) { globalThis.w = world.wallet; globalThis.asks = {
      connect: () => w.connect(), pay: () => w.send({ to: '${shop.address}', amount: 2.5, mint: '${mint}', note: 'A red hat' }),
      session: () => w.startSession({ to: '${shop.address}', mint: '${mint}', limit: 1, minutes: 5, note: 'Arcade' }), spend: () => w.spend(0.75), end: () => w.endSession() }; } };\n`;
    const saved = await api(`games/${g.id}/code`, { base: version, code }, 'PUT');
    await api(`games/${g.id}/publish`, { version: saved.version });
    await page.goto(`${s.appOrigin}/p/${g.id}`);
    const game = page.frameLocator('iframe[title=Game]');
    await game.locator('canvas').first().waitFor();
    const frame = page.frames().find((f) => f.url().includes('/frame'))!;
    await frame.waitForFunction(() => (globalThis as any).asks && (globalThis as any).__genie.ready, undefined, { timeout: 20_000 });
    const ask = (what: string) => frame.evaluate((x) => { (globalThis as any).answer = (globalThis as any).asks[x](); }, what);
    const answer = () => frame.evaluate(async () => { const a = await (globalThis as any).answer; const { address, tokens, session } = (globalThis as any).w; return { ...a, address, amount: tokens[0]?.amount, left: session?.left }; });
    const desk = page.getByRole('dialog', { name: 'Wallet' });
    const shot = (n: string) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }) : null);

    await ask('connect');
    await desk.getByRole('button', { name: 'Test wallet' }).waitFor();
    await shot('w1');
    await desk.getByRole('button', { name: 'Test wallet' }).click();
    assert.deepEqual(await answer(), { ok: true, address, amount: '10', left: undefined });

    // no is no, and nothing moves
    await ask('pay');
    await desk.getByText('A red hat').waitFor();
    assert.equal(await desk.getByRole('button', { name: 'Approve' }).isDisabled(), true, 'a stray click cannot approve');
    await shot('w2');
    await desk.getByRole('button', { name: 'No', exact: true }).click();
    assert.equal((await answer()).error, 'The player said no');

    await ask('pay');
    await desk.getByRole('button', { name: 'Approve' }).click();
    const paid = await answer();
    assert.deepEqual([paid.ok, paid.amount], [true, '7.5'], paid.error);

    // a wallet that changes the transaction is caught before anything is sent
    await page.evaluate(() => { (globalThis as any).tamper = true; });
    await ask('pay');
    await desk.getByRole('button', { name: 'Approve' }).click();
    assert.match((await answer()).error, /changed the transaction/);
    await page.evaluate(() => { (globalThis as any).tamper = false; });

    // sessions need the site to pay the fees
    const sponsor = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(tmp, 'sponsor.json'), 'utf8'));
    await v.fund((await k.createKeyPairSignerFromBytes(new Uint8Array(sponsor))).address, 1);
    await ask('session');
    await desk.getByText('up to 1 tokens').waitFor();
    await shot('w3');
    await desk.getByRole('button', { name: 'Approve' }).click();
    assert.deepEqual([(await answer()).ok, (await answer()).left], [true, '1']);
    await ask('spend');
    const spent = await answer();
    assert.deepEqual([spent.ok, spent.amount, spent.left], [true, '6.75', '0.25'], spent.error);
    await ask('spend');
    assert.match((await answer()).error, /not enough/);

    await page.goto(`${s.appOrigin}/me`);
    await page.getByText('6.75').waitFor();
    await page.getByRole('heading', { name: 'Wallets' }).scrollIntoViewIfNeeded();
    await shot('w4');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await s.close();
    await v.stop();
    await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});
