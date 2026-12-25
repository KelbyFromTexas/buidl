import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { pick } from './studio-menu.ts';

test('an owner puts their own picture on the front page and takes it off again', { timeout: 180_000 }, async (t) => {
  if (!existsSync(path.join(import.meta.dirname, '..', 'web', 'dist', 'index.html'))) return t.skip('web app not built (npm run build)');
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser unavailable'); }
  const old = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'game-picture-'));
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    await browser.close();
    await server?.close();
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.DATA_DIR = dir;
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, wishers: [], testCredits: true, gamesRepo: null, proxySecret: '', trustProxy: false, chain: { networks: [], sponsor: false }, maker: { meshyKey: '', tripoKey: '', elevenKey: '', blender: null }, loadGenie: async () => ({ genieMode: () => 'off' as const, async grantWish() { throw Error('no wishes here'); } }) });
  const post = async (route: string, body: unknown, token?: string) => {
    const res = await fetch(`${s.appOrigin}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    assert.ok(res.ok, await res.clone().text());
    return res.json();
  };
  const owner = await post('guest', { name: 'Painter' });
  const game = await post('games', { title: 'Picture fixture', template: 'blank' }, owner.token);
  await post(`games/${game.id}/publish`, {}, owner.token);

  const context = await browser.newContext({ viewport: { width: 1200, height: 820 } });
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); }, { origin: s.appOrigin, session: { mode: 'guest', token: owner.token, user: owner.user } });
  await context.route('**/*', (route) => (['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // a tall red picture: it must come out wide
  await page.setViewportSize({ width: 300, height: 500 });
  await page.setContent('<body style="margin:0;background:#f00">');
  const red = await page.screenshot({ type: 'png' });
  await page.setViewportSize({ width: 1200, height: 820 });

  await page.goto(`${s.appOrigin}/g/${game.id}`);
  await pick(page, 'Details');
  const panel = page.getByRole('region', { name: 'Front page picture' });
  await panel.locator('input[type=file]').setInputFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
  await panel.getByText(/could not be opened as a picture/).waitFor();
  await panel.locator('input[type=file]').setInputFiles({ name: 'red.png', mimeType: 'image/png', buffer: red });
  await panel.getByText('Picture saved. It is on the front page now.').waitFor();
  await panel.scrollIntoViewIfNeeded();
  if (process.env.PICTURE_SHOTS) await page.screenshot({ path: path.join(process.env.PICTURE_SHOTS, 'studio.png') });

  const home = await context.newPage();
  await home.goto(s.appOrigin + '/#worlds'); // the list itself: the bare front page opens on the room
  const card = home.locator(`#worlds img[src*="/api/games/${game.id}/cover"]`);
  await card.scrollIntoViewIfNeeded();
  const seen = await card.evaluate(async (node) => {
    const img = node as HTMLImageElement;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d')!.drawImage(img, 0, 0, 1, 1);
    return { size: [img.naturalWidth, img.naturalHeight], rgb: [...c.getContext('2d')!.getImageData(0, 0, 1, 1).data.slice(0, 3)] };
  });
  assert.deepEqual(seen.size, [1280, 720]);
  assert.ok(seen.rgb[0]! > 240 && seen.rgb[1]! < 20 && seen.rgb[2]! < 20, String(seen.rgb));
  if (process.env.PICTURE_SHOTS) await home.screenshot({ path: path.join(process.env.PICTURE_SHOTS, 'home.png') });

  await home.goto(s.appOrigin + '/discover');
  const discoveryCard = home.locator('.discovery-tile img[src*="/api/games/'+game.id+'/cover"]');
  await discoveryCard.waitFor();
  assert.equal(await discoveryCard.evaluate((img: HTMLImageElement) => img.src.includes('v=')),true);
  await panel.getByRole('button', { name: 'Use automatic picture' }).click();
  await panel.getByText('Back to the automatic picture.').waitFor();
  assert.equal((await (await fetch(`${s.appOrigin}/api/games/${game.id}`)).json()).picture, undefined);
  assert.deepEqual(errors, []);
});
