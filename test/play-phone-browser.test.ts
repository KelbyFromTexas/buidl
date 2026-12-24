// The play page on a phone: the game gets the screen, one row sits above it, and everything else is under More.
// On a laptop or tablet every button fits too, and only a wide desktop shows the whole toolbar.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import WebSocket from 'ws';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { createGame, publish, saveVersion, setHosting, setRemixAllowed } from '../server/store.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const root = path.resolve(import.meta.dirname, '..');
const webDir = process.env.BUIDL_PLAY_BROWSER_DIST ?? path.join(root, 'web', 'dist');
const code = `export default { title: 'Phone fixture', setup(w) { w.ground(() => 0); w.controller.mode = 'top'; }, update() {} };`;

test('play page on a phone: the game gets the screen and every play control can be found', { timeout: 240_000 }, async (t) => {
  if (!existsSync(path.join(webDir, 'index.html'))) return t.skip('web app not built');
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-play-phone-'));
  process.env.DATA_DIR = dir;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    await browser.close(); await server?.close(); closeGameData(dir);
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir, loadGenie: async () => null, privyAppId: '', privyKey: '' });
  const api = async (route: string, body?: unknown) => {
    const res = await fetch(`${s.appOrigin}/api/${route}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok(res.ok, `${route}: ${res.status}`);
    return await res.json() as any;
  };
  const owner = await api('guest', { name: 'Phone owner' });
  const game = await createGame({ ownerId: owner.user.id, title: 'A world with a very long name that cannot fit on any phone', template: 'blank' });
  await setRemixAllowed(game.id, game.ownerId, true); // off until the owner says so
  await publish(game.id, await saveVersion(game.id, code, 'fixture'));
  await setHosting(game.id, { maxPlayers: 4, access: 'open' });
  const draft = await createGame({ ownerId: owner.user.id, title: 'Not out yet', template: 'blank' });

  const screenshots = process.env.BUIDL_PLAY_ARTIFACT_DIR;
  if (screenshots) await mkdir(screenshots, { recursive: true });
  const shot = async (p: Page, name: string) => { if (screenshots) await p.screenshot({ path: path.join(screenshots, `${name}.png`) }); };
  const errors: string[] = [];
  let welcomes = 0;
  const open = async (viewport: { width: number; height: number }, touch = true) => {
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.route('**/*', (r) => ['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('websocket', (ws) => { ws.on('framereceived', ({ payload }) => { if (String(payload).includes('"t":"welcome"')) welcomes++; }); });
    return page;
  };
  const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });
  const bar = (p: Page) => p.locator('main.sitewide-play > .play-toolbar');
  const home = (p: Page) => bar(p).getByRole('link', { name: 'Home', exact: true });
  const panel = (p: Page) => p.locator('#play-side-panel');
  const focused = (l: Locator) => l.evaluate((e) => e === document.activeElement);
  const box = async (l: Locator) => { const b = await l.boundingBox(); assert.ok(b, 'has a place on the page'); return b; };
  const playing = async (p: Page) => {
    await p.getByText('1 here', { exact: true }).waitFor();
    await p.frameLocator('iframe[title="Game"]').locator('canvas').first().waitFor();
  };
  const fits = async (p: Page, gameHeight: number, barHeight: number) => {
    const size = p.viewportSize()!;
    await p.waitForFunction(() => document.querySelector('.play-toolbar--compact'));
    assert.equal(await p.locator('header.shell').isVisible(), false, 'no site menu');
    const stage = await box(p.locator('.play-stage')), row = await box(bar(p));
    assert.ok(stage.height >= gameHeight, `game area ${stage.height}`);
    assert.ok(row.height <= barHeight, `bar ${row.height}`);
    const scroll = await p.evaluate(() => ({ x: document.documentElement.scrollWidth, y: document.documentElement.scrollHeight }));
    assert.ok(scroll.x <= size.width && scroll.y <= size.height, `no page scrollbar: ${JSON.stringify(scroll)}`);
    assert.ok(await bar(p).evaluate((e) => e.scrollWidth <= e.clientWidth), 'the row does not scroll sideways');
    for (const target of [home(p), button(p, 'Invite'), button(p, 'More')]) {
      const b = await box(target);
      assert.ok(b.width >= 43.5 && b.height >= 43.5 && b.x >= 0 && b.x + b.width <= size.width && b.y >= 0, `whole touch target: ${JSON.stringify(b)}`);
    }
  };

  const page = await open({ width: 390, height: 844 });
  await page.goto(`${s.appOrigin}/p/${game.id}`);
  await playing(page);
  await shot(page, 'phone');
  await fits(page, 760, 56);
  const frame = await page.locator('iframe[title="Game"]').elementHandle();
  assert.ok(frame);
  const same = async () => {
    assert.ok(await frame.evaluate((e) => e.isConnected && e === document.querySelector('iframe[title="Game"]')), 'same game frame');
    assert.equal(welcomes, 1, 'same room, joined once');
  };

  // Shift+Tab out of the game lands on something that can be seen.
  await page.frameLocator('iframe[title="Game"]').locator('canvas').first().click({ position: { x: 40, y: 40 } });
  await page.keyboard.press('Shift+Tab');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Home');

  // Everything the desktop toolbar has, once.
  await button(page, 'More').tap();
  await panel(page).waitFor();
  await shot(page, 'phone-more');
  assert.ok(await focused(button(page, 'Close')));
  for (const name of ['Private room', 'Lobby', 'Watch', 'Like · 0', 'Remix', 'Info & share', 'Feedback', 'Chat', 'Full screen', 'Sign in']) {
    assert.equal(await button(page, name).count(), 1, `one ${name}`);
    await button(page, name).scrollIntoViewIfNeeded();
    assert.ok((await box(button(page, name))).height >= 43.5, `${name} is a touch target`);
  }
  assert.equal(await page.getByRole('combobox', { name: 'Graphics quality' }).count(), 1);
  assert.equal(await page.getByRole('button', { name: /^Buy / }).count(), 0, 'no coin, no Buy');
  assert.equal(await panel(page).getByRole('link', { name: 'Edit' }).count(), 0, 'Edit is for the owner');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'detached' });
  assert.ok(await focused(button(page, 'More')), 'Escape returns to More');
  for (const [name, title] of [['Lobby', 'Multiplayer lobby'], ['Feedback', 'Creator updates & feedback'], ['Chat', 'Public game chat'], ['Info & share', 'World information']] as const) {
    await button(page, 'More').tap();
    await button(page, name).tap();
    await page.getByRole('complementary', { name: title }).waitFor();
    await button(page, 'Close').tap();
    await panel(page).waitFor({ state: 'detached' });
    assert.ok(await focused(button(page, 'More')), `closing ${title} returns to More`);
  }

  // The invite: the phone's share window, then the clipboard, then the link on the page.
  const sharing = (error: string) => page.evaluate((error) => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => { (window as any).shared = data.url; if (error) throw new DOMException('no', error); } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { if ((window as any).noClipboard) throw new Error('denied'); (window as any).copied = text; } } });
  }, error);
  await sharing('');
  await button(page, 'Invite').tap();
  const invite = new URL(await page.waitForFunction(() => (window as any).shared).then((h) => h.jsonValue()) as string);
  assert.equal(invite.searchParams.get('seat'), '1');
  assert.ok(invite.searchParams.get('release'));
  await sharing('AbortError');
  await button(page, 'Invite').tap();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => (window as any).copied), undefined, 'closing the share window copies nothing');
  assert.equal(await panel(page).count(), 0);
  await sharing('NotAllowedError');
  await button(page, 'Invite').tap();
  const toast = page.getByText('Invite copied', { exact: true });
  await toast.waitFor();
  assert.equal(await page.evaluate(() => (window as any).copied), invite.href);
  assert.ok((await box(toast)).y >= (await box(bar(page))).height, 'the confirmation is below the buttons');
  await page.evaluate(() => { (window as any).noClipboard = true; });
  await button(page, 'Invite').tap();
  await page.getByRole('complementary', { name: 'World information' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'Link for friends' }).inputValue(), invite.href);
  await button(page, 'Close').tap();
  assert.ok(await focused(button(page, 'Invite')));

  // Turning the phone with the sheet open, and turning it back.
  await button(page, 'More').tap();
  await page.setViewportSize({ width: 844, height: 390 });
  await panel(page).getByRole('button', { name: 'Remix', exact: true }).waitFor();
  await shot(page, 'sideways-more');
  await button(page, 'Close').tap();
  await shot(page, 'sideways');
  await fits(page, 330, 48);
  await same();
  await page.setViewportSize({ width: 320, height: 640 });
  await fits(page, 560, 56);
  await page.setViewportSize({ width: 390, height: 844 });
  await same();

  // Signed in as the owner: Edit, the name, and a Like that really counts.
  await page.evaluate((session) => localStorage.setItem('genie.session', JSON.stringify(session)), { mode: 'guest', token: owner.token, user: owner.user });
  await page.reload();
  await playing(page);
  await button(page, 'More').tap();
  assert.equal(await panel(page).getByRole('link', { name: 'Edit' }).getAttribute('href'), `/g/${game.id}`);
  assert.equal(await panel(page).getByRole('link', { name: 'Phone owner' }).getAttribute('href'), '/me');
  await button(page, 'Like · 0').tap();
  await button(page, 'Liked · 1').waitFor();
  assert.equal((await api(`games/${game.id}`)).likes, 1);

  await button(page, 'Watch').tap();
  await page.waitForURL((u) => u.searchParams.get('watch') === '1');
  await button(page, 'More').tap();
  await panel(page).getByText(/Watching/).waitFor();
  assert.equal(await button(page, 'Join in').count(), 1, 'Join in is in the row, so not in More as well');
  assert.equal(await panel(page).getByRole('button', { name: 'Invite', exact: true }).count(), 1, 'Invite moved into More');
  await button(page, 'Close').tap();

  // Someone watching on a phone sees Join in without opening anything, down to the narrowest phone.
  for (const size of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(size);
    await page.goto(`${s.appOrigin}/p/${game.id}?watch=1`);
    await page.frameLocator('iframe[title="Game"]').locator('canvas').first().waitFor();
    const join = button(page, 'Join in');
    await join.waitFor();
    assert.equal(await join.count(), 1);
    assert.equal(await panel(page).count(), 0);
    const b = await box(join);
    assert.ok(b.width >= 43.5 && b.height >= 43.5 && b.x >= 0 && b.x + b.width <= size.width && b.y >= 0, `whole Join in: ${JSON.stringify(b)}`);
    const more = await box(button(page, 'More'));
    assert.ok(more.x + more.width <= size.width && b.x + b.width <= more.x, 'More is still whole, beside it');
    assert.ok(await bar(page).evaluate((e) => e.scrollWidth <= e.clientWidth), 'the row does not scroll sideways');
    assert.equal(await page.locator('.play-welcome').textContent(), '', 'a watcher is not told a name');
    await shot(page, `watching-${size.width}`);
    await join.tap();
    await page.waitForURL((u) => !u.searchParams.has('watch'));
    await playing(page);
  }

  // There is always a way home.
  await page.goto(`${s.appOrigin}/p/${draft.id}`);
  await page.getByRole('heading', { name: 'Not ready to play' }).waitFor();
  assert.ok(await home(page).isVisible(), 'unpublished');
  await page.route('**/token/pass', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Broken for this test"}' }));
  await page.goto(`${s.appOrigin}/p/${game.id}`);
  await page.getByRole('heading', { name: 'Could not open world' }).waitFor();
  assert.ok(await home(page).isVisible(), 'error');
  await home(page).tap();
  await page.locator('main.discover, main.desk').waitFor();
  assert.ok(await page.locator('header.shell').isVisible(), 'the menu is back off the play page');
  await page.context().close();

  // Laptops and tablets keep the menu, and every button is inside the window. The owner of a game with a coin has the most.
  const sizes = [[701, 700], [1000, 700], [1001, 700], [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1500, 900], [1560, 900]] as const;
  const inside = async (p: Page) => {
    const width = p.viewportSize()!.width;
    const outside = await bar(p).evaluate((row, width) => [...row.querySelectorAll('button, a, select')].filter((e) => {
      const b = e.getBoundingClientRect();
      return b.width > 0 && (b.left < 0 || b.right > width || b.top < 0 || b.bottom > innerHeight);
    }).map((e) => e.getAttribute('aria-label') || e.textContent), width);
    assert.deepEqual(outside, [], `off screen at ${width}`);
    const rows = await p.locator('.play-toolbar__controls').evaluate((e) => [...new Set([...e.querySelectorAll('button, a, select')].map((c) => c.getBoundingClientRect())
      .filter((b) => b.width > 0) // not what waits in the closed sound panel
      .map((b) => Math.round((b.top + b.bottom) / 8)))]);
    assert.equal(rows.length, 1, `one row of controls at ${width}: ${rows}`);
    assert.ok(await p.locator('.play-toolbar__controls').evaluate((e) => e.scrollWidth <= e.clientWidth), `the row does not scroll at ${width}`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways page scroll at ${width}`);
    assert.ok(await button(p, 'Full screen').isVisible(), 'Full screen');
  };
  const once = async (p: Page, names: (string | RegExp)[]) => {
    for (const name of names) assert.equal(await p.getByRole('button', { name, exact: true }).count(), 1, `one ${name} at ${p.viewportSize()!.width}`);
    assert.equal(await p.getByRole('combobox', { name: 'Graphics quality' }).count(), 1, 'one Graphics');
  };
  const laptop = await open({ width: 1280, height: 720 }, false);
  await laptop.context().addInitScript((session) => { if (top === self) localStorage.setItem('genie.session', session); }, JSON.stringify({ mode: 'guest', token: owner.token, user: owner.user }));
  await laptop.route(`**/api/games/${game.id}/launch`, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ market: {}, launch: { symbol: 'LONGCOIN' } }) }));
  await laptop.goto(`${s.appOrigin}/p/${game.id}`);
  await laptop.getByText('1 here', { exact: true }).waitFor();
  assert.ok(await laptop.locator('header.shell').isVisible());
  for (const [width, height] of sizes) {
    await laptop.setViewportSize({ width, height });
    await button(laptop, 'More').waitFor();
    // More is in the wider layout too, so measure only once the page has taken up this width's layout.
    await laptop.waitForFunction((lobby) => !!document.querySelector('.play-toolbar__controls')?.textContent?.includes('Lobby') === lobby, width > 1000);
    await inside(laptop);
    for (const name of ['Copy invite', 'Watch']) assert.ok(await button(laptop, name).isVisible(), `${name} at ${width}`);
    assert.ok(await bar(laptop).getByRole('link', { name: 'Edit' }).isVisible(), 'Edit');
    assert.equal(await button(laptop, 'Feedback').count(), 0, 'Feedback waits under More');
    await shot(laptop, `row-${width}`);
    await button(laptop, 'More').click();
    await panel(laptop).waitFor();
    await once(laptop, ['Copy invite', 'Private room', 'Lobby', 'Watch', 'Liked · 1', 'Remix', 'Info & share', 'Feedback', 'Chat', 'Buy LONGCOIN', 'Full screen', 'More']);
    assert.equal(await laptop.getByRole('main').getByRole('link', { name: 'Edit' }).count(), 1, 'one Edit');
    assert.equal(await panel(laptop).getByRole('button', { name: 'Sign in' }).count() + await panel(laptop).getByRole('link', { name: 'Phone owner' }).count(), 0, 'the site menu has the account');
    assert.equal(await panel(laptop).getByRole('button', { name: 'Lobby', exact: true }).count(), width <= 1000 ? 1 : 0, `where Lobby is at ${width}`);
    await panel(laptop).getByText(/^You are Phone owner/).waitFor();
    await shot(laptop, `more-${width}`);
    await button(laptop, 'Close').click();
    await panel(laptop).waitFor({ state: 'detached' });
  }

  // A wide desktop has the whole toolbar and no More.
  for (const width of [1561, 1600]) {
    await laptop.setViewportSize({ width, height: 900 });
    await button(laptop, 'More').waitFor({ state: 'detached' });
    await inside(laptop);
    await once(laptop, ['Copy invite', 'Private room', 'Lobby', 'Watch', 'Liked · 1', 'Remix', 'Info & share', 'Feedback', 'Chat', 'Buy LONGCOIN', 'Full screen']);
    await laptop.waitForFunction(() => document.querySelector('.play-welcome')?.textContent === ''); // the announcement has passed
    assert.equal(await bar(laptop).getByText('You are Phone owner', { exact: true }).count(), 1);
    await shot(laptop, `full-${width}`);
  }
  await laptop.context().close();

  // A guest is told the name the others see, and changing the layout never restarts the game.
  // A game of its own: the players above are still holding their seats in the first one.
  const fresh = await createGame({ ownerId: owner.user.id, title: 'A quiet world', template: 'blank' });
  await publish(fresh.id, await saveVersion(fresh.id, code, 'fixture'));
  await setHosting(fresh.id, { maxPlayers: 4, access: 'open' });
  welcomes = 0;
  const desk = await open({ width: 1600, height: 900 }, false);
  await desk.goto(`${s.appOrigin}/p/${fresh.id}`);
  await desk.getByText('1 here', { exact: true }).waitFor();
  const greeting = desk.locator('.play-welcome');
  await desk.waitForFunction(() => document.querySelector('.play-welcome')?.textContent);
  const told = (await greeting.textContent())!;
  assert.match(told, /^You are \S/);
  assert.equal(await greeting.evaluate((e) => getComputedStyle(e).pointerEvents), 'none');
  assert.equal(await greeting.getAttribute('role'), 'status');
  assert.equal(await greeting.getAttribute('title'), told);
  assert.equal(await bar(desk).locator('.play-you.is-new').textContent(), told, 'the full toolbar picks out the name it already shows');
  assert.ok((await box(greeting)).width <= 1, 'and does not say it a second time');
  await shot(desk, 'welcome');
  const sent = await new Promise<string[]>((resolve, reject) => {
    const ws = new WebSocket(`${s.appOrigin.replace('http', 'ws')}/ws?g=${fresh.id}&v=live`);
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name: 'Second' })));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === 'welcome') { resolve(m.players.map((p: { name: string }) => p.name)); ws.close(); }
    });
    ws.on('error', reject);
  });
  assert.deepEqual(sent.map((name) => `You are ${name}`), [told]);
  await desk.waitForFunction(() => document.querySelector('.play-welcome')?.textContent === '', undefined, { timeout: 8000 });

  const kept = await desk.locator('iframe[title="Game"]').elementHandle();
  assert.ok(kept);
  const unchanged = async () => {
    assert.ok(await kept.evaluate((e) => e.isConnected && e === document.querySelector('iframe[title="Game"]')), 'same game frame');
    assert.equal(welcomes, 1, 'same room, joined once');
    assert.equal(await greeting.textContent(), '', 'the name is said once');
  };
  const resize = async (width: number) => {
    await desk.setViewportSize({ width, height: width < 700 ? 844 : 800 });
    await desk.waitForFunction((width) => {
      const c = document.querySelector('.play-toolbar')!.className;
      return width <= 700 ? c.includes('--compact') : width <= 1560 ? c.includes('--medium') : !c.includes('--');
    }, width);
    await unchanged();
  };
  await resize(1366);
  // More stays across the two layouts that have it, and goes where there is none.
  await button(desk, 'More').click();
  await resize(390);
  await panel(desk).getByText(told).waitFor();
  await resize(1366);
  await panel(desk).waitFor();
  await resize(1600);
  await panel(desk).waitFor({ state: 'detached' });
  assert.equal(await button(desk, 'More').count(), 0);
  // The lobby stays open across all of them.
  await button(desk, 'Lobby').click();
  const lobby = desk.getByRole('complementary', { name: 'Multiplayer lobby' });
  await lobby.getByRole('heading', { name: '1 playing now' }).waitFor();
  const words = (await lobby.textContent())!;
  assert.ok(words.includes('Pick a room below, or press Quick join.'), words);
  assert.doesNotMatch(words, /published-version|Current-release|Last checked|private rooms\./);
  for (const width of [1366, 800, 390, 1366]) await resize(width);
  await lobby.getByRole('button', { name: 'Close' }).click();
  await panel(desk).waitFor({ state: 'detached' });
  assert.ok(await focused(button(desk, 'Lobby')) || await focused(button(desk, 'More')), 'closing leaves focus in the toolbar');
  await desk.route(`**/api/games/${fresh.id}/multiplayer`, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ manifest: { maxPlayers: 4 }, rooms: [], online: 2, owner: null }) }));
  await button(desk, 'Lobby').click();
  await lobby.getByText('Some are in private rooms.').waitFor();
  await desk.unroute(`**/api/games/${fresh.id}/multiplayer`);
  await desk.route(`**/api/games/${fresh.id}/multiplayer`, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Broken for this test"}' }));
  await lobby.getByText(/Could not refresh\. Showing who was here a moment ago\./).waitFor();
  await lobby.getByRole('heading', { name: '2 playing now' }).waitFor();

  await desk.context().close();

  // The greeting never covers the game, and nothing moves when it comes and goes.
  // The room's messages are held back until the page has been measured without it.
  const quiet = async (title: string) => {
    const made = await createGame({ ownerId: owner.user.id, title, template: 'blank' });
    await publish(made.id, await saveVersion(made.id, code, 'fixture'));
    await setHosting(made.id, { maxPlayers: 4, access: 'open' });
    return made;
  };
  const held = async (p: Page) => {
    let letThrough = () => {};
    let drop = () => {};
    const gate = new Promise<void>((resolve) => { letThrough = resolve; });
    await p.routeWebSocket(/\/ws\?/, (ws) => {
      const upstream = ws.connectToServer();
      let turn = gate;
      upstream.onMessage((m) => { turn = turn.then(() => ws.send(m)); });
      drop = () => { void ws.close({ code: 4000, reason: 'Room is full' }); };
    });
    return { letThrough, drop: () => drop() };
  };
  const apart = async (a: Locator, b: Locator, what: string) => {
    const x = await box(a), y = await box(b);
    assert.ok(x.x + x.width <= y.x || y.x + y.width <= x.x || x.y + x.height <= y.y || y.y + y.height <= x.y, `${what}: ${JSON.stringify([x, y])}`);
  };
  const uncut = (l: Locator) => l.evaluate((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1);
  const long = 'The Lighthouse Keepers of Saltmarsh II';
  assert.equal(long.length, 38);
  for (const [width, height, touch] of [[390, 844, true], [844, 390, true], [320, 640, true], [1024, 768, false], [1366, 768, false], [1600, 900, false]] as const) {
    const at = `at ${width}x${height}`;
    const p = await open({ width, height }, touch);
    const gate = await held(p);
    await p.goto(`${s.appOrigin}/p/${(await quiet(long)).id}`);
    const stage = p.locator('.play-stage'), game = p.locator('iframe[title="Game"]'), hello = p.locator('.play-welcome'), name = bar(p).locator('h1');
    await game.waitFor();
    assert.equal(await hello.textContent(), '');
    const before = [await box(stage), await box(bar(p))];
    const frame = await game.elementHandle();
    gate.letThrough();
    await p.waitForFunction(() => document.querySelector('.play-welcome')?.textContent);
    await shot(p, `greeting-${width}`);
    assert.equal(await hello.getAttribute('title'), await hello.textContent(), at);
    assert.equal(await name.textContent(), long, `the name of the game is still there to be read ${at}`);
    await apart(hello, game, `the greeting is off the game ${at}`);
    assert.deepEqual([await box(stage), await box(bar(p))], before, `nothing moved for the greeting ${at}`);
    await p.waitForFunction(() => document.querySelector('.play-welcome')?.textContent === '', undefined, { timeout: 8000 });
    assert.deepEqual([await box(stage), await box(bar(p))], before, `nothing moved after it ${at}`);
    assert.ok(await frame!.evaluate((e) => e.isConnected), `same game frame ${at}`);
    assert.equal(await name.evaluate((e) => getComputedStyle(e).opacity), '1');
    assert.equal(await name.locator('strong').getAttribute('title'), long);
    if (width >= 1024) {
      if (width >= 1366) assert.ok(await uncut(name), `the whole name of the game ${at}`); // narrower, it does not fit beside the buttons
      assert.ok(await bar(p).evaluate((e) => [...e.querySelectorAll('button, a, select')].every((c) => c.getBoundingClientRect().right <= innerWidth)), at);
      assert.ok(await p.locator('.play-toolbar__controls').evaluate((e) => e.scrollWidth <= e.clientWidth), `the row does not scroll ${at}`);
    }
    await p.context().close();
  }

  // Someone watching an empty game is told so, outside the game, until somebody comes.
  const bare = await quiet('Nobody home');
  const sentence = 'Nobody is playing right now. Press Join in to be first.';
  const watcher = await open({ width: 1600, height: 900 }, false);
  const line = await held(watcher);
  await watcher.goto(`${s.appOrigin}/p/${bare.id}?watch=1`);
  const told2 = watcher.locator('.play-empty');
  await watcher.locator('iframe[title="Game"]').waitFor();
  assert.equal(await watcher.getByText(/Nobody is playing/).count(), 0, 'not before the room has answered');
  line.letThrough();
  await watcher.getByText(sentence, { exact: true }).waitFor();
  assert.equal(await told2.getAttribute('role'), 'status');
  assert.equal(await button(watcher, 'Join in').count(), 1, 'the button the sentence names');
  for (const [width, height] of [[1600, 900], [1440, 900], [1366, 768], [1280, 720], [1024, 768], [1001, 700], [800, 700], [844, 390], [390, 844], [320, 640]] as const) {
    await watcher.setViewportSize({ width, height });
    // Measure only once the page has taken up this width's layout.
    await watcher.waitForFunction(([compact, more, strip]) => !!document.querySelector('.play-toolbar--compact') === compact
      && !!document.querySelector('[data-play-more]') === more && !!document.querySelector('.play-empty-strip') === strip, [width <= 700, width <= 1560, width <= 1000] as const);
    await watcher.getByText(sentence, { exact: true }).waitFor();
    assert.equal(await told2.count(), 1, `said once at ${width}`);
    assert.ok(await uncut(told2), `the whole sentence at ${width}`);
    await apart(told2, watcher.locator('iframe[title="Game"]'), `off the game at ${width}`);
    assert.ok(await bar(watcher).evaluate((e) => [...e.querySelectorAll('button, a, select')].every((c) => c.getBoundingClientRect().right <= innerWidth)), `buttons at ${width}`);
    await shot(watcher, `empty-${width}`);
  }
  await watcher.setViewportSize({ width: 1366, height: 768 });
  const comer = new WebSocket(`${s.appOrigin.replace('http', 'ws')}/ws?g=${bare.id}&v=live`);
  comer.on('open', () => comer.send(JSON.stringify({ t: 'hello', name: 'Comer' })));
  await watcher.getByText('1 here', { exact: true }).waitFor();
  assert.equal(await watcher.getByText(/Nobody is playing/).count(), 0, 'gone when somebody joins');
  comer.close();
  await watcher.getByText(sentence, { exact: true }).waitFor();
  assert.equal(await watcher.locator('.play-welcome').textContent(), '', 'a watcher is not told a name');
  line.drop();
  await watcher.getByText(/This room is full/).waitFor();
  assert.equal(await watcher.getByText(/Nobody is playing/).isVisible(), false, 'a lost room is not called empty');
  await watcher.context().close();

  // A browser with no full screen keeps everything else.
  const plain = await open({ width: 1024, height: 768 }, false);
  await plain.context().addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { get: () => false }));
  await plain.goto(`${s.appOrigin}/p/${fresh.id}`);
  await button(plain, 'More').click();
  await panel(plain).waitFor();
  assert.equal(await button(plain, 'Full screen').count(), 0);
  assert.deepEqual(errors, []);
});
