import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';

test('while a wish is being written a building site grows in the running game, and makes way for the result', { timeout: 150_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('Run npm run build first.');
  const dir = await mkdtemp(path.join(tmpdir(), 'buidl-site-'));
  process.env.DATA_DIR = dir;
  let grant!: () => void;
  const s = await startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', chain: { networks: [], sponsor: false }, wishers: [], privyAppId: '', privyKey: '',
    loadGenie: async () => ({
      genieMode: () => 'api' as const,
      async grantWish({ code, onEvent }: any) {
        onEvent({ type: 'status', text: 'The Genie is writing...' });
        await new Promise<void>((done) => { grant = done; });
        return { code: code.replace(/setup\(world\) \{/, 'setup(world) { world.hud.text("granted", "GRANTED", "bottom-right");'), summary: 'A castle for you' };
      },
    }) as any,
  });
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  t.after(async () => { await browser.close(); await s.close(); await rm(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 }).catch(() => {}); });
  const post = async (route: string, body: unknown, token = '') =>
    (await fetch(s.appOrigin + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const guest = await post('/api/guest', { name: 'Site builder' });

  for (const [name, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]] as const) {
    const game = await post('/api/games', { title: `Site ${name}`, template: 'blank' }, guest.token);
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: name === 'phone', isMobile: name === 'phone' });
    await context.addInitScript(NO_POINTER_LOCK);
    const page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (/^site/.test(m.text())) errors.push(m.text()); });
    await page.goto(s.appOrigin);
    await page.evaluate((v) => { localStorage.setItem('genie.session', JSON.stringify(v)); }, { mode: 'guest', token: guest.token, user: guest.user });
    await page.goto(`${s.appOrigin}/g/${game.id}`);
    const running = () => page.frameLocator('iframe[data-game-frame="active"]');
    await page.locator('.studio-preview-status.is-ready').waitFor({ state: 'attached', timeout: 60_000 });
    const stats = async () => (await (await page.locator('iframe[data-game-frame="active"]').elementHandle())!.contentFrame())!.evaluate(() => (window as any).__genie.site);
    const shot = async (what: string) => { if (process.env.BUIDL_UX_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.BUIDL_UX_ARTIFACT_DIR, `site-${name}-${what}.png`) }); };
    assert.equal((await stats()).state, 'off');

    await page.getByRole('textbox', { name: 'Your wish' }).fill('Add a big castle');
    await page.getByRole('button', { name: 'Wish', exact: true }).click();
    const sign = running().locator('#site');
    await sign.filter({ hasText: /Tower \d+%/ }).waitFor({ timeout: 15_000 });
    const help = running().locator('#help');
    await help.getByText('Build something while you wait!').waitFor({ timeout: 5_000 });
    await help.getByText('Just for fun. Carry glowing blocks to the site. Your wish is being made meanwhile.').waitFor();
    const [asks, line, bubble] = [(await help.boundingBox())!, (await sign.boundingBox())!, await page.locator('.wish-row').boundingBox()];
    // more words than it once had, and still hardly taller, so it covers no more of the genie's bubble
    t.diagnostic(`${name} sign ${JSON.stringify(asks)}`);
    assert.ok(asks.height <= 76, `the sign stays small: ${JSON.stringify(asks)}`);
    assert.ok(asks.x >= 0 && asks.x + asks.width <= width && asks.y >= line.y + line.height && asks.y + asks.height < bubble!.y, `the sign fits: ${JSON.stringify([asks, line])}`);
    await page.waitForTimeout(1000);
    await shot('help');
    await page.waitForTimeout(8000);
    await shot('early');
    const first = await stats();
    assert.ok(first.laid >= 5, JSON.stringify(first));
    if (name === 'desktop') { // wander about and see whether blocks get picked up by just walking
      await page.locator('.creator-viewport').click({ position: { x: 200, y: 200 } });
      for (const [key, ms] of [['KeyW', 1500], ['KeyD', 1200], ['KeyW', 1200], ['KeyA', 2400], ['KeyS', 1500], ['KeyD', 1500], ['KeyW', 1500]] as const) {
        await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key);
        if ((await stats()).hands) await shot('carrying');
      }
      const now = await stats();
      t.diagnostic(`after a walk: ${now.laid}/${now.of} laid, in hand ${now.hands}, brought ${now.brought}`);
      assert.ok(now.loose.length + now.hands + now.brought > 0, 'nothing to pick up'); // picking up itself: site.test.ts
      await shot('later');
    }
    grant();
    await page.waitForTimeout(700);
    await shot('leaving');
    await sign.waitFor({ state: 'hidden' });
    assert.equal(await help.isVisible(), false);
    await running().getByText('GRANTED').waitFor({ timeout: 40_000 });
    await page.waitForTimeout(2500);
    assert.equal((await stats()).state, 'off');
    assert.equal(await sign.isVisible(), false);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
