// The front page on a small phone: the idea question is on the first screen, the site's links take one row,
// and the round helper button is never on top of anything that matters.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const built = existsSync(path.join(import.meta.dirname, '../web/dist/index.html'));
const MAIN = ['#landing-title', '.landing-hero-start label', '.landing-hero-start textarea', '.landing-hero-hint', '.landing-hero-actions .button', '#landing-play-note:not(:empty)'];
const CREATE = ['.sitewide-composer-prompt > span', '.sitewide-create textarea', '.sitewide-launch-submit button', '.sitewide-quickstart button'];

test('small phone: the question is on the first screen and nothing lies on it', { timeout: 240_000 }, async (t) => {
  if (!built) return t.skip('Build the web app first.');
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--mute-audio'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-small-phone-'));
  process.env.DATA_DIR = dir;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    try { await browser.close(); await server?.close(); } finally {
      if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, gamesRepo: null, chain: { networks: [], sponsor: false }, wishers: [], loadGenie: async () => null });
  const res = await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Bartholomew Longname' }) });
  assert.ok(res.ok);
  const guest = await res.json() as { token: string; user: unknown };
  // One published world, so that the front page offers "Play now" with its words under it.
  const post = async (route: string, body: unknown) => {
    const made = await fetch(`${s.appOrigin}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${guest.token}` }, body: JSON.stringify(body) });
    const data = await made.json();
    assert.ok(made.ok, `${route}: ${JSON.stringify(data)}`);
    return data as { id: string; draft: number };
  };
  const world = await post('games', { title: 'Lantern Hollow Treasure Run', template: 'blank' });
  await post(`games/${world.id}/publish`, { version: world.draft });
  const errors: string[] = [];

  const open = async (width: number, height: number, signedIn: boolean) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    await context.addInitScript(NO_POINTER_LOCK);
    if (signedIn) await context.addInitScript((session) => localStorage.setItem('genie.session', session), JSON.stringify({ mode: 'guest', ...guest }));
    await context.route('**/*', (r) => ['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on('pageerror', (e) => errors.push(e.message));
    return page;
  };
  /** The greeting looks again on every scroll and resize, and a few times a second. */
  const settle = (page: Page) => page.waitForTimeout(450);
  const scroll = async (page: Page, y: number) => { await page.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y); await settle(page); };
  const noOverflow = async (page: Page, label: string) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${label}: the page scrolls sideways`);
  /** Which of these the round button lies on. Also whether it can be seen. */
  const button = (page: Page, targets: string[]) => page.evaluate((selectors) => {
    const b = document.querySelector('.tour-genie');
    if (!b || getComputedStyle(b).visibility === 'hidden') return { shows: false, on: [] as string[], top: 0 };
    const c = b.getBoundingClientRect();
    const on = selectors.filter((q) => [...document.querySelectorAll(q)].some((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top;
    }));
    return { shows: true, on, top: c.top };
  }, targets);
  /** Down the first two screens in steps: never on anything main, appearing for good, in one place. */
  const walk = async (page: Page, height: number, targets: string[], label: string) => {
    const seen: boolean[] = [], tops = new Set<number>();
    for (let y = 0; y <= height * 2; y += 100) {
      await scroll(page, y);
      const now = await button(page, targets);
      assert.deepEqual(now.on, [], `${label}: the button is on these after scrolling ${y}`);
      seen.push(now.shows);
      if (now.shows) tops.add(now.top);
    }
    assert.ok(seen.at(-1), `${label}: the button is there once the first screens have gone by`);
    assert.ok(seen.filter((shows, i) => shows && !seen[i - 1]).length <= (seen[0] ? 2 : 1), `${label}: the button blinks ${seen}`);
    assert.equal(tops.size, 1, `${label}: the button hops`);
  };

  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [568, 320]] as const) for (const signedIn of [false, true]) {
    const label = `${width}x${height}${signedIn ? ' signed in' : ''}`;
    const page = await open(width, height, signedIn);
    await page.goto(s.appOrigin);
    await page.locator('.landing-hero textarea').waitFor();
    if (signedIn) await page.locator('header .who').waitFor();
    await page.locator('#landing-play-note:not(:empty)').waitFor();
    await page.locator('.tour-genie, .tour-welcome').first().waitFor({ state: 'attached' });
    await settle(page);
    await noOverflow(page, label);
    if (width >= 375) assert.ok(await page.locator('header nav').evaluate((nav) => nav.scrollWidth <= nav.clientWidth), `${label}: six links fit one row here`);
    const header = (await page.locator('#root > header').boundingBox())!;
    assert.ok(header.height <= 112, `${label}: the header is ${header.height} high`);

    // every link by keyboard, in the order it is read, each one tall enough and wholly in sight
    await page.locator('header .brand').focus();
    const links = page.locator('header nav a');
    const inSight = async (i: number) => {
      const state = await links.nth(i).evaluate((a) => {
        const r = a.getBoundingClientRect(), n = a.parentElement!.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { focused: a === document.activeElement, whole: r.left >= n.left - 1 && r.right <= n.right + 1, onTop: document.elementFromPoint(x, y) === a, height: r.height, size: parseFloat(getComputedStyle(a).fontSize) };
      });
      assert.ok(state.height >= 44 && state.size >= 13, `${label}: link ${i} is ${state.height} high with ${state.size}px text`);
      assert.deepEqual([state.focused, state.whole, state.onTop], [true, true, true], `${label}: link ${i} is out of sight`);
    };
    assert.equal(await links.count(), 6);
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); await inSight(i); }
    for (let i = 4; i >= 0; i--) { await page.keyboard.press('Shift+Tab'); await inSight(i); }
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    // Create stays on screen wherever the strip is scrolled to
    for (const left of [0, 9999]) {
      assert.ok(await page.locator('header nav').evaluate((nav, to) => {
        nav.scrollLeft = to;
        const n = nav.getBoundingClientRect(), c = nav.querySelector('.create-nav')!.getBoundingClientRect();
        return c.left >= n.left - 1 && c.right <= n.right + 1;
      }, left), `${label}: Create has scrolled away`);
    }

    await walk(page, height, MAIN, label);

    // pressing it opens the card
    await page.getByRole('button', { name: 'Need a hand?' }).click();
    const card = page.locator('.tour-welcome');
    await card.waitFor();
    await card.getByRole('button', { name: 'Close' }).click();
    await card.waitFor({ state: 'detached' });
    assert.ok(await page.locator('.tour-genie').evaluate((el) => el === document.activeElement), `${label}: the focus goes back to the button`);
    await scroll(page, 0);
    assert.ok((await button(page, [])).shows, `${label}: a button with the focus is not taken away`);

    // the way in that is always there
    await page.getByRole('button', { name: 'New here? Show me how' }).click();
    await page.locator('.tour-card').getByRole('heading', { name: 'Let’s make a game!' }).waitFor();
    await page.context().close();
  }

  // The words under "Play now", at every place the page can be scrolled to.
  for (const [width, height] of [[320, 568], [360, 640]] as const) for (const signedIn of [false, true]) {
    const label = `caption ${width}x${height}${signedIn ? ' signed in' : ''}`;
    const small = await open(width, height, signedIn);
    // the worlds come late, after the button has already found its place
    let release = () => {};
    const held = new Promise<void>((done) => { release = done; });
    await small.route(/\/api\/games(\?|$)/, async (r) => { await held; await r.continue(); });
    await small.goto(s.appOrigin);
    await small.locator('.tour-genie').waitFor({ state: 'attached' });
    await settle(small);
    assert.equal(await small.locator('#landing-play-note').textContent(), '', `${label}: the caption is empty at first`);
    release();
    await small.locator('#landing-play-note:not(:empty)').waitFor();
    await settle(small);
    const end = await small.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    const note = (await small.locator('#landing-play-note').boundingBox())!;
    let shown = false;
    // finely while the caption goes past, then on down the page
    for (let y = 0; y <= Math.min(end, note.y + note.height + height); y += 24) {
      await small.evaluate((top) => scrollTo({ top, behavior: 'instant' }), y);
      await small.waitForTimeout(80);
      const now = await button(small, ['#landing-play-note']);
      assert.deepEqual(now.on, [], `${label}: the button is on the caption after scrolling ${y}`);
      shown ||= now.shows;
    }
    assert.ok(shown, `${label}: the button still appears further down`);
    await small.context().close();
  }
  // where there is room for the greeting card, it leaves the caption clear too
  for (const [width, height] of [[390, 844], [1366, 800]] as const) {
    const roomy = await open(width, height, false);
    await roomy.goto(s.appOrigin);
    await roomy.locator('#landing-play-note:not(:empty)').waitFor();
    await roomy.locator('.tour-genie, .tour-welcome').first().waitFor({ state: 'attached' });
    await settle(roomy);
    assert.ok(await roomy.evaluate(() => {
      const card = document.querySelector('.tour-welcome'), note = document.querySelector('#landing-play-note')!.getBoundingClientRect();
      if (!card) return true;
      const c = card.getBoundingClientRect();
      return !(note.left < c.right && note.right > c.left && note.top < c.bottom && note.bottom > c.top);
    }), `${width}x${height}: the greeting card is on the caption`);
    await roomy.context().close();
  }

  // The first screen of the smallest phone: headline, the whole question and the start of the box, with nothing on them.
  const page = await open(320, 568, false);
  await page.goto(s.appOrigin);
  await page.locator('.landing-hero textarea').waitFor();
  await page.locator('.tour-genie').waitFor({ state: 'attached' });
  await settle(page);
  for (const [selector, needs] of [['#landing-title', 1], ['.landing-hero-start label', 1], ['.landing-hero-start textarea', .4]] as const) {
    assert.ok(await page.locator(selector).evaluate((el, part) => {
      const r = el.getBoundingClientRect(), bottom = r.top + r.height * part - 2;
      return bottom <= innerHeight && [r.top + 2, bottom].every((y) => [r.left + 4, r.left + r.width / 2, r.right - 4].every((x) => el.contains(document.elementFromPoint(x, y))));
    }, needs), `${selector} is not clear on the first screen`);
  }
  assert.equal((await button(page, [])).shows, false, 'there is no free place for the button at the top');
  // typing with the keyboard up, then the phone's other sizes
  await page.locator('.landing-hero textarea').focus();
  for (const height of [330, 420, 568]) {
    await page.setViewportSize({ width: 320, height });
    await settle(page);
    assert.deepEqual((await button(page, MAIN)).on, [], `keyboard leaving ${height}: the button is on the text`);
  }
  // text twice the size
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  await walk(page, 568, MAIN, 'large text');

  // the page somebody is on keeps its link in sight
  await page.goto(`${s.appOrigin}/docs`);
  await page.locator('header nav a[aria-current]').waitFor();
  await settle(page);
  assert.ok(await page.locator('header nav a[aria-current]').evaluate((a) => {
    const r = a.getBoundingClientRect(), n = a.parentElement!.getBoundingClientRect();
    return r.left >= n.left - 1 && r.right <= n.right + 1;
  }), 'the current page’s link is out of sight');
  assert.ok(await page.locator('header nav').getByRole('link', { name: 'Packs' }).evaluate((a) => {
    const r = a.getBoundingClientRect();
    return [r.left + 4, r.left + r.width / 2, r.right - 4].every((x) => document.elementFromPoint(x, r.top + r.height / 2) === a);
  }), 'the current page’s link lies on its neighbour');
  await page.context().close();

  // Create has its own question and button: the same rule holds there
  for (const [width, height] of [[320, 568], [390, 844]] as const) {
    const create = await open(width, height, false);
    await create.goto(`${s.appOrigin}/create?mode=prompt`);
    await create.locator('.sitewide-create textarea').waitFor();
    await create.locator('.tour-genie, .tour-welcome').first().waitFor({ state: 'attached' });
    await settle(create);
    if (await create.locator('.tour-genie').count()) await walk(create, height, CREATE, `create ${width}x${height}`);
    await noOverflow(create, `create ${width}x${height}`);
    await create.context().close();
  }
  assert.deepEqual(errors, []);
});
