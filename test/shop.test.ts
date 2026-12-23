// The whole way in a browser: the owner sets a token up in the studio, a player gets past the door, buys, makes, burns and earns.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import * as k from '@solana/kit';
import type { Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';
import { startServers } from '../server/app.ts';
import { fakeWallet } from './fake-wallet.ts';
import { hasValidator, startValidator } from './validator.ts';

const root = path.resolve(import.meta.dirname, '..');
const ready = hasValidator && existsSync(path.join(root, 'web', 'dist', 'index.html'));
test('a shop from the studio to the player', { skip: ready ? false : 'needs a test chain and the built site' }, async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  const tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'shop-test-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  const [v, browser] = await Promise.all([startValidator(), launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] })]);
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', loadGenie: async () => null, chain: { networks: [{ id: 'localnet', name: 'Test chain', url: v.url, test: true, sends: true }], sponsor: true } });
  const errors: string[] = [];
  const person = async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const raw = [...publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)];
    const address = k.getBase58Decoder().decode(new Uint8Array(raw)) as string;
    const signer = await k.createKeyPairSignerFromBytes(new Uint8Array([...privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32), ...raw]));
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(NO_POINTER_LOCK);
    await page.addInitScript(fakeWallet, { jwk: privateKey.export({ format: 'jwk' }), address, raw });
    const api = async (p: string, body?: object, method = body ? 'POST' : 'GET') => {
      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('genie.session')!).token as string);
      return (await fetch(`${s.appOrigin}/api/${p}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) })).json() as any;
    };
    return { address, signer, page, api, desk: page.getByRole('dialog', { name: 'Wallet' }) };
  };
  const shot = (page: Page, n: string) => (process.env.SHOTS ? page.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }) : null);
  try {
    const [owner, ann] = await Promise.all([person(), person()]);
    await Promise.all([owner, ann].map((p) => v.fund(p!.address, 1)));

    // the owner, in the studio
    const o = owner.page;
    await o.goto(s.appOrigin);
    await o.getByRole('button', { name: 'Sign in' }).click();
    await o.getByRole('dialog').getByRole('button', { name: 'Test wallet' }).click();
    await o.locator('a.who', { hasText: owner.address.slice(0, 4) }).waitFor();
    const sponsor = await k.createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(await readFile(path.join(tmp, 'sponsor.json'), 'utf8').catch(async () => {
      await owner.api(`chain/localnet/prepare`, { do: 'send', from: owner.address, to: ann.address, amount: '0.001' }); // makes the key
      return readFile(path.join(tmp, 'sponsor.json'), 'utf8');
    }))));
    await v.fund(sponsor.address, 1);
    const g = await owner.api('games', { title: 'Gem town' });
    const { version } = await owner.api(`games/${g.id}/code`);
    const code = `export default { title: 'Gem town', setup(world) { globalThis.w = world.wallet; } };\n`;
    const saved = await owner.api(`games/${g.id}/code`, { base: version, code }, 'PUT');
    await owner.api(`games/${g.id}/publish`, { version: saved.version });
    await o.goto(`${s.appOrigin}/g/${g.id}`);
    await o.getByRole('button', { name: 'Token', exact: true }).click();
    const t = o.locator('.token');
    await t.getByRole('button', { name: 'Make a new token' }).click();
    await t.getByLabel('Name', { exact: true }).fill('Gem');
    await t.getByLabel('Symbol').fill('gem');
    await t.getByLabel('How many').fill('1000');
    await t.getByRole('button', { name: 'Make it' }).click();
    await owner.desk.getByRole('button', { name: 'Test wallet' }).click();
    await owner.desk.getByText('1000 GEM').waitFor();
    await shot(o, 's1');
    await owner.desk.getByRole('button', { name: 'Approve' }).click();
    await t.getByText('GEM is made').waitFor();
    await t.getByLabel(/^Treasury/).selectOption(owner.address);
    const add = async (what: string, name: string) => { await t.getByRole('textbox', { name: what }).fill(name); await t.getByRole('button', { name: what }).click(); };
    await add('Add a thing', 'Ore');
    await add('Add a thing', 'Sword');
    await t.getByLabel('Price of Ore').fill('5');
    await t.getByLabel('Price of Sword').fill('0');
    await t.locator('fieldset').filter({ has: o.getByLabel('Price of Sword') }).getByLabel('Made from').selectOption({ label: 'Ore' });
    await add('Add a door', 'Members');
    await t.getByLabel('Least amount for Members').fill('50');
    await t.getByLabel('The whole game is behind it').check();
    await add('Add a reward', 'Boss');
    await t.getByRole('button', { name: 'Save', exact: true }).click();
    await t.getByText('Saved.').waitFor();
    await t.getByText('It holds 1000 GEM').waitFor();
    await t.getByLabel(/^The most this game may give/).fill('3');
    await t.getByRole('button', { name: 'Set the pot' }).click();
    await owner.desk.getByRole('button', { name: 'Test wallet' }).click();
    await owner.desk.getByText('up to 3 GEM').waitFor();
    await owner.desk.getByRole('button', { name: 'Approve' }).click();
    await t.getByText('The pot is set to 3 GEM').waitFor();
    await shot(o, 's2');
    await t.locator('fieldset').filter({ has: o.getByLabel('Price of Sword') }).scrollIntoViewIfNeeded();
    await shot(o, 's3');
    const { settings: { mint } } = await owner.api(`games/${g.id}/token/owner`);

    // Ann: a stranger is stopped at the door, and let in once the wallet is hers
    const p = await owner.api('chain/localnet/prepare', { do: 'send', from: owner.address, to: ann.address, amount: '100', mint });
    const signed = await k.partiallySignTransaction([owner.signer.keyPair], k.getTransactionDecoder().decode(Buffer.from(p.tx, 'base64')));
    await v.landed((await owner.api('chain/localnet/send', { tx: k.getBase64EncodedWireTransaction(signed as never) })).signature);
    const q = ann.page;
    await q.goto(`${s.appOrigin}/p/${g.id}`);
    await q.getByText('at least 50 GEM').waitFor();
    assert.equal(await q.locator('iframe').count(), 0);
    await shot(q, 's4');
    await q.locator('.door').getByRole('button', { name: 'Test wallet' }).click();
    await q.frameLocator('iframe[title=Game]').locator('canvas').first().waitFor();
    const frame = q.frames().find((f) => f.url().includes('/frame'))!;
    await frame.waitForFunction(() => (globalThis as any).w && (globalThis as any).__genie.ready);
    const ask = (js: string) => frame.evaluate((x) => { (globalThis as any).answer = new Function('w', `return ${x}`)((globalThis as any).w); }, js);
    const answer = () => frame.evaluate(async () => { const a = await (globalThis as any).answer; const { balance, shop } = (globalThis as any).w; return { ...a, balance, owned: shop?.owned, open: shop?.open }; });

    await ask('w.refresh()');
    assert.deepEqual(await answer(), { ok: true, balance: 0, owned: {}, open: { members: true } }, 'the shop is there before a wallet is connected');
    await ask("w.buy('ore')");
    await ann.desk.getByRole('button', { name: 'Test wallet' }).click();
    await ann.desk.getByText('Buy Ore?').waitFor();
    await shot(q, 's5');
    await ann.desk.getByRole('button', { name: 'Approve' }).click();
    const bought = await answer();
    assert.deepEqual([bought.ok, bought.balance, bought.owned], [true, 95, { ore: 1 }], bought.error);
    await ask("w.buy('sword')");
    assert.deepEqual((await answer()).owned, { sword: 1 }, 'made without a window: no money moves');
    await ask("w.buy('sword')");
    assert.match((await answer()).error, /everything it is made from/);
    await ask("w.use('sword')");
    assert.deepEqual((await answer()).owned, {});
    await ask('w.burn({ amount: 2 })');
    await ann.desk.getByText('Burn this for good?').waitFor();
    await ann.desk.getByRole('button', { name: 'Approve' }).click();
    assert.equal((await answer()).balance, 93);
    await ask("w.claim('boss')");
    const won = await answer();
    assert.deepEqual([won.ok, won.balance], [true, 94], won.error);
    await ask("w.claim('boss')");
    assert.match((await answer()).error, /for today/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await s.close();
    await v.stop();
    await rm(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});
