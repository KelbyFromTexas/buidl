// A visitor who never signs in: builds, makes one wish, and is offered a login for the second.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';

test('a visitor makes one wish without signing in, and is then offered the login', { timeout: 150_000 }, async (t) => {
  if (!existsSync(new URL('../web/dist/index.html', import.meta.url))) return t.skip('Build web first');
  let browser;
  try { browser = await launchChrome({ args: ['--mute-audio'] }); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chromium unavailable'); }
  const old = process.env.DATA_DIR, dir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'guest-wish-web-'));
  let calls = 0;
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', live: null, wishers: [], unlimited: [], privyAppId: '', privyKey: '', chain: { networks: [], sponsor: false },
    requireLoginToWish: true, guestWishes: 1, loadGenie: async () => ({ genieMode: () => 'api' as const, async grantWish({ code }) { calls++; return { code: code + '\n// wished', summary: 'Planted a tree' }; } }) });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    await context.addInitScript(() => { Element.prototype.requestPointerLock = (async () => {}) as any; });
    const page = await context.newPage(); page.setDefaultTimeout(30_000);
    await page.goto(s.appOrigin + '/create?mode=prompt');
    await page.getByLabel('Describe your game').fill('A quiet forest');
    await page.locator('[data-tour=make]').click();
    await page.waitForURL(/\/g\/[a-z0-9]{10}/);
    assert.equal(await page.getByRole('button', { name: 'Play as guest' }).count(), 0, 'nobody is asked who they are');
    for (let i = 0; i < 100 && !calls; i++) await page.waitForTimeout(100);
    assert.equal(calls, 1);
    const wish = page.getByLabel('Your wish');
    await wish.waitFor(); await page.waitForTimeout(3000);
    await wish.fill('Make it night'); await wish.press('Enter');
    const trouble = page.locator('.wish-trouble'); await trouble.waitFor();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    assert.match(await trouble.innerText(), /You have used your free wish/);
    assert.equal(await trouble.getByRole('link', { name: 'Sign in' }).getAttribute('href'), '/me');
    assert.equal(calls, 1);
  } finally {
    await browser.close(); await s.close();
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
