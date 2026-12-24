// Code typed in the studio and not saved is said so: in the menu, where a version is tested or published,
// and beside a wish. A save started before the code was closed is waited for, not mistaken for somebody else's.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { openMenu, pick } from './studio-menu.ts';
import { startServers } from '../server/app.ts';

const source = (file: string) => readFile(path.resolve(import.meta.dirname, '../web/src', file), 'utf8');

test('the words about unsaved code', async () => {
  const [studio, menu] = await Promise.all([source('pages/Studio.tsx'), source('StudioMenu.tsx')]);
  for (const words of ['Your code edits are not saved, so they are not in v{game.draft}.', 'Your code edits to v{game.draft} are not saved, so this test does not include them.', 'Open the code', 'Your unsaved code is not part of this wish.'])
    assert.ok(studio.includes(words), words);
  assert.ok(menu.includes('Code, not saved') && menu.includes('not saved</small>'));
});

test('unsaved code is said until it is saved', { timeout: 300_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('Run npm run build first.');
  const dir = await mkdtemp(path.join(tmpdir(), 'buidl-unsaved-'));
  process.env.DATA_DIR = dir;
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', chain: { networks: [], sponsor: false }, loadGenie: async () => ({ genieMode: () => 'api', grantWish: async () => { throw new Error('no wishes here'); } }) as any });
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  t.after(async () => { await browser.close(); await s.close(); await rm(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 }).catch(() => {}); });
  const post = async (route: string, body: unknown, token = '') =>
    (await fetch(s.appOrigin + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const guest = await post('/api/guest', { name: 'Maker' });
  const game = await post('/api/games', { title: 'Unsaved', template: 'blank' }, guest.token);
  const stored = async () => (await (await fetch(`${s.appOrigin}/api/games/${game.id}/code`, { headers: { authorization: `Bearer ${guest.token}` } })).json()) as { code: string; version: number };

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(NO_POINTER_LOCK);
  const page = await context.newPage();
  await page.goto(s.appOrigin);
  await page.evaluate((v) => localStorage.setItem('genie.session', JSON.stringify(v)), { mode: 'guest', token: guest.token, user: guest.user });
  await page.goto(`${s.appOrigin}/g/${game.id}?view=code`);
  await page.locator('.studio-preview-status.is-ready').waitFor({ state: 'attached', timeout: 90_000 });
  const code = page.getByLabel('Game code');
  const close = () => page.locator('.creator-inspector').getByRole('button', { name: 'Close', exact: true }).click();
  const type = async (words: string) => { await code.focus(); await page.keyboard.press('Control+End'); await page.keyboard.type(words); };
  const line = page.locator('.unsaved-code [role=status]');
  const original = (await stored()).code.replace(/\r\n/g, '\n'); // as the text box holds it

  // typed back to what is saved: nothing is left to say
  await type('x');
  await page.keyboard.press('Backspace');
  await close();
  await (await openMenu(page)).getByRole('button', { name: 'Code', exact: true }).waitFor();
  await pick(page, 'Code');

  // one character, closed: the menu, Release, Test and a reload all know
  await type(' ');
  await close();
  const item = (await openMenu(page)).getByRole('button', { name: 'Code, not saved', exact: true });
  assert.match(await item.innerText(), /Code\s+● not saved/);
  assert.ok(await item.evaluate((e) => e.scrollWidth <= e.clientWidth), 'the words fit the button');
  await page.reload();
  await (await openMenu(page)).getByRole('button', { name: 'Code, not saved', exact: true }).waitFor();
  await pick(page, /^Publish(ed)?$/);
  await line.filter({ hasText: 'Your code edits are not saved, so they are not in v1.' }).waitFor();
  const wish = page.getByLabel('Your wish');
  await wish.fill('a tower');
  assert.equal(await page.locator('.wish-unsaved').innerText(), '', 'no room for it over a panel on a phone');
  await close();
  await page.locator('.wish-unsaved').filter({ hasText: 'Your unsaved code is not part of this wish.' }).waitFor();
  const row = (await wish.boundingBox())!;
  assert.ok(row.y + row.height <= 844, 'the line is still on the screen');
  await wish.fill('');
  await page.goto(`${s.appOrigin}/g/${game.id}?view=test`);
  await line.filter({ hasText: 'Your code edits to v1 are not saved, so this test does not include them.' }).waitFor({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Open the code' }).click();
  await code.waitFor();
  assert.equal(await page.getByText('Your unsaved changes are still here.').count(), 1);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await line.waitFor({ state: 'detached' });
  assert.equal((await stored()).version, 2);
  await close();
  await (await openMenu(page)).getByRole('button', { name: 'Code', exact: true }).waitFor();

  // closed and reopened while a save is under way, then typed on
  let release = () => {}, refuse = false;
  await page.route('**/api/games/*/code', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    await new Promise<void>((r) => { release = r; });
    if (refuse) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"The save did not arrive."}' });
    // saved, but the answer is slow: the news of the new version comes first
    const response = await route.fetch();
    await new Promise<void>((r) => { release = r; });
    await route.fulfill({ response });
  });
  const saving = page.getByRole('button', { name: 'Saving…' });
  const reopen = async () => { await close(); await pick(page, /^Code/); await saving.waitFor(); assert.equal(await saving.isDisabled(), true); };
  const until = async (done: () => Promise<boolean>) => { for (let i = 0; !await done(); i++) { assert.ok(i < 100, 'timed out'); await page.waitForTimeout(100); } };
  await pick(page, 'Code');
  await type('// one');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await reopen();
  await type(' two');
  release();
  await until(async () => (await stored()).version === 3);
  await page.waitForTimeout(9_000); // longer than the wait between two looks for a teammate's version
  assert.equal(await page.getByText(/The code was changed/).count(), 0);
  release();
  await page.getByRole('button', { name: 'Save', exact: true }).waitFor();
  assert.equal(await page.getByText(/The code was changed/).count(), 0);
  assert.equal(await code.inputValue(), `${original} // one two`, 'every character is kept');
  assert.equal((await stored()).code, `${original} // one`, 'only what was there when Save was pressed');

  // and a save that fails says why in the panel that is open then
  refuse = true;
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await reopen();
  await type('!');
  release();
  await page.getByRole('alert').filter({ hasText: 'The save did not arrive.' }).waitFor();
  assert.equal(await code.inputValue(), `${original} // one two!`);
});
