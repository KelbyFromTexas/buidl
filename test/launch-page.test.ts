// The whole way in a browser: the owner launches a token in the studio, a player buys it on the play page, the fees are shared out.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import * as k from '@solana/kit';
import type { Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';
import { startServers } from '../server/app.ts';
import { createChain } from '../server/chain.ts';
import { createLauncher } from '../server/launch.ts';
import { openLedger } from '../server/ledger.ts';
import { fakeWallet } from './fake-wallet.ts';
import { hasMeteora, hasPump, hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');
const ready = hasValidator && hasMeteora && existsSync(path.join(root, 'web', 'dist', 'index.html'));
for (const kind of ['play', 'real', 'pump']) { const real = kind !== 'play', pump = kind === 'pump', coin = pump ? 'PUMP' : 'USDC'; test(`a launch from the studio to a player and back, with ${pump ? 'pump.fun and ' : ''}${real ? 'real' : 'play'} money`, { skip: ready && (!pump || hasPump) ? false : 'needs a test chain with Meteora and the built site' }, async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  const tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'launch-page-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  const annKeys = generateKeyPairSync('ed25519');
  const annAddress = k.getAddressDecoder().decode(annKeys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32));
  const [v, browser] = await Promise.all([startValidator(pump ? { pump: annAddress } : {}), launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] })]);
  // "real" is the same private chain, told that it is the real one
  const net = real ? 'mainnet' : 'localnet', networks = [{ id: net, name: 'Test chain', url: v.url, test: !real, sends: !real, launches: true }];
  const feeKey = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  process.env.FEE_KEY_FILE = path.join(tmp, 'fees.json');
  await writeFile(process.env.FEE_KEY_FILE, JSON.stringify([...Buffer.from(feeKey.d!, 'base64url'), ...Buffer.from(feeKey.x!, 'base64url')]));
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => null, chain: { networks }, ...(!pump && { pump: {} }) }); // Meteora's side; pump.fun's is in pump.test.ts
  const errors: string[] = [];
  const person = async ({ publicKey, privateKey } = generateKeyPairSync('ed25519')) => {
    const raw = [...publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)];
    const signer = await k.createKeyPairSignerFromBytes(new Uint8Array([...privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32), ...raw]));
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(NO_POINTER_LOCK);
    await page.addInitScript(fakeWallet, { jwk: privateKey.export({ format: 'jwk' }), address: signer.address as string, raw });
    const enter = async () => {
      await page.goto(s.appOrigin);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Test wallet' }).click();
      await page.locator('a.who', { hasText: signer.address.slice(0, 4) }).waitFor();
      return page.evaluate(() => JSON.parse(localStorage.getItem('genie.session')!).token as string);
    };
    return { address: signer.address as string, signer, page, enter, desk: page.getByRole('dialog', { name: 'Wallet' }) };
  };
  const shot = (page: Page, n: string) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }) : null);
  try {
    const [owner, ann] = await Promise.all([person(), person(annKeys)]);
    const books = openLedger({ file: ':memory:', testCredits: true });
    const pad = createLauncher({ chain: createChain({ networks }), ledger: books, networks, pump: {} });
    await Promise.all([owner.address, ann.address, await pad.claimer(net)].map((a) => v.fund(a, 5)));
    const [token] = await Promise.all([owner.enter(), ann.enter(), pump ? null : v.token(ann.signer, ann.address, 5_000_000_000n, 6).then((quote) => pad.setUp(net, { quote, start: 3000, graduate: 25_000, send: true }))]);
    books.close();
    const post = async (p: string, body: object) => (await fetch(`${s.appOrigin}/api/${p}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json() as any;
    const g = await post('games', { title: 'Lamp town' });
    await post(`games/${g.id}/publish`, {});

    const o = owner.page;
    // as an agent's link fills it in
    await o.goto(`${s.appOrigin}/g/${g.id}?launch=1&name=Lamp+Coin&symbol=lamp&website=lamp.example%2Fplay&x=x.com%2Flamp`);
    const f = o.locator('.token fieldset', { hasText: 'Launch a token for this game' });
    await f.getByText('A link filled this in').waitFor();
    assert.deepEqual([await f.getByLabel('Name').inputValue(), await f.getByLabel('Symbol').inputValue()], ['Lamp Coin', 'LAMP']);
    assert.equal(await owner.desk.count(), 0, 'a link opens no wallet');
    assert.equal(await f.getByText('This is real money.').count(), real ? 1 : 0);
    await f.getByText(pump ? 'It becomes a pump.fun coin' : 'Each trade pays 2.5%').waitFor();
    await shot(o, `l1${kind}`);
    await f.getByRole('button', { name: `Launch it with ${real ? 'real' : 'play'} money` }).click();
    await owner.desk.getByRole('button', { name: 'Test wallet' }).click();
    await owner.desk.getByText('a billion of them').waitFor();
    await shot(o, 'l2');
    await owner.desk.getByRole('button', { name: 'Approve' }).click();
    await o.getByText('LAMP, launched by this game').waitFor();
    const card = await (await fetch(`${s.appOrigin}/api/games/${g.id}/coin.json`)).json() as any;
    assert.deepEqual([card.name, card.symbol, card.website, card.twitter], ['Lamp Coin', 'LAMP', 'https://lamp.example/play', 'https://x.com/lamp']);
    assert.equal((await fetch(card.image)).status, 404, 'no picture yet');
    await mkdir(path.join(tmp, 'coins'), { recursive: true });
    await writeFile(path.join(tmp, 'coins', `${g.id}.png`), 'png');
    assert.deepEqual(await fetch(card.image).then(async (r) => [r.status, r.headers.get('content-type'), await r.text()]), [200, 'image/png', 'png']);

    const a = ann.page;
    const { key } = await post('keys', { scopes: ['read'] });
    const seen = async (who: string) => (await fetch(`${s.appOrigin}/api/games/${g.id}/launch`, { headers: { Authorization: `Bearer ${who}` } })).json() as any;
    assert.deepEqual([(await seen(key)).launch.symbol, (await seen(key)).fees, !!(await seen(token)).fees], ['LAMP', undefined, true], 'a key sees the token, not the earnings');
    const { slug } = (await (await fetch(`${s.appOrigin}/api/games/${g.id}`)).json()) as any;
    await a.goto(`${s.appOrigin}/play/${slug}?trade=sell&amount=1e9`);
    assert.equal(await a.getByRole('region', { name: 'Trade LAMP' }).getByLabel('Sell, in LAMP').inputValue(), '', 'only a plain number');
    await a.goto(`${s.appOrigin}/play/${slug}?trade=buy&amount=${pump ? 200000 : 200}`);
    const t = a.getByRole('region', { name: 'Trade LAMP' });
    assert.equal(await t.getByLabel(`Pay, in ${coin}`).inputValue(), pump ? '200000' : '200');
    await t.getByText('A link filled this in').waitFor();
    assert.equal(await ann.desk.count(), 0);
    assert.equal(await t.getByText('This is real money.').count(), real ? 1 : 0);
    await shot(a, `l3${kind}`);
    await t.getByRole('button', { name: 'See the price' }).click();
    await ann.desk.getByRole('button', { name: 'Test wallet' }).click();
    await ann.desk.getByText(pump ? /after a fee of 3825\.\d+ PUMP/ : 'after a fee of 5 USDC').waitFor();
    await ann.desk.getByText(real ? '(real money)' : '(play money)').waitFor();
    await shot(a, `l4${kind}`);
    await ann.desk.getByRole('button', { name: 'Approve' }).click();
    await t.getByText('You bought LAMP.').waitFor();
    assert.deepEqual([new URL(a.url()).search, new URL(o.url()).search], ['', ''], 'a used link does not fill it in again');

    await o.reload();
    await o.getByRole('button', { name: 'Token', exact: true }).click();
    await o.locator('.sums', { hasText: pump ? /Fees waiting1,961\.\d+ PUMP \(\$\d/ : 'Fees waiting$4' }).waitFor();
    await o.getByRole('button', { name: 'Collect now' }).click();
    await o.getByText(pump ? /1,961\.\d+ PUMP collected and shared out\./ : '$4 collected and shared out.').waitFor();
    await o.locator('.sums', { hasText: pump ? /Paid to the genie\$\d.*Paid to you588\.\d+ PUMP/ : 'Paid to the genie$2' }).waitFor();
    await shot(o, `l5${kind}`);
    await o.getByRole('button', { name: 'Budget', exact: true }).click();
    await o.getByText('Trading fees').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    delete process.env.FEE_KEY_FILE;
    await browser.close();
    await s.close();
    await v.stop();
    await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}); }
