// A game with an error can still be edited when its world gets drawn, and says plainly what is wrong when it
// does not. Real loopback server and headless Chrome, stand-in games, no model or outside service.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { pick } from './studio-menu.ts';

const game = (setup: string) => `export default { title: 'Gate world', setup(world) { world.ground(() => 0); ${setup} }, update() {} };`;
const LATE = game(`setTimeout(() => { throw new Error('the gate fell over'); }, 1500);`);
const NEVER = game(`throw new Error('the gate is missing');`);
// Only the editor's own renderer fails, five ways: the studio hears three of them.
const EDITOR_ONLY = game(`if (world.me.id === 'studio-preview') { for (let i = 1; i < 5; i++) setTimeout(() => { throw new Error('beam ' + i + ' cracked'); }); throw new Error('the hinge is missing'); }`);
const PLAIN = 'Your game has an error that stops it from starting. Fix that first, then you can edit the world.';

test('a game with an error: the world editor, the plain note and the offer to fix', { timeout: 240_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('Run npm run build first.');
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }).catch(() => null);
  if (!browser) return t.skip('Chrome-compatible browser could not launch');
  const dir = await mkdtemp(path.join(tmpdir(), 'buidl-editor-error-'));
  const old = process.env.DATA_DIR;
  process.env.DATA_DIR = dir;
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', chain: { networks: [], sponsor: false },
    loadGenie: async () => ({ genieMode: () => 'api', async grantWish() { throw new Error('No wish may be made'); } }) });
  t.after(async () => {
    await browser.close(); await s.close();
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => {});
  });
  const api = async (route: string, method = 'GET', body?: unknown, token = '') => {
    const r = await fetch(s.appOrigin + '/api/' + route, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json() as any;
    assert.ok(r.ok, `${route} ${JSON.stringify(data)}`);
    return data;
  };
  const owner = await api('guest', 'POST', { name: 'Maker' });
  const make = async (code: string) => {
    const made = await api('games', 'POST', { title: 'Gate world', template: 'blank' }, owner.token);
    const saved = await api(`games/${made.id}/code`, 'PUT', { base: made.draft, code }, owner.token);
    return { id: made.id as string, draft: Number(saved.version) };
  };
  const sent: string[] = [];
  const open = async (id: string, width: number, height: number) => {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.addInitScript(({ origin, session }) => {
      if (location.origin !== origin) return;
      localStorage.setItem('genie.session', JSON.stringify(session));
      addEventListener('buidl:editor-error', (e) => { ((window as any).heard ??= []).push((e as CustomEvent).detail.message); });
    }, { origin: s.appOrigin, session: { mode: 'guest', token: owner.token, user: owner.user } });
    await context.route('**/*', (r) => ['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/(wish|plan|grant)/.test(new URL(r.url()).pathname)) sent.push(r.url()); });
    await page.goto(`${s.appOrigin}/g/${id}`);
    return page;
  };
  const bar = (page: Page) => page.locator('.creator-viewport > .errors');
  const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;
  /** The middle of the button is the button itself: nothing lies over it. */
  const pressable = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).evaluate((e) => {
    const r = e.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e;
  });
  const fix = async (page: Page, words: RegExp) => {
    await page.getByRole('button', { name: 'Fix this' }).click();
    assert.equal(await page.getByLabel('Your wish').inputValue(), 'Fix the problem I attached without changing anything else.');
    const chip = page.getByRole('button', { name: 'Remove the error from this wish' });
    assert.equal(await chip.innerText(), 'The error ×');
    assert.match((await chip.getAttribute('title'))!, words);
    await page.getByText('Press the arrow to fix it.').waitFor();
    assert.equal(await bar(page).count(), 0);
  };

  await t.test('an error that comes late leaves the editor working', async () => {
    const made = await make(LATE), page = await open(made.id, 1366, 680);
    await page.locator('.studio-preview-status.is-ready').waitFor({ timeout: 60_000 });
    await bar(page).getByText('the gate fell over').waitFor();
    await pick(page, 'Edit world');
    await page.getByRole('heading', { name: /Scene explorer/ }).waitFor();
    await page.waitForFunction(() => (window as any).heard?.length === 1);
    const editor = page.locator('iframe[data-game-frame="editor"]');
    assert.equal(await editor.count(), 1, 'the error did not take the editor away');
    assert.equal(await page.locator('.editor-failed').count(), 0);
    assert.equal(await pressable(page, 'Fix this'), true, 'the bar is above the editor');
    const trees = async (n: number) => {
      let layout = '';
      for (let i = 0; (layout.match(/"tree"/g)?.length ?? 0) !== n; i++) {
        assert.ok(i < 100, `not ${n} trees saved: ${layout}`);
        await page.waitForTimeout(200);
        layout = JSON.stringify((await api(`games/${made.id}/layout`, 'GET', undefined, owner.token)).layout);
      }
    };
    await editor.evaluate((e) => { (e as any).first = true; });
    await page.getByRole('button', { name: 'tree', exact: true }).first().click();
    await trees(1);
    // The running game cannot take the update. The editor stays open through that, with the tree still in it.
    await page.locator('.studio-preview-status.is-failed').waitFor();
    assert.equal(await editor.evaluate((e) => (e as any).first), true, 'the same editor frame as before');
    await page.locator('.creator-inspector').getByText('1 objects', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'tree', exact: true }).first().click();
    await trees(2);
    await bar(page).waitFor();
    // Arranged elsewhere while the editor was closed: opening it again shows that, with nothing to undo.
    await page.locator('.creator-inspector').getByRole('button', { name: 'Close' }).click();
    await editor.waitFor({ state: 'detached' });
    const saved = await api(`games/${made.id}/layout`, 'GET', undefined, owner.token);
    await api(`games/${made.id}/layout`, 'PUT', { base: saved.version, layout: { ...saved.layout, added: [] } }, owner.token);
    await pick(page, 'Edit world');
    await page.locator('.creator-inspector').getByText('0 objects', { exact: true }).waitFor();
    await page.waitForTimeout(3000);
    await trees(0);
    assert.equal(await page.locator('.creator-inspector').getByRole('button', { name: /^Undo/ }).isDisabled(), true, 'the old trees are not an undo step');
    await fix(page, /the gate fell over/);
    await page.context().close();
  });

  await t.test('a game that cannot start says so, and the fix is offered', async () => {
    const made = await make(NEVER), page = await open(made.id, 390, 844);
    await bar(page).getByText('the gate is missing').waitFor({ timeout: 60_000 });
    await pick(page, 'Edit world');
    const note = page.locator('.creator-inspector').getByRole('alert');
    await note.getByText(PLAIN).waitFor();
    await note.getByText('the gate is missing').waitFor();
    assert.equal(await pressable(page, 'Fix this'), true);
    assert.equal(await note.getByRole('button', { name: 'Try again' }).count(), 1);
    await fix(page, /the gate is missing/);
    await page.context().close();
  });

  await t.test('when only the editor cannot draw it, the note and the bar can both be pressed', async () => {
    const made = await make(EDITOR_ONLY);
    for (const [width, height] of [[1366, 680], [390, 844]] as const) {
      const page = await open(made.id, width, height);
      await page.locator('.studio-preview-status.is-ready').waitFor({ timeout: 60_000 });
      await pick(page, 'Edit world');
      await bar(page).waitFor();
      const note = page.locator('.editor-failed');
      await note.getByText(PLAIN).waitFor();
      assert.equal(await page.locator('iframe[data-game-frame="editor"]').count(), 0);
      const heard = await page.evaluate(() => (window as any).heard as string[]);
      assert.equal(new Set(heard).size, 3);
      assert.equal(heard.length, 3);
      const [button, red] = [(await note.getByRole('button', { name: 'Try again' }).boundingBox())!, await box(page, '.creator-viewport > .errors')];
      assert.ok(button.y + button.height <= red.y, `the bar covers the button: ${JSON.stringify([button, red])}`);
      assert.equal(await pressable(page, 'Try again'), true);
      assert.equal(await pressable(page, 'Fix this'), true);
      await fix(page, /hinge|beam/);
      // On the smallest screen too, the chip and hint stay whole and above the line, clear of an open panel.
      await page.setViewportSize({ width: 320, height: 568 });
      await pick(page, 'Test my game');
      const [attached, row, tray] = [await box(page, '.wish-attached'), await box(page, '.wish-row'), await box(page, '.creator-tray')];
      assert.ok(attached.x >= 0 && attached.x + attached.width <= 320 && attached.y >= 0 && attached.y + attached.height <= row.y && row.y + row.height <= tray.y, JSON.stringify({ attached, row, tray }));
      await page.context().close();
    }
  });
  assert.deepEqual(sent, [], 'nothing is sent by itself');
});
