import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { setCover } from '../server/store.ts';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'web/dist');

// Exercise the real production app and actual local HTTP routes. All accounts,
// games and thumbnails are disposable fixtures; no AI provider, wallet, external
// assets, production server or paid feature is contacted.
test('public BUIDL landing: permanent brand hero, real discovery, keyboard and phone layout', { timeout: 150_000 }, async t => {
  if (!existsSync(path.join(dist, 'index.html'))) return t.skip('Run npm run build before landing browser QA.');
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--mute-audio'] }); }
  catch (err) { if (process.env.GENIE_CHROME_PATH) throw err; return t.skip('A Chrome-compatible browser is required.'); }
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  let dir: string | undefined;
  const old = Object.fromEntries(['DATA_DIR','APP_ORIGIN','GAME_ORIGIN','TEMPLATES_DIR','COLLECT_FEES_MINUTES'].map(k => [k, process.env[k]]));
  t.after(async () => {
    try { await browser.close(); }
    finally { try { await server?.close(); }
      finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } if (dir) await rm(dir, { recursive: true, force: true }); }
    }
  });
  dir = await mkdtemp(path.join(tmpdir(), 'buidl-landing-'));
  process.env.DATA_DIR = dir;
  delete process.env.APP_ORIGIN; delete process.env.GAME_ORIGIN; delete process.env.TEMPLATES_DIR;
  process.env.COLLECT_FEES_MINUTES = '10';
  const providerInvocations: string[] = [];
  const s = server = await startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, proxySecret: '', trustProxy: false,
    gamesRepo: null, chain: { networks: [], sponsor: false }, maker: { meshyKey: undefined, tripoKey: undefined, elevenKey: undefined, blender: null, paidPerDay: 0, paidPerUser: 0 }, wishers: [],
    loadGenie: async () => ({ genieMode: () => 'off', async grantWish() { providerInvocations.push('wish'); throw Error('No live AI in landing tests'); } }),
  });
  const api = async (route: string, method = 'GET', body?: unknown, token?: string) => {
    const res = await fetch(s.appOrigin + '/api/' + route, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json(); assert.ok(res.ok, `${route}: ${JSON.stringify(data)}`); return data;
  };
  const owner = await api('guest', 'POST', { name: 'Landing owner' });
  const peer = await api('guest', 'POST', { name: 'Landing peer' });
  const create = (title: string, token: string) => api('games', 'POST', { title, template: 'blank' }, token);
  const race = await create('Amber racing world', owner.token);
  const puzzle = await create('Indigo puzzle world', peer.token);
  const hidden = await create('Private unlisted world', peer.token);
  const draft = await create('Owner draft project', owner.token);
  const shared = await create('Shared editing project', peer.token);
  const invitation = await api(`games/${shared.id}/builders/invite`, 'POST', {}, peer.token);
  await api(`games/${shared.id}/builders`, 'POST', { invite: invitation.invite }, owner.token);
  await api(`games/${race.id}`, 'PATCH', { discovery: { genre: 'racing', modes: ['coop'], style: '3d' } }, owner.token);
  await api(`games/${puzzle.id}`, 'PATCH', { discovery: { genre: 'puzzle', modes: ['solo'], style: '2d' } }, peer.token);
  await api(`games/${hidden.id}`, 'PATCH', { unlisted: true, discovery: { genre: 'racing', modes: ['coop'], style: '3d' } }, peer.token);
  for (const [game, token] of [[race, owner.token], [puzzle, peer.token], [hidden, peer.token]] as const) {
    // Publishing may assign a canonical slug, so use the returned metadata
    // instead of assuming that a public card links to /p/:id.
    Object.assign(game, await api(`games/${game.id}/publish`, 'POST', { version: game.draft }, token));
  }
  const publicHref = (game: { id: string; slug?: string }) => game.slug ? `/play/${game.slug}` : `/p/${game.id}`;
  const listed = await api('games');
  assert.ok(listed.some((game: { id: string }) => game.id === race.id) && listed.some((game: { id: string }) => game.id === puzzle.id), 'fixture games must be published');

  const artifactDir = process.env.BUIDL_LANDING_ARTIFACT_DIR;
  if (artifactDir) await mkdir(artifactDir, { recursive: true });
  const screenshot = async (page: Page, name: string, fullPage = false) => {
    if (!artifactDir) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(artifactDir, `${name}.png`), fullPage, animations: 'disabled' });
  };
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const browserWrites: string[] = [];
  const externalRequests: string[] = [];
  const context = async (width: number, height: number, touch = false) => {
    const c = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    contexts.push(c);
    await c.route('**/*', r => {
      const u = new URL(r.request().url());
      if (u.origin === s.appOrigin || u.origin === s.gameOrigin) return r.continue();
      externalRequests.push(u.origin + u.pathname); return r.abort();
    });
    const page = await c.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', r => { const u = new URL(r.url()); if (u.origin === s.appOrigin && u.pathname.startsWith('/api/') && !['GET','HEAD','OPTIONS'].includes(r.method())) browserWrites.push(`${r.method()} ${u.pathname}`); });
    return page;
  };
  const hero = (page: Page) => page.locator('.landing-hero');
  const featured = (page: Page) => page.locator('.landing-feature');
  const worlds = (page: Page) => page.locator('#worlds');
  const publicCard = (page: Page, game: { id: string; slug?: string }) => worlds(page).locator(`a[href="${publicHref(game)}"]`);
  const readyHome = async (page: Page) => {
    await hero(page).getByRole('heading', { level: 1 }).waitFor();
    await worlds(page).getByRole('searchbox', { name: 'Search worlds' }).waitFor();
    await publicCard(page, race).waitFor();
    await publicCard(page, puzzle).waitFor();
    assert.equal(await publicCard(page, hidden).count(), 0, 'unlisted game leaked into public world cards');
    assert.equal(await publicCard(page, draft).count(), 0, 'draft leaked into public world cards');
    assert.equal(await hero(page).locator('a[href="/create"]').count(), 1, 'one genuine create CTA belongs to brand hero');
    assert.equal(await hero(page).locator('a[href="#worlds"]').count(), 1, 'explore CTA must target actual discovery controls');
  };
  const fits = async (page: Page, width: number, label: string) => {
    const measured = await page.evaluate(() => ({ client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
    assert.ok(Math.abs(measured.client - width) <= 2, `${label}: real CSS viewport must be ${width}px (${JSON.stringify(measured)})`);
    assert.ok(measured.scroll <= measured.client + 2, `${label}: horizontal overflow (${JSON.stringify(measured)})`);
    assert.equal(await page.locator('header.shell').isVisible(), true);
    assert.equal(await page.locator('main.discover').count(), 1);
    assert.equal(await hero(page).evaluate(el => [el, ...el.querySelectorAll('*')].every(node => getComputedStyle(node).animationName === 'none' && getComputedStyle(node).transitionDuration.split(',').every(s => Number.parseFloat(s) === 0))), true, `${label}: reduced motion leaves decorative hero animation`);
  };
  try {
    const desktop = await context(1280, 800);
    await desktop.goto(s.appOrigin);
    await readyHome(desktop);
    // The featured candidate is fetched separately from public search. Let
    // both local requests settle before proving the absence of a feature.
    await desktop.waitForLoadState('networkidle');
    await fits(desktop, 1280, 'desktop no cover');
    const headline = await hero(desktop).getByRole('heading', { level: 1 }).innerText();
    assert.ok(headline.trim(), 'brand hero heading missing');
    assert.equal(await featured(desktop).count(), 0, 'no game has a cover; featured section must not be fabricated');
    await screenshot(desktop, 'desktop-no-cover');

    // An actual PNG for this test, made locally from an original geometry scene,
    // not a broken URL or a fake game thumbnail returned by a mocked response.
    const coverPage = await desktop.context().newPage();
    await coverPage.setViewportSize({ width: 320, height: 180 });
    await coverPage.setContent('<html><body style="margin:0;background:#172c44"><div style="height:180px;background:linear-gradient(135deg,#153755,#e9a152);display:grid;place-items:center"><div style="width:120px;height:120px;border:12px solid #d8e6ef;border-radius:25px;transform:rotate(-12deg);background:#23486e"></div></div></body></html>');
    const png = await coverPage.screenshot({ type: 'png' });
    await coverPage.close();
    await setCover(hidden.id, hidden.draft, png);
    await desktop.reload(); await readyHome(desktop); await desktop.waitForLoadState('networkidle');
    assert.equal(await featured(desktop).count(), 0, 'a covered unlisted game may not become featured');
    await setCover(race.id, race.draft, png);
    await desktop.reload(); await readyHome(desktop);
    await featured(desktop).locator(`a[href="${publicHref(race)}"]`).first().waitFor();
    const cover = featured(desktop).locator(`img[src*="/api/games/${race.id}/cover"]`).first();
    await cover.waitFor({ state: 'attached' });
    await cover.scrollIntoViewIfNeeded();
    assert.ok(await cover.evaluate(async node => { const img = node as HTMLImageElement; await img.decode(); return img.complete && img.naturalWidth > 0; }), 'featured cover did not decode');
    assert.equal(await featured(desktop).locator(`a[href="${publicHref(hidden)}"]`).count(), 0);
    assert.equal(await hero(desktop).getByRole('heading', { level: 1 }).innerText(), headline, 'featured game replaced permanent brand hero');
    assert.equal(await hero(desktop).locator(`img[src*="/api/games/${race.id}/cover"]`).count(), 0);
    await desktop.evaluate(() => window.scrollTo(0, 0));
    await screenshot(desktop, 'desktop-home'); await screenshot(desktop, 'desktop-full', true);

    // Actual keyboard navigation, hash target, and server-backed filters.
    const explore = hero(desktop).locator('a[href="#worlds"]');
    await explore.focus(); await desktop.keyboard.press('Enter');
    await desktop.waitForURL(/#worlds$/);
    const search = worlds(desktop).getByRole('searchbox', { name: 'Search worlds' });
    await search.focus(); await desktop.keyboard.type('Amber');
    await publicCard(desktop, race).waitFor(); await publicCard(desktop, puzzle).waitFor({ state: 'detached' });
    await worlds(desktop).getByLabel('Genre').selectOption('racing');
    await worlds(desktop).getByLabel('Game mode').selectOption('coop');
    await worlds(desktop).getByLabel('Presentation style').selectOption('3d');
    await desktop.waitForURL(/genre=racing/);
    await publicCard(desktop, race).waitFor();
    assert.equal(await publicCard(desktop, hidden).count(), 0);
    await search.fill('does-not-match-any-fixture');
    await worlds(desktop).locator('.landing-empty').waitFor();
    assert.equal(await publicCard(desktop, race).count(), 0);
    await worlds(desktop).getByRole('button', { name: 'Reset filters' }).click();
    await publicCard(desktop, race).waitFor(); await publicCard(desktop, puzzle).waitFor();
    const createLink = hero(desktop).locator('a[href="/create"]');
    await createLink.focus(); await desktop.keyboard.press('Enter');
    await desktop.waitForURL(/\/create$/); await desktop.locator('main.create h1').waitFor();
    assert.deepEqual(browserWrites, [], 'opening Create must not create games, start generation or incur a charge');

    // Template links and logged-in project links still enter the original routes.
    await desktop.goto(s.appOrigin); await readyHome(desktop);
    const template = desktop.locator('.landing-starters a[href^="/create?mode=manual"]').first();
    await template.waitFor(); const templateHref = await template.getAttribute('href'); assert.ok(templateHref);
    await template.click(); await desktop.waitForURL(u => u.pathname + u.search === templateHref); await desktop.locator('main.create').waitFor();
    await desktop.evaluate(session => localStorage.setItem('genie.session', JSON.stringify(session)), { mode: 'guest', token: owner.token, user: owner.user });
    await desktop.goto(s.appOrigin); await readyHome(desktop);
    await desktop.locator(`main a[href="/g/${draft.id}"]`).first().waitFor();
    await desktop.locator(`main a[href="/g/${shared.id}"]`).first().waitFor();
    assert.equal(await publicCard(desktop, hidden).count(), 0);
    await screenshot(desktop, 'desktop-signed-in', true);

    const phone = await context(390, 844, true);
    await phone.goto(s.appOrigin); await readyHome(phone); await fits(phone, 390, '390px touch');
    const phoneCreate = hero(phone).locator('a[href="/create"]');
    const phoneExplore = hero(phone).locator('a[href="#worlds"]');
    for (const target of [phoneCreate, phoneExplore]) {
      const bounds = await target.boundingBox(); assert.ok(bounds && bounds.height >= 43.5 && bounds.width >= 43.5, 'touch CTA target must be at least 44px');
    }
    await screenshot(phone, 'phone-home'); await screenshot(phone, 'phone-full', true);
    await phoneExplore.tap(); await phone.waitForURL(/#worlds$/);
    await worlds(phone).getByLabel('Genre').selectOption('puzzle');
    await publicCard(phone, puzzle).waitFor(); await publicCard(phone, race).waitFor({ state: 'detached' });
    await worlds(phone).getByRole('button', { name: 'Reset filters' }).tap();
    await publicCard(phone, race).waitFor(); await publicCard(phone, puzzle).waitFor();
    await phoneCreate.tap(); await phone.waitForURL(/\/create$/); await phone.locator('main.create h1').waitFor();
    await phone.setViewportSize({ width: 320, height: 640 });
    await phone.goto(s.appOrigin); await readyHome(phone); await fits(phone, 320, '320px touch reflow');
    await screenshot(phone, 'phone-320');
    assert.deepEqual(providerInvocations, [], 'AI provider was invoked');
    assert.deepEqual(browserWrites, [], 'landing navigation made unexpected write calls');
    assert.deepEqual(externalRequests, [], 'landing tried to contact an external service');
    assert.deepEqual(errors, [], 'uncaught browser or console errors');
    t.diagnostic('Verified real covered/unlisted/draft discovery, permanent hero, keyboard and touch CTA/filter paths, private signed-in projects, 1280/390/320 CSS-pixel reflow, reduced motion and no paid/provider or external calls.');
  } finally { await Promise.all(contexts.map(c => c.close())); }
});
