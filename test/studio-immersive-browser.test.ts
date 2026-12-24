import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { openMenu, pick } from './studio-menu.ts';
import { startServers } from '../server/app.ts';

const REASON = `I did not build this, because ${'one part of it is not something I put in games, '.repeat(9)}but I would gladly build a lighthouse.`;

for (const [name, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]] as const) test('the studio is only the game, a line to type on and the genie’s bubble ('+name+')', { timeout: 170_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('Run npm run build first.');
  const dir = await mkdtemp(path.join(tmpdir(), 'buidl-immersive-'));
  process.env.DATA_DIR = dir;
  let finish = () => {};
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', chain: { networks: [], sponsor: false }, loadGenie: async () => ({
    genieMode: () => 'api',
    grantWish: async ({ code, onEvent, wish }: any) => {
      if (wish.includes('forbidden')) throw new Error(REASON);
      onEvent({ type: 'say', text: 'One moment, I am fetching a tower.' });
      await new Promise<void>((r) => { finish = r; });
      return { code: `${code}\n// tower`, summary: 'There is your tower!' };
    },
  }) as any });
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  t.after(async () => { finish(); await browser.close(); await s.close(); await rm(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 }).catch(() => {}); });
  const post = async (route: string, body: unknown, token = '') =>
    (await fetch(s.appOrigin + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const guest = await post('/api/guest', { name: 'Player' });

  {
    const game = await post('/api/games', { title: 'A world with quite a long name', template: 'blank' }, guest.token);
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: name === 'phone', isMobile: name === 'phone' });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.route('**/*', (route) => (['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
    const page = await context.newPage();
    const shot = async (what: string) => { console.info('[immersive '+name+'] '+what); if (process.env.BUIDL_UX_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.BUIDL_UX_ARTIFACT_DIR, `immersive-${name}-${what}.png`) }); };
    await page.goto(s.appOrigin);
    await page.evaluate((v) => {localStorage.setItem('genie.session', JSON.stringify(v));localStorage.setItem('pump-engine.graphics-quality','low');}, { mode: 'guest', token: guest.token, user: guest.user });
    await page.goto(`${s.appOrigin}/g/${game.id}`);
    await page.locator('.studio-preview-status.is-ready').waitFor({ timeout: 60_000 });

    assert.deepEqual(await page.locator('.creator-viewport').boundingBox(), { x: 0, y: 0, width, height }, 'the game has the whole window');
    assert.equal(await page.locator('header.shell').isVisible(), false, 'no site menu');
    assert.deepEqual(await page.locator('main.studio button:visible').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent)), ['Studio menu'], 'one button in sight');
    const line = page.getByLabel('Your wish');
    assert.equal(await line.evaluate((e) => getComputedStyle(e).backgroundColor), 'rgba(0, 0, 0, 0)', 'the line has no background');
    await shot('play');

    // Words go in on the line and come back over her head, clear of the line.
    console.info('[immersive '+name+'] first wish');
    await line.fill('a tower');
    await line.press('Enter');
    assert.equal(await line.inputValue(), '');
    await page.waitForFunction(() => document.activeElement?.tagName === 'IFRAME', undefined, { timeout: 5_000 }); // the player can walk on at once
    const inside = page.frameLocator('iframe[data-game-frame="active"]');
    const bubble = inside.locator('#genie');
    await bubble.filter({ hasText: 'One moment, I am fetching a tower.' }).waitFor({ timeout: 20_000 });
    const [says, row] = [(await bubble.boundingBox())!, (await page.locator('.wish-row').boundingBox())!];
    assert.ok(says.y + says.height <= row.y, `the bubble ends at ${says.y + says.height}, the line starts at ${row.y}`);
    assert.ok(says.width > 180, `the bubble is squeezed to ${says.width}px`);
    assert.equal(await page.locator('.wish-line .said').count(), 0, 'the page does not repeat her');
    if (name === 'phone') for (const thumb of ['#buttons', '#stick']) {
      const b = await inside.locator(thumb).boundingBox();
      assert.ok(b && b.y + b.height <= row.y, `${thumb} is under the typing line`);
    }
    await shot('working');
    finish();
    await bubble.filter({ hasText: 'There is your tower!' }).waitFor({ timeout: 30_000 });
    await page.getByText('Playing v2.', { exact: true }).waitFor({ timeout: 45_000 }); // no review asked for: it goes straight in
    await shot('done');

    // A wish she turns down says why, in full, until it is read. The words can be changed and sent again.
    console.info('[immersive '+name+'] refused wish');
    await line.fill('a forbidden tower');
    await line.press('Enter');
    const trouble = page.locator('.wish-trouble');
    await trouble.getByText('Your wish was not granted').waitFor({ timeout: 30_000 });
    assert.ok((await trouble.innerText()).includes(REASON), 'the whole reason is there');
    await bubble.filter({ hasText: 'The reason is written below' }).waitFor({ timeout: 10_000 });
    const card = (await trouble.boundingBox())!, below = (await page.locator('.wish-row').boundingBox())!;
    assert.ok(card.x >= 0 && card.y >= 0 && card.x + card.width <= width && card.y + card.height <= below.y + 1, `the reason fits: ${JSON.stringify(card)}`);
    await shot('refused');
    await trouble.getByRole('button', { name: 'Change my wish' }).click();
    assert.equal(await line.inputValue(), 'a forbidden tower');
    assert.equal(await trouble.count(), 0);
    await line.fill('');

    // Everything else waits behind the one button, and the game keeps running around it.
    await page.locator('.creator-viewport iframe[data-game-frame="active"]').evaluate((e) => { (e as any).kept = true; });
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Publish', exact: true }).waitFor();
    await menu.getByRole('link', { name: 'Projects' }).waitFor();
    const box = (await menu.boundingBox())!;
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `the menu fits: ${JSON.stringify(box)}`);
    await shot('menu');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await pick(page, 'Wishes');
    await page.getByRole('region',{name:'Adaptive Genie Studio'}).waitFor();
    assert.equal(await page.getByLabel('Review proposed code before applying').isChecked(), false);
    const [stage, panel, typed] = [(await page.locator('.creator-viewport').boundingBox())!, (await page.locator('.creator-inspector').boundingBox())!, (await page.locator('.wish-row').boundingBox())!];
    assert.ok(name === 'phone' ? stage.y + stage.height <= panel.y + 1 && typed.y + typed.height <= panel.y : stage.x + stage.width <= panel.x + 1 && typed.x + typed.width <= panel.x, 'a panel covers neither the game nor the line');
    await shot('panel');
    await page.locator('.creator-inspector').getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.locator('.creator-viewport iframe[data-game-frame="active"]').evaluate((e) => (e as any).kept), true, 'the game was reloaded');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'too wide');

    // The owner can reach the new community panel without leaving fullscreen Studio.
    await pick(page,'Community');
    await page.getByRole('region',{name:'Creator and player community'}).waitFor();
    await page.locator('.creator-inspector').getByRole('button',{name:'Close',exact:true}).click();
    // The other pages keep the site menu.
    await (await openMenu(page)).getByRole('link', { name: 'Projects' }).click();
    await page.locator('main.creator-dashboard').waitFor();
    assert.equal(await page.locator('header.shell').isVisible(), true);
    await context.close();
  }
});
