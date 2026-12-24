import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { pick } from './studio-menu.ts';
import { startServers } from '../server/app.ts';

const root = path.resolve(import.meta.dirname, '..');
// wherever node finds three: a worktree may use the packages of a folder above
const threeDir = path.dirname(path.dirname(createRequire(import.meta.url).resolve('three')));
const close = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < .01);

test('the world editor keeps its frame, selection and camera when it saves, and gets them back in a new frame', { timeout: 150000 }, async t => {
  if (!existsSync(path.join(root, 'web', 'dist', 'index.html'))) { t.skip('web app not built (npm run build)'); return; }
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }).catch(() => null);
  if (!browser) { t.skip('Chrome-compatible browser could not launch in this environment'); return; }
  const dir = await mkdtemp(path.join(tmpdir(), 'buidl-keep-selection-'));
  const oldData = process.env.DATA_DIR, oldTemplates = process.env.TEMPLATES_DIR;
  process.env.DATA_DIR = dir; delete process.env.TEMPLATES_DIR;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    try { await browser.close(); await server?.close(); } finally {
      if (oldData === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = oldData;
      if (oldTemplates !== undefined) process.env.TEMPLATES_DIR = oldTemplates;
      await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    }
  });
  const s = server = await startServers({ port: 0, gamePort: 0, threeDir, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => ({ genieMode: () => 'off', async grantWish() { throw Error('No external model'); } }) });
  async function api(route: string, method = 'GET', body?: unknown, token?: string) {
    const res = await fetch(s.appOrigin + route, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await res.json(); assert.ok(res.ok, JSON.stringify(data)); return data;
  }
  const guest = await api('/api/guest', 'POST', { name: 'Building tester' });
  const game = await api('/api/games', 'POST', { title: 'Selection test', template: 'blank' }, guest.token);
  const context = await browser.newContext({ viewport: { width: 1360, height: 880 } });
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => {
    if (location.origin !== origin) return;
    localStorage.setItem('genie.session', JSON.stringify(session));
    window.addEventListener('message', e => { if (e.data?.type === 'scene') (window as any).lastScene = e.data; });
  }, { origin: s.appOrigin, session: { mode: 'guest', token: guest.token, user: guest.user } });
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const page = await context.newPage();
  const scene = () => page.evaluate(() => (window as any).lastScene);
  const added = async () => ((await api('/api/games/' + game.id + '/layout', 'GET', undefined, guest.token)).layout?.added ?? []).map((a: any) => a.what);
  const selected = (what: string) => page.waitForFunction(what => (window as any).lastScene?.selected?.what === what, what, { timeout: 30000 });
  /** The save is in, the new draft has taken over and nothing else is on its way. */
  const settled = async (revision: number) => {
    await page.locator(`iframe[data-game-frame="active"][data-revision="${revision}"]`).waitFor({ state: 'attached', timeout: 45000 });
    await page.locator('iframe[data-game-frame="candidate"]').waitFor({ state: 'detached', timeout: 15000 });
    await page.getByText('All changes saved').waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
  };

  await page.goto(s.appOrigin + '/g/' + game.id);
  const first = page.locator('iframe[data-game-frame="active"]');
  await first.waitFor({ state: 'attached', timeout: 30000 });
  await pick(page, 'Edit world');
  const editor = page.locator('iframe[data-game-frame="editor"]'); await editor.waitFor({ state: 'visible', timeout: 30000 });
  await page.getByRole('heading', { name: /Scene explorer/ }).waitFor({ timeout: 30000 });
  const frame = (await editor.elementHandle())!;
  const revision = Number(await first.getAttribute('data-revision'));

  // the camera buttons are tucked away until asked for
  await page.getByText('Camera views', { exact: true }).click();
  await page.getByRole('button', { name: 'top', exact: true }).click();
  await page.getByRole('button', { name: 'house', exact: true }).click();
  await selected('house');
  await page.waitForTimeout(300);
  const before = await scene();

  await settled(revision + 1);
  assert.equal(await frame.evaluate(el => el.isConnected && el.getAttribute('data-game-frame')), 'editor', 'the same editor frame as before');
  assert.equal(await editor.count(), 1);
  assert.equal((await scene()).selected?.key, before.selected.key, 'the house is still selected');
  await page.getByRole('heading', { name: /^Properties\s*house$/ }).waitFor();
  assert.ok(close((await scene()).camera.position, before.camera.position), 'the camera has not moved');
  const room = page.locator('iframe[data-game-frame="active"]');
  assert.equal(await room.getAttribute('inert'), '', 'the game behind stays inert after the swap');
  assert.equal(await room.getAttribute('aria-hidden'), 'true');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await settled(revision + 2);
  assert.deepEqual(await added(), [], 'Undo took the house back');
  assert.equal(await frame.evaluate(el => el.isConnected), true);

  await page.getByRole('button', { name: 'house', exact: true }).click();
  await settled(revision + 3);

  // Saves stop working, so the tree is only in this page when the editor frame is lost and replaced.
  const saves = (url: URL) => url.pathname === `/api/games/${game.id}/layout`;
  await page.route(saves, route => route.request().method() === 'PUT' ? route.abort() : route.continue());
  await page.getByRole('button', { name: 'tree', exact: true }).click();
  await selected('tree');
  await page.getByText(/Not saved/).waitFor({ timeout: 15000 });
  const kept = await scene();
  // An error alone no longer closes the editor. A frame that loads a second time does.
  await (await frame.contentFrame())!.evaluate(() => { setTimeout(() => location.reload()); });
  await page.getByRole('button', { name: 'Retry editor' }).waitFor();
  await page.evaluate(() => { (window as any).lastScene = undefined; });
  await page.getByRole('button', { name: 'Retry editor' }).click();
  await selected('tree');
  await page.waitForTimeout(500);
  const after = await scene();
  assert.equal(await frame.evaluate(el => el.isConnected), false, 'this really is a new frame');
  assert.equal(after.selected.key, kept.selected.key);
  for (const item of kept.items.filter((i: any) => i.group === 'Added')) assert.ok(after.items.some((i: any) => i.key === item.key), item.label + ' is back');
  assert.ok(close(after.camera.position, kept.camera.position), 'the camera came back');
  await page.getByRole('heading', { name: /^Properties\s*tree$/ }).waitFor();

  await page.unroute(saves);
  await page.getByRole('button', { name: 'Try again' }).click();
  await settled(revision + 4);
  assert.deepEqual(await added(), ['house', 'tree'], 'nothing was lost');

  await page.getByRole('button', { name: /^Delete/ }).click();
  await settled(revision + 5);
  assert.equal((await scene()).selected, null, 'deleting leaves nothing selected');

  // From the library with the editor closed: the thing must survive the editor opening and giving the new frame the layout.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
  const upload = await fetch(s.appOrigin + '/api/assets?name=fern.png', { method: 'POST', headers: { Authorization: 'Bearer ' + guest.token }, body: png });
  const asset = await upload.json(); assert.ok(upload.ok, JSON.stringify(asset));
  await page.locator('[data-tour="close"]').click();
  await editor.waitFor({ state: 'detached' });
  await pick(page, 'Library');
  const content = page.locator('.asset-content');
  await content.getByRole('button', { name: /^Personal library/ }).click();
  await content.getByRole('button', { name: /^fern picture/ }).click();
  await content.getByRole('button', { name: 'Put in world' }).click();
  await selected('asset:' + asset.id);
  await settled(revision + 6);
  assert.deepEqual(await added(), ['house', 'asset:' + asset.id], 'the library thing stayed in the world');
  await context.close();
});
