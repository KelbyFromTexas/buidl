// Deleted games are listed for their owner and can be brought back, on the server and on My Games.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import * as store from '../server/store.ts';

let dir: string;
const open = () => startServers({
  port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, wishers: [], gamesRepo: null, proxySecret: '', trustProxy: false,
  chain: { networks: [], sponsor: false }, maker: { meshyKey: '', tripoKey: '', elevenKey: '', blender: null },
  writesPerMinute: 10_000, guestsPerMinute: 10_000,
  loadGenie: async () => ({ genieMode: () => 'off' as const, async grantWish() { throw new Error('no genie here'); } }),
});
let s: Awaited<ReturnType<typeof open>>;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'buidl-deleted-'));
  process.env.DATA_DIR = dir;
  delete process.env.TEMPLATES_DIR;
  s = await open();
});
after(async () => {
  await s?.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 }).catch(() => {});
});

async function call(route: string, method = 'GET', token?: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${s.appOrigin}/api/${route}`, {
    method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
}
const guest = async (name: string) => (await call('guest', 'POST', undefined, { name })).body as { token: string; user: { id: string; name: string } };
const make = async (token: string, title: string) => (await call('games', 'POST', token, { title, template: 'blank' })).body as { id: string };
const remove = async (token: string, id: string) => {
  assert.equal((await call(`games/${id}`, 'DELETE', token)).status, 200);
  await new Promise((r) => setTimeout(r, 15)); // so that no two were deleted in the same millisecond
};
const deleted = async (token: string) => (await call('games?deleted=1', 'GET', token)).body as { id: string; title: string; deletedAt: number; published: boolean }[];

test('an owner sees their deleted games, newest first, and can bring one back', async () => {
  const owner = await guest('Owner'), other = await guest('Other');
  const first = await make(owner.token, 'First'), second = await make(owner.token, 'Second');
  assert.equal((await call(`games/${second.id}/publish`, 'POST', owner.token, {})).status, 200);
  assert.deepEqual(await deleted(owner.token), []);
  const started = Date.now();
  await remove(owner.token, first.id); // after the index was read
  await remove(owner.token, second.id);

  const list = await deleted(owner.token);
  assert.deepEqual(list.map((g) => [g.id, g.title, g.published]), [[second.id, 'Second', true], [first.id, 'First', false]]);
  assert.deepEqual(Object.keys(list[0]!).sort(), ['deletedAt', 'id', 'published', 'title']);
  assert.ok(list.every((g) => g.deletedAt >= started && g.deletedAt <= Date.now()));
  assert.deepEqual(await deleted(other.token), []);
  assert.equal((await call('games?deleted=1')).status, 401);
  const key = (await call('keys', 'POST', owner.token, { name: 'tool', scopes: ['edit', 'publish'] })).body.key as string;
  assert.equal((await call('games?deleted=1', 'GET', key)).status, 403);
  assert.equal((await call(`games/${first.id}/restore`, 'POST', other.token, {})).status, 404);

  const back = await call(`games/${second.id}/restore`, 'POST', owner.token, {});
  assert.equal(back.status, 200);
  assert.ok(!('deletedAt' in back.body));
  assert.deepEqual((await deleted(owner.token)).map((g) => g.id), [first.id]);
  const mine = (await call('games?mine=1', 'GET', owner.token)).body as object[];
  assert.equal(mine.length, 1);
  assert.ok(!('deletedAt' in mine[0]!));
  assert.doesNotMatch(await readFile(path.join(dir, 'games', second.id, 'game.json'), 'utf8'), /deletedAt/);
});

test('old and broken trash folders, the cap, and a fresh start', async () => {
  const data = await mkdtemp(path.join(tmpdir(), 'buidl-trash-')), was = process.env.DATA_DIR;
  process.env.DATA_DIR = data; // a data folder whose trash nothing has read
  try {
    const put = async (id: string, text?: string) => {
      await mkdir(path.join(data, 'trash', id), { recursive: true });
      if (text !== undefined) await writeFile(path.join(data, 'trash', id, 'game.json'), text);
    };
    const game = (n: number, extra: object = {}) => JSON.stringify({ id: `old${String(n).padStart(7, '0')}`, title: `Old ${n}`, ownerId: 'g_me', createdAt: 1, draft: 1, live: null, ...extra });
    for (let n = 1; n <= 23; n++) await put(`old${String(n).padStart(7, '0')}`, game(n, { deletedAt: n * 1000 }));
    await put('nofield000', game(0)); // deleted before the time was noted
    await put('broken0000', '{ not json');
    await put('empty00000');
    await writeFile(path.join(data, 'trash', 'stray00000'), 'not a folder');
    const list = await store.listDeleted('g_me');
    assert.equal(list.length, 20);
    assert.equal(list[0]!.id, 'nofield000', 'its folder is the newest');
    assert.ok(list[0]!.deletedAt > 1_600_000_000_000);
    assert.deepEqual(list.slice(1, 3).map((g) => g.title), ['Old 23', 'Old 22']);
    assert.equal(list.at(-1)!.title, 'Old 5');
    assert.deepEqual(await store.listDeleted('g_other'), []);
  } finally {
    process.env.DATA_DIR = was;
  }
});

test('the list is still there after a restart', async () => {
  const owner = await guest('Restarter');
  const g = await make(owner.token, 'Survivor');
  await remove(owner.token, g.id);
  // the index is kept per folder: a copy under a new name is read from disk alone, as after a restart
  const copy = await mkdtemp(path.join(tmpdir(), 'buidl-restart-'));
  try {
    await cp(path.join(dir, 'trash'), path.join(copy, 'trash'), { recursive: true });
    process.env.DATA_DIR = copy;
    assert.deepEqual((await store.listDeleted(owner.user.id)).map((x) => [x.id, x.title]), [[g.id, 'Survivor']]);
  } finally {
    process.env.DATA_DIR = dir;
    await rm(copy, { recursive: true, force: true });
  }
});

test('My Games offers to bring a deleted game back', { timeout: 120_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('Run npm run build first.');
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser unavailable'); }
  t.after(() => browser.close());
  const owner = await guest('Player');
  const title = `Lighthouse ${'x'.repeat(60)}`;
  const game = await make(owner.token, title);
  assert.equal((await call(`games/${game.id}/publish`, 'POST', owner.token, {})).status, 200);
  await remove(owner.token, game.id);

  const context = await browser.newContext({ viewport: { width: 320, height: 700 } });
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ session, note }) => {
    localStorage.setItem('genie.session', JSON.stringify(session));
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); sessionStorage.setItem(note.key, JSON.stringify(note.value)); }
  }, { session: { mode: 'guest', token: owner.token, user: owner.user }, note: { key: 'buidl.creator.v1.deleted', value: { id: game.id, title, by: owner.user.id } } });
  await context.route('**/*', (route) => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // a failure keeps the row and says why
  await page.route('**/restore', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The disk is busy' }) }));
  await page.goto(s.appOrigin + '/games');
  await page.getByRole('heading', { name: 'Recently deleted' }).waitFor();
  assert.equal(await page.getByText('No games yet', { exact: false }).count(), 0);
  await page.getByText('You have no games right now.', { exact: false }).waitFor();
  await page.getByText('Deleted today · It was published').waitFor();
  const button = page.getByRole('button', { name: 'Bring it back' });
  const box = (await button.boundingBox())!;
  assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 320, JSON.stringify(box));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'a long title wraps');
  await button.click();
  await page.getByRole('alert').filter({ hasText: 'The disk is busy' }).waitFor();
  assert.equal(await button.isEnabled(), true);
  await page.unroute('**/restore');

  await page.evaluate(() => { (window as any).stayed = true; });
  await button.click();
  await page.getByRole('status').filter({ hasText: `${title} is back. Players can open it again.` }).waitFor();
  await page.getByRole('heading', { name: title, exact: true }).first().waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Recently deleted' }).count(), 0);
  await page.waitForFunction(() => document.activeElement?.textContent === 'Open it');
  assert.equal(await page.evaluate(() => (window as any).stayed), true, 'no reload');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('buidl.creator.v1.deleted')), null);
  await page.goto(s.appOrigin + '/');
  await page.getByRole('main').waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.locator('.landing-undo').count(), 0);

  // under the project list: three rows until asked for more, and one that is gone for good
  for (const n of [1, 2, 3, 4]) await remove(owner.token, (await make(owner.token, `Old world ${n}`)).id);
  await page.goto(s.appOrigin + '/games');
  await page.getByRole('heading', { name: 'Recently deleted' }).waitFor();
  assert.equal(await button.count(), 3);
  await page.getByRole('button', { name: 'Show all' }).click();
  assert.equal(await button.count(), 4);
  await page.route('**/restore', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'No such game' }) }));
  await button.first().click();
  await page.getByRole('status').filter({ hasText: 'Old world 4 can no longer be brought back.' }).waitFor();
  assert.equal(await button.count(), 3);
  // without the list the page is as before
  await page.route('**/api/games?deleted=1', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }));
  await page.reload();
  await page.getByRole('heading', { name: title, exact: true }).first().waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Recently deleted' }).count(), 0);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert.deepEqual(errors, []);
});
