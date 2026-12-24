// The play page says who made a game and what it was remixed from, on a laptop and on a phone,
// and only tells people about Shift+Tab when they can press it.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { myProfile } from '../server/players.ts';
import * as store from '../server/store.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const root = path.resolve(import.meta.dirname, '..');
const webDir = process.env.BUIDL_PLAY_BROWSER_DIST ?? path.join(root, 'web', 'dist');
// A small world: what is tested is the page around it.
const code = `export default { title: 'Credit fixture', setup(w) { w.ground(() => 0); w.controller.mode = 'top'; }, update() {} };`;

test('play page: the maker, the source of a remix, and no keyboard hint on a phone', { timeout: 240_000 }, async (t) => {
  if (!existsSync(path.join(webDir, 'index.html'))) return t.skip('web app not built');
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-play-credit-'));
  process.env.DATA_DIR = dir;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    await browser.close(); await server?.close(); closeGameData(dir);
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir, loadGenie: async () => null, privyAppId: '', privyKey: '' });

  const long = 'ЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖЖ'; // the longest a name may be, with nowhere to break it
  await myProfile({ id: 'grace', name: long });
  await myProfile({ id: 'ada', name: 'Ada Lovelace' });
  const make = async (ownerId: string, title: string, remixOf?: string, publish = true) => {
    const g = await store.createGame({ ownerId, title, template: 'blank', ...(remixOf ? { remixOf } : {}) });
    await store.setRemixAllowed(g.id, ownerId, true); // off until the owner says so
    if (publish) await store.publish(g.id, await store.saveVersion(g.id, code, 'fixture'));
    return g.id;
  };
  const sourceTitle = 'Supercalifragilisticexpialidocious'.repeat(2);
  const source = await make('grace', sourceTitle);
  const sourcePath = `/play/${(await store.getGame(source))!.slug}`;
  const remix = await make('ada', 'My remix', source);
  const nameless = await make('nobody', 'Nameless');
  const lengthy = await make('ada', 'Supercalifragilisticexpialidocious'.repeat(2));
  const longNamed = await make('grace', 'My remix');
  await myProfile({ id: 'noa', name: 'אבגדה וזחטי כלמנס עפצקר שת אבגד' });
  const rightToLeft = await make('noa', 'Last Ember Survival');
  const hidden = await make('ada', 'Taken back', undefined, false);
  const orphan = await make('ada', 'Remix of a draft', hidden);

  const screenshots = process.env.BUIDL_PLAY_ARTIFACT_DIR;
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const errors: string[] = [], asked: string[] = [];
  const open = async (width: number, height: number, touch: boolean, game: string) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.route('**/*', (r) => ['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (new URL(r.url()).pathname === `/api/games/${source}`) asked.push(r.url()); });
    await page.goto(`${s.appOrigin}/p/${game}`);
    await page.getByText('1 here', { exact: true }).waitFor();
    return page;
  };
  const shot = async (p: Page, name: string) => { if (screenshots) await p.screenshot({ path: path.join(screenshots, `${name}.png`) }); };
  const panel = (p: Page) => p.locator('#play-side-panel');
  const maker = (p: Page) => panel(p).locator('.play-panel__maker');
  const origin = (p: Page) => panel(p).locator('.play-panel__origin');
  const info = async (p: Page) => {
    if (!await p.getByRole('button', { name: 'Info & share', exact: true }).count()) await p.getByRole('button', { name: 'More', exact: true }).click();
    await p.getByRole('button', { name: 'Info & share', exact: true }).click();
    await p.locator('.play-panel__world').waitFor();
  };
  const fits = async (p: Page) => {
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways page scroll');
    const over = await p.locator('.play-panel__content').evaluate((content) => {
      const edge = content.getBoundingClientRect().right;
      return [content, ...content.querySelectorAll('.play-panel__world, .play-panel__world *')]
        .filter((e) => e.getBoundingClientRect().right > edge + 1 || (e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1))
        .map((e) => e.className || e.tagName);
    });
    assert.deepEqual(over, [], 'nothing overflows the info panel');
  };

  for (const [width, height, touch] of [[1366, 657, false], [390, 844, true]] as const) {
    asked.length = 0;
    const p = await open(width, height, touch, remix);
    assert.equal(await p.locator('.play-maker').count(), touch ? 0 : 1, 'a laptop names the maker in the header, a phone only in the panel');
    assert.equal(asked.length, 0, 'the source is not asked about before the panel is opened');
    await info(p);
    assert.equal(await maker(p).innerText(), 'by Ada Lovelace');
    const link = origin(p).getByRole('link', { name: sourceTitle, exact: true });
    await link.waitFor();
    assert.equal(await origin(p).innerText(), `Remix of ${sourceTitle} by ${long}`);
    assert.equal(await p.locator('.play-panel__hint').isVisible(), !touch, 'the Shift+Tab hint');
    await fits(p);
    await shot(p, `credit-${width}`);
    await p.getByRole('button', { name: 'Close', exact: true }).click();
    await info(p);
    await origin(p).getByRole('link').waitFor();
    assert.equal(asked.length, 1, 'asked once');

    // The link moves within the site, so the old room is left by the page itself and not by a reload.
    await p.evaluate(() => { (window as any).stayed = true; });
    await link.click();
    await p.waitForURL((u) => u.pathname === sourcePath);
    await p.getByText('1 here', { exact: true }).waitFor();
    assert.equal(await p.evaluate(() => (window as any).stayed), true);
    await info(p);
    assert.equal(await maker(p).innerText(), `by ${long}`);
    assert.equal(await origin(p).innerText(), 'Original world');
    await fits(p);
    await p.context().close();
  }

  const quiet = await open(1366, 657, false, nameless);
  await info(quiet);
  assert.equal(await maker(quiet).count(), 0, 'no public name, no maker line');
  assert.equal(await quiet.locator('.play-maker').count(), 0, 'and nothing, not even an empty place, in the header');
  await quiet.context().close();

  const draft = await open(390, 844, true, orphan);
  const answer = draft.waitForResponse((r) => new URL(r.url()).pathname === `/api/games/${hidden}`);
  await info(draft);
  assert.equal((await answer).status(), 404);
  assert.equal(await origin(draft).innerText(), 'Community remix');
  assert.equal(await panel(draft).getByRole('alert').count(), 0, 'no error is shown');
  await draft.context().close();

  // Laptops and tablets name the maker beside the title, in a bar no taller than one with no name to show.
  const header = (p: Page) => p.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect();
    const bar = document.querySelector('.play-toolbar')!, controls = bar.querySelector('.play-toolbar__controls')!;
    const h1 = bar.querySelector('h1')!, row = h1.parentElement!, by = row.querySelector<HTMLElement>('.play-maker');
    // The letters of the title that are on screen, leaving room for the ellipsis when it is cut.
    const cut = h1.scrollWidth > h1.clientWidth, edge = box(h1).right - (cut ? parseFloat(getComputedStyle(h1).fontSize) : -1);
    const text = h1.querySelector('strong')!.firstChild!, range = document.createRange();
    let letters = 0;
    for (; letters < text.textContent!.length; letters++) {
      range.setStart(text, letters); range.setEnd(text, letters + 1);
      if (range.getBoundingClientRect().right > edge) break;
    }
    const shown = !!by && box(by).top < box(row).bottom - 1;
    return {
      height: box(bar).height, letters, cut, shown, text: by?.innerText, full: by?.title,
      inside: shown && box(by!).left >= box(h1).right && box(by!).right <= box(row).right + 1 && box(by!).bottom <= box(row).bottom + 1 && box(by!).right <= box(controls).left,
      whole: !!by && by.scrollWidth <= by.clientWidth + 1,
      scrolls: controls.scrollWidth > controls.clientWidth + 1,
      sideways: document.documentElement.scrollWidth > window.innerWidth,
      overlap: box(row).right > box(controls).left + 1,
    };
  });
  const measure = async (name: string, game: string, widths: number[]) => {
    const p = await open(widths[0]!, 700, false, game);
    const found = new Map<number, Awaited<ReturnType<typeof header>>>();
    for (const width of widths) {
      await p.setViewportSize({ width, height: 700 });
      await p.waitForFunction((w) => window.innerWidth === w && !!document.querySelector('.play-toolbar--medium') === w <= 1560, width);
      const h = await header(p);
      assert.deepEqual([h.scrolls, h.sideways, h.overlap], [false, false, false], `${name}: no scrolling or overlap at ${width}`);
      found.set(width, h);
      await shot(p, `header-${name}-${width}`);
    }
    await p.context().close();
    return found;
  };
  const widths = [900, 1280, 1366, 1440, 1536, 1600];
  const without = await measure('nameless', nameless, widths);
  for (const [width, h] of await measure('named', remix, widths)) {
    assert.equal(h.text, 'by Ada Lovelace', `named at ${width}`);
    assert.ok(h.shown && h.inside && h.whole, `beside the title and not clipped at ${width}`);
    assert.equal(h.cut, false, `the whole title at ${width}`);
    assert.equal(h.height, without.get(width)!.height, `the bar is no taller at ${width}`);
  }
  for (const [width, h] of await measure('long-title', lengthy, [900, 1366])) {
    assert.ok(h.letters >= 12, `${h.letters} letters of a long title at ${width}`);
    assert.equal(h.shown, !h.cut, 'the name only where the whole title fits');
    assert.equal(h.height, without.get(width)!.height);
  }
  for (const [width, h] of await measure('long-name', longNamed, [900, 1366])) {
    assert.ok(h.shown && h.inside, `a long name is beside the title at ${width}`);
    assert.equal(h.full, long, 'all of it on hover');
    assert.equal(h.cut, false, 'the title comes first');
    assert.equal(h.height, without.get(width)!.height);
  }

  // A right-to-left name that has to be cut keeps its beginning, which is on the right.
  const rtl = await open(1001, 700, false, rightToLeft);
  const cutName = await rtl.locator('.play-maker bdi').evaluate((e) => ({
    cut: e.scrollWidth > e.clientWidth, ellipsis: getComputedStyle(e).textOverflow, direction: getComputedStyle(e).direction,
    inside: e.getBoundingClientRect().right <= e.parentElement!.getBoundingClientRect().right + 1,
  }));
  assert.deepEqual(cutName, { cut: true, ellipsis: 'ellipsis', direction: 'rtl', inside: true });
  await shot(rtl, 'header-right-to-left-1001');
  await rtl.context().close();

  // A wide screen also names the maker beside the title, and a tablet there is not told about Shift+Tab either.
  const wide = await open(1920, 1080, false, remix);
  const byline = wide.locator('.play-toolbar .play-maker');
  const top = async (selector: string) => (await wide.locator(selector).boundingBox())!.y;
  assert.equal(await byline.innerText(), 'by Ada Lovelace');
  assert.ok(await top('.play-maker') < await top('.play-identity h1') + 20, 'beside the title');
  await shot(wide, 'credit-wide');
  await wide.context().close();

  const crowded = await open(1600, 900, false, source);
  assert.ok(await crowded.locator('.play-identity h1').evaluate((h1) => h1.getBoundingClientRect().right <= h1.closest('.play-identity')!.getBoundingClientRect().right + 1), 'the title keeps to its room');
  const hiddenByline = await crowded.locator('.play-maker').evaluate((e) => e.getBoundingClientRect().top >= e.parentElement!.getBoundingClientRect().bottom - 1);
  assert.ok(hiddenByline, 'the name gives way to a long title');
  await crowded.context().close();

  // One at a time, so each is alone in the room.
  const laptop = await open(1360, 800, false, remix);
  assert.ok(await laptop.locator('.play-key-hint').isVisible(), 'a laptop keeps the hint');
  await laptop.context().close();
  const tablet = await open(1366, 1024, true, remix);
  assert.equal(await tablet.locator('.play-key-hint').isVisible(), false, 'a tablet does not');
  assert.deepEqual(errors, []);
});
