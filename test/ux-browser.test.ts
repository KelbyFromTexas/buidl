import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'web/dist');
const profiles = [
  { label: 'desktop', viewport: { width: 1280, height: 800 }, hasTouch: false },
  { label: 'tablet', viewport: { width: 768, height: 1024 }, hasTouch: true },
  { label: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true },
] as const;
const requestedProfile = process.env.BUIDL_UX_PROFILE;
const selectedProfiles = requestedProfile ? profiles.filter(p => p.label === requestedProfile) : profiles;
assert.ok(selectedProfiles.length, `Unknown BUIDL_UX_PROFILE ${requestedProfile}; use desktop, tablet, or phone`);

// Run the real production SPA and real local HTTP game server, with the AI
// provider off, wallets absent, only loopback requests allowed and throwaway data.
// Each profile has its own independent test, browser, isolated server, and wall
// clock budget so a busy GPU on one machine cannot cancel subsequent profiles.
for (const profile of selectedProfiles) test(`actual BUIDL entry (${profile.label}): keyboard, modal focus, route layouts, touch targets and screenshots`, { timeout: 180_000, concurrency: false }, async t => {
  if (!existsSync(path.join(dist, 'index.html'))) return t.skip('Run npm run build first.');
  const began = performance.now();
  const phase = (name: string) => console.info(`[ux:${profile.label}] ${Math.round(performance.now()-began)}ms ${name}`);
  phase('launching local browser and fixture');
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  let dir: string | undefined;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  const old = Object.fromEntries(['DATA_DIR','APP_ORIGIN','GAME_ORIGIN','TEMPLATES_DIR','COLLECT_FEES_MINUTES'].map(k => [k, process.env[k]]));
  t.after(async () => { try { await browser.close(); } finally { try { await server?.close(); } finally { for (const [k,v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } if (dir) await rm(dir, { recursive: true, force: true }); } } });
  dir = await mkdtemp(path.join(tmpdir(), 'buidl-ux-'));
  process.env.DATA_DIR = dir;
  delete process.env.APP_ORIGIN; delete process.env.GAME_ORIGIN; delete process.env.TEMPLATES_DIR;
  process.env.COLLECT_FEES_MINUTES = '10';
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, proxySecret: '', trustProxy: false, gamesRepo: null, chain: { networks: [], sponsor: false }, maker: { meshyKey: undefined, tripoKey: undefined, elevenKey: undefined, blender: null, paidPerDay: 0, paidPerUser: 0 }, wishers: [], loadGenie: async () => ({ genieMode: () => 'off', async grantWish() { throw Error('Live AI is forbidden in UX test'); } }) });
  const api = async (route: string, method = 'GET', body?: unknown, token?: string) => {
    const response = await fetch(s.appOrigin + route, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json(); assert.ok(response.ok, `${route}: ${JSON.stringify(data)}`); return data;
  };
  const guest = await api('/api/guest', 'POST', { name: 'Local UX builder' });
  const game = await api('/api/games', 'POST', { title: 'Local UX world', template: 'blank' }, guest.token);
  await api(`/api/games/${game.id}/publish`, 'POST', { version: game.draft }, guest.token);
  const screenshots = process.env.BUIDL_UX_ARTIFACT_DIR;
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const save = async (p: Page, name: string, fullPage = false) => { if (screenshots) { await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: path.join(screenshots, `${name}.png`), animations: 'disabled', fullPage }); } };
  const runningFrame = async (p: Page, selector: string) => {
    await p.frameLocator(selector).locator('#view').waitFor({ timeout: 30_000 });
    const node = await p.locator(selector).elementHandle({ timeout: 30_000 });
    assert.ok(node, 'game iframe attached');
    const frame = await node.contentFrame();
    assert.ok(frame, 'game document attached');
    await frame.waitForFunction(() => { const g = (window as any).__genie; return g?.ready === true && g.status === 'running' && g.frames >= 3; }, undefined, { timeout: 30_000 });
    return { node, frame };
  };
  const shellFits = async (p: Page, label: string) => {
    const dimensions = await p.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    assert.ok(dimensions.scroll <= dimensions.width + 2, `${label} overflows viewport: ${JSON.stringify(dimensions)}`);
    const small = await p.evaluate(() => matchMedia('(max-width: 700px), (max-height: 520px) and (pointer: coarse)').matches);
    const bare = await p.locator('main.studio').count() || small && await p.locator('main.sitewide-play').count();
    assert.equal(await p.locator('header.shell').isVisible(), !bare, `${label}: only the studio, and a game on a small screen, go without the site menu`);
    assert.equal(await p.locator('#root > main:visible').count(), 1, `${label} main count`);
  };
  {
    const context = await browser.newContext({ viewport: profile.viewport, hasTouch: profile.hasTouch, isMobile: profile.hasTouch, reducedMotion: 'reduce', deviceScaleFactor: 1 });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.addInitScript(() => {
      if (top !== self) return;
      const stats = { lcp: 0, cls: 0 };
      try { new PerformanceObserver(list => { for (const e of list.getEntries()) stats.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
      try { new PerformanceObserver(list => { for (const e of list.getEntries()) if (!(e as any).hadRecentInput) stats.cls += (e as any).value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
      Object.assign(window, { uxMetrics: stats });
    });
    await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
    try {
      const page = await context.newPage();
      const errors: string[] = [], scripts = new Set<string>();
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.on('response', r => { const u = new URL(r.url()); if (u.origin === s.appOrigin && /^\/assets\/.+\.js$/.test(u.pathname) && r.ok()) scripts.add(u.pathname); });
      phase('Discover');
      await page.goto(s.appOrigin+'/#site'); // the plain page: the bare address opens the 3D room
      await page.locator('main.discover h1').waitFor();
      await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
      await shellFits(page, `${profile.label} discover`);
      await page.waitForTimeout(250);
      const metrics = await page.evaluate(() => (window as any).uxMetrics);
      const total = [...scripts].reduce((n,p) => existsSync(path.join(dist,p)) ? n+gzipSync(readFileSync(path.join(dist,p))).length : n, 0);
      t.diagnostic(`${profile.label} Discover lab sample: ${total} gzip JS bytes requested, LCP ${Math.round(metrics.lcp)}ms, CLS ${metrics.cls.toFixed(3)} (not field p75)`);
      await save(page, `${profile.label}-discover`);
      phase('Sign-in modality and command palette');

      // Native top layer is inert outside the dialog and all keyboard controls
      // remain traversable; nothing approves or calls a wallet.
      const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
      await signIn.focus();
      await signIn.click();
      const modal = page.getByRole('dialog', { name: 'Sign in' });
      await modal.waitFor();
      assert.equal(await modal.evaluate(e => e.matches(':modal') && e.contains(document.activeElement)), true);
      for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); assert.equal(await modal.evaluate(e => e.contains(document.activeElement)), true, 'Tab escaped sign-in'); }
      await page.keyboard.press('Escape');
      await modal.waitFor({ state: 'detached' });
      assert.equal(await signIn.evaluate(e => e === document.activeElement), true, 'Escape did not restore opener');
      const finder = page.getByRole('button', { name: 'Find anything' });
      await finder.click();
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await palette.waitFor();
      await palette.getByRole('combobox').fill('Create a new game');
      await palette.getByRole('option', { name: /Create a new game/ }).waitFor();
      await page.keyboard.press('Enter');
      await page.locator('main.create h1').waitFor();
      await page.waitForFunction(() => document.activeElement === document.querySelector('main.create#main-content'));
      assert.equal(await page.locator('main.create .orb').evaluate(e => getComputedStyle(e).transform), 'none', 'reduced-motion orb moved');
      assert.equal(await page.locator('main.create .cube').first().evaluate(e => getComputedStyle(e).animationName), 'none', 'reduced-motion cube animated');
      await shellFits(page, `${profile.label} create`);
      await save(page, `${profile.label}-create`);
      phase('Create and reduced motion passed');
      if (profile.hasTouch) {
        const hit = await page.getByRole('button', { name: 'Sign in', exact: true }).boundingBox();
        assert.ok(hit && hit.height >= 43.5 && hit.width >= 43.5, 'coarse sign-in target too small');
      }

      // Local guest fixture, separate from the tested dismiss flow.
      await page.evaluate(session => localStorage.setItem('genie.session', JSON.stringify(session)), { mode: 'guest', token: guest.token, user: guest.user });
      for (const [name, href, selector] of [
        ['projects', '/games', 'main.creator-dashboard'],
        ['marketplace', '/packs', 'main h1'],
        ['studio', `/g/${game.id}`, 'main.studio'],
        ['play', `/p/${game.id}`, 'main.play'],
      ]) {
        phase(`Opening ${name}`);
        await page.goto(s.appOrigin + href);
        await page.locator(selector).first().waitFor({ timeout: 25_000 });
        await shellFits(page, `${profile.label} ${name}`);
        if (name === 'studio') {
          // A mounted canvas alone only proves the loading shell. Require a
          // successful engine draw + acknowledged draft before any screenshot.
          await page.locator('main.studio .studio-preview-status.is-ready').waitFor({ timeout: 40_000 });
          const activeSelector = 'iframe[data-game-frame="active"]';
          const {node, frame} = await runningFrame(page, activeSelector);
          const stable = async (label: string) => {
            assert.equal(await node.evaluate((e, sel) => e.isConnected && e === document.querySelector(sel), activeSelector), true, `${label} replaced the active game iframe`);
            const bounds = await page.locator(activeSelector).boundingBox();
            assert.ok(bounds && bounds.width > 160 && bounds.height >= 240, `${label} hides game viewport: ${JSON.stringify(bounds)}`);
            assert.equal(await frame.evaluate(() => (window as any).__genie.status), 'running');
            await shellFits(page, label);
          };
          await stable(`${profile.label} Studio`);
          await page.getByRole('button', { name: 'Studio menu' }).click(); // the setting is in the menu
          const quality=page.getByRole('combobox',{name:'Graphics quality'});
          assert.equal(await quality.inputValue(),'auto');
          await quality.selectOption('low');
          await frame.waitForFunction(()=> (window as any).__genie.graphics?.playerQuality==='low',undefined,{timeout:15000});
          await page.keyboard.press('Escape');
          await page.locator('#studio-menu').waitFor({ state: 'detached' });
          await stable(`${profile.label} quality change retained Studio frame`);
          assert.equal(await page.evaluate(()=>localStorage.getItem('pump-engine.graphics-quality')),'low');
          await page.locator('.creator-viewport').scrollIntoViewIfNeeded();
          await save(page, `${profile.label}-studio`);
          phase('Studio running; viewport passed');
          const activate = async (target: ReturnType<Page['locator']>) => { if (profile.hasTouch) await target.tap(); else await target.click(); };
          await activate(page.getByRole('button', { name: 'Studio menu' }));
          await activate(page.getByRole('button', { name: 'Inspect', exact: true }));
          const panel = page.getByRole('complementary', { name: 'Diagnostics & settings' });
          await panel.waitFor();
          await stable(`${profile.label} Studio inspector`);
          if (profile.label === 'phone') {
            const viewport = await page.locator('.creator-viewport').boundingBox();
            const inspector = await panel.boundingBox();
            assert.ok(viewport && inspector, 'compact Studio panels have measurable bounds');
            assert.ok(inspector.y >= viewport.y + viewport.height - 1, 'compact inspector overlaps running viewport');
            assert.equal(viewport.y, 0, 'nothing sits above the game');
          }
          if (profile.label === 'desktop') await page.locator('.creator-viewport').scrollIntoViewIfNeeded();
          // Compact screens stack their panels; capture the full document so
          // evidence includes the actual running viewport AND open inspector.
          await save(page, `${profile.label}-studio-inspector`, profile.label !== 'desktop');
          await activate(panel.getByRole('button', { name: 'performance' }));
          // from the profiler in the game's frame, through the checks of the page, to the table
          await panel.getByRole('table', { name: 'Processor time by part' }).getByRole('rowheader', { name: 'drawing' }).waitFor();
          await panel.getByText(/in all · .* textures/).waitFor();
          await stable(`${profile.label} Studio frame profile`);
          await save(page, `${profile.label}-studio-profile`, profile.label !== 'desktop');
          phase('Inspector passed with same running iframe');
          await activate(panel.getByRole('button', { name: 'Close', exact: true }));
          await panel.waitFor({ state: 'detached' });
          await stable(`${profile.label} Studio with the inspector closed`);
          phase('Inspector closed');
          continue;
        }
        if (name === 'play') {
          const { node,frame } = await runningFrame(page, 'iframe[title="Game"]');
          await page.getByRole('button', { name: 'More', exact: true }).click(); // the setting is under More on all of these screens
          const quality=page.getByRole('combobox',{name:'Graphics quality'});
          assert.equal(await quality.inputValue(),'low');
          await frame.waitForFunction(()=> (window as any).__genie.graphics?.playerQuality==='low',undefined,{timeout:15000});
          await quality.selectOption('auto');
          await frame.waitForFunction(()=> (window as any).__genie.graphics?.playerQuality==='auto',undefined,{timeout:15000});
          assert.ok(await node.evaluate(e=>e.isConnected),'published quality setting replaced frame');
          await page.getByRole('button', { name: 'Close', exact: true }).click();
          if (profile.label === 'desktop') {
            await frame.locator('#view').click();
            assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'IFRAME');
            await page.keyboard.press('Tab'); await page.waitForTimeout(300);
            assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'IFRAME', 'Tab belongs to a published game');
            await page.keyboard.press('Shift+Tab');
            await page.waitForFunction(() => document.activeElement?.tagName !== 'IFRAME');
          }
        }
        await save(page, `${profile.label}-${name}`);
        phase(`${name} passed`);
      }
      if (profile.label === 'phone') {
        await page.setViewportSize({ width: 844, height: 390 });
        await shellFits(page, 'landscape play');
        await save(page, 'landscape-play');
        phase('Landscape Play passed');
        await page.setViewportSize({ width: 320, height: 640 });
        await page.goto(s.appOrigin + '/create');
        await page.locator('main.create h1').waitFor();
        await shellFits(page, '320 CSS px create');
        await save(page, '320-create');
        phase('320 CSS px reflow passed');
      }
      if (profile.label === 'desktop' && screenshots) {
        // Static, test-only component gallery using the actual production CSS.
        // It does not mutate the mounted React app or expose a product route.
        const links = [...readFileSync(path.join(dist,'index.html'),'utf8').matchAll(/href="(\/assets\/[^" ]+\.css)"/g)].map(m=>`<link rel="stylesheet" href="${m[1]}">`).join('');
        const html = `<!doctype html><html lang="en"><meta charset="utf-8">${links}<div id="root"><main class="page"><h1>BUIDL component states</h1><section><h2>Actions</h2><div class="row wrap"><button class="primary">Primary</button><button>Secondary</button><button class="quiet">Quiet</button><button disabled>Disabled</button><button aria-pressed="true">Selected</button><button autofocus>Focus</button></div></section><section><h2>Feedback</h2><div class="notice" role="status">Saved locally</div><div class="notice bad" role="alert">Update failed; previous version is safe.</div><p><b class="tag is-published">Published</b> · <b class="tag is-draft">Draft</b></p></section><section><h2>Forms</h2><label>Project name<input value="Local world"></label><label>Details<textarea rows="2">Preview changes before publishing.</textarea></label><label>Access<select><option>Private</option><option>Public</option></select></label></section></main></div></html>`;
        const gallery = await context.newPage();
        await gallery.route('**/ux-test-gallery', r => r.fulfill({ contentType: 'text/html', body: html }));
        await gallery.goto(s.appOrigin + '/ux-test-gallery');
        await gallery.locator('button[autofocus]').focus();
        await gallery.evaluate(() => document.fonts.ready);
        await save(gallery, 'component-gallery');
        await gallery.close();
      }
      assert.deepEqual(errors, [], `${profile.label} uncaught browser errors`);
      phase('Profile passed with no console errors');
    } finally { await context.close(); }
  }
});
