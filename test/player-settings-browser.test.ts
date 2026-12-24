// The player's sound and look speed, set once on the page and heard and felt inside real games.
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
import { createGame, publish, saveVersion } from '../server/store.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const root = path.resolve(import.meta.dirname, '..');
const webDir = process.env.BUIDL_PLAY_BROWSER_DIST ?? path.join(root, 'web', 'dist');
// The game asks for its tune every frame, and writes which way the player faces on the screen.
const code = `export default { title: 'Settings fixture', setup(w) { w.ground(() => 0); w.controller.mode = 'first'; },
  update(w) { w.audio.music('happy'); w.hud.text('yaw', 'yaw ' + w.me.yaw.toFixed(5), 'top-left'); } };`;

// In a game's frame: keep what the page tells it, the last node before the speakers, and every tune note.
const SPY = `if (window.top !== window) {
  window.__told = [];
  window.__notes = [];
  addEventListener('message', (e) => { if (e.data?.type === 'player-settings') window.__told.push(e.data); });
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination) window.__out = this;
    return connect.call(this, to, ...rest);
  };
}`;

test('player settings reach real games, stay, and change sound and looking only', { timeout: 300_000 }, async (t) => {
  if (!existsSync(path.join(webDir, 'index.html'))) return t.skip('web app not built');
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-settings-'));
  process.env.DATA_DIR = dir;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    await browser.close(); await server?.close(); closeGameData(dir);
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir, loadGenie: async () => null, privyAppId: '', privyKey: '' });
  const made = await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Settings owner' }) });
  const owner = await made.json() as any;
  const publishGame = async (title: string) => {
    const game = await createGame({ ownerId: owner.user.id, title, template: 'blank' });
    await publish(game.id, await saveVersion(game.id, code, 'fixture'));
    return game;
  };
  const first = await publishGame('First world'), second = await publishGame('Second world');

  const errors: string[] = [];
  const open = async (viewport: { width: number; height: number }, touch = false) => {
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.addInitScript(SPY);
    await context.route('**/*', (r) => ['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    page.on('pageerror', (e) => errors.push(e.message));
    return page;
  };
  const gameFrame = async (page: Page) => {
    await page.frameLocator('iframe[title="Game"]').getByText(/^yaw /).waitFor();
    const frame = await (await page.locator('iframe[title="Game"]').elementHandle())!.contentFrame();
    assert.ok(frame);
    return frame;
  };
  const toldLast = async (page: Page, sound: number, look: number) => {
    const frame = await gameFrame(page);
    await frame.waitForFunction(([sound, look]) => {
      const m = (window as any).__told.at(-1);
      return !!m && m.genie === 1 && m.sound === sound && m.look === look;
    }, [sound, look] as const);
  };
  const loudness = async (page: Page, level: number) => {
    const frame = await gameFrame(page);
    await frame.locator('canvas').first().click({ position: { x: 200, y: 200 } }); // starts the sound
    await frame.waitForFunction((level) => (window as any).__out && Math.abs((window as any).__out.gain.value - level) < 0.001, level);
  };
  const button = (page: Page) => page.getByRole('button', { name: 'Sound and controls', exact: true });
  const panel = (page: Page) => page.getByRole('dialog', { name: 'Sound and controls' });
  const inside = async (page: Page) => {
    await panel(page).waitFor();
    const size = page.viewportSize()!, b = (await panel(page).boundingBox())!;
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= size.width + 0.5 && b.y + b.height <= size.height + 0.5, `inside the window: ${JSON.stringify(b)}`);
    assert.ok(await panel(page).evaluate((e) => {
      const r = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }), 'on top of the page');
  };
  const focused = (page: Page) => button(page).evaluate((e) => e === document.activeElement);

  const page = await open({ width: 1600, height: 900 });
  await page.goto(`${s.appOrigin}/p/${first.id}`);
  await toldLast(page, 1, 1);
  await loudness(page, 1);

  // Only our own game frames are answered.
  const answered = await page.evaluate(() => [['Live connection', ''], ['', ''], ['Game', ''], ['x', 'candidate']].map(([title, slot]) => {
    const other = document.createElement('iframe');
    other.title = title!;
    if (slot) other.dataset.gameFrame = slot;
    document.body.append(other);
    const got: string[] = [];
    other.contentWindow!.postMessage = ((m: any) => got.push(m.type)) as any;
    window.dispatchEvent(new MessageEvent('message', { data: { genie: 1, type: 'ready' }, source: other.contentWindow }));
    other.remove();
    return got.join();
  }));
  assert.deepEqual(answered, ['', '', 'player-settings', 'player-settings']);

  await button(page).click();
  await inside(page);
  await page.getByRole('slider', { name: 'Sound', exact: true }).fill('40');
  await toldLast(page, 0.4, 1);
  await loudness(page, 0.4); // (the click in the game also closes the panel)
  await panel(page).waitFor({ state: 'hidden' });

  await button(page).click();
  await page.getByRole('switch', { name: 'Mute' }).check();
  await toldLast(page, 0, 1);
  const muted = await gameFrame(page);
  await muted.waitForFunction(() => (window as any).__out.gain.value === 0);
  assert.equal(await button(page).locator('path[data-muted]').count(), 1, 'the speaker shows that it is muted');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.ok(await focused(page), 'Escape returns to the button');
  await button(page).click();
  await panel(page).click({ position: { x: 5, y: 5 } }); // a blank part of it keeps the focus inside
  assert.ok(await panel(page).evaluate((e) => e.contains(document.activeElement)), 'so Escape closes the panel alone');
  await page.keyboard.press('Escape');
  await panel(page).waitFor({ state: 'hidden' });
  assert.ok(await focused(page), 'and returns to the button');
  await button(page).click();
  await page.mouse.click(5, 880);
  await panel(page).waitFor({ state: 'hidden' });

  // After a reload, and in another game.
  await page.reload();
  await toldLast(page, 0, 1);
  await loudness(page, 0);
  await page.goto(`${s.appOrigin}/p/${second.id}`);
  await toldLast(page, 0, 1);
  await loudness(page, 0);
  await button(page).click();
  assert.ok(await page.getByRole('switch', { name: 'Mute' }).isChecked());
  await page.getByRole('switch', { name: 'Mute' }).uncheck();
  await toldLast(page, 0.4, 1);

  // The same mouse movement turns twice as far at twice the look speed.
  const yaw = async () => Number((await (await gameFrame(page)).getByText(/^yaw /).textContent())!.slice(4));
  const turn = async (move: () => Promise<unknown>) => {
    const before = await yaw();
    await move();
    await page.waitForTimeout(600);
    const by = await yaw() - before;
    return Math.abs(Math.atan2(Math.sin(by), Math.cos(by)));
  };
  const mouse = () => gameFrame(page).then((f) => f.evaluate(() => { window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: 120 })); }));
  await page.keyboard.press('Escape');
  await (await gameFrame(page)).locator('canvas').first().click({ position: { x: 200, y: 200 } }); // takes the pointer
  const usual = await turn(mouse);
  assert.ok(usual > 0.05, `the mouse turns: ${usual}`);
  await button(page).click();
  await page.getByRole('slider', { name: 'Look speed' }).fill('2');
  await toldLast(page, 0.4, 2);
  assert.equal(await panel(page).getByText('2×', { exact: true }).count(), 1);
  const faster = await turn(mouse);
  assert.ok(Math.abs(faster / usual - 2) < 0.05, `twice as far: ${usual} then ${faster}`);
  await button(page).click(); // the button closes it too
  await panel(page).waitFor({ state: 'hidden' });
  await button(page).click();
  await page.getByRole('button', { name: 'Reset look speed' }).click();
  await toldLast(page, 0.4, 1);
  await page.keyboard.press('Escape');

  // In full screen, and in one row at the widths where the whole toolbar shows.
  await page.getByRole('button', { name: 'Full screen' }).click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await button(page).click();
  await inside(page);
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.evaluate((session) => localStorage.setItem('genie.session', JSON.stringify(session)), { mode: 'guest', token: owner.token, user: owner.user });
  await page.reload();
  await gameFrame(page);
  for (const width of [1561, 1600, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await button(page).waitFor();
    const row = await page.locator('.play-toolbar').evaluate((bar) => {
      const controls = bar.querySelector('.play-toolbar__controls')!;
      const middles = [...controls.querySelectorAll('.play-control-group button, .play-control-group .button, select')]
        .map((e) => e.getBoundingClientRect()).filter((r) => r.width).map((r) => r.y + r.height / 2);
      return { spread: Math.max(...middles) - Math.min(...middles), over: controls.scrollWidth - controls.clientWidth, bar: bar.scrollWidth - bar.clientWidth };
    });
    assert.ok(row.spread < 4 && row.over <= 0 && row.bar <= 0, `${width}: ${JSON.stringify(row)}`);
    await button(page).click();
    await inside(page);
    await page.keyboard.press('Escape');
    if (process.env.BUIDL_PLAY_ARTIFACT_DIR) {
      await mkdir(process.env.BUIDL_PLAY_ARTIFACT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.BUIDL_PLAY_ARTIFACT_DIR, `settings-${width}.png`) });
    }
  }
  await page.context().close();

  // A phone: the control is under More, and a finger's drag follows the look speed as the mouse does.
  const phone = await open({ width: 390, height: 844 }, true);
  await phone.goto(`${s.appOrigin}/p/${first.id}`);
  const game = await gameFrame(phone);
  const cdp = await phone.context().newCDPSession(phone);
  const drag = async () => {
    const at = (await phone.locator('iframe[title="Game"]').boundingBox())!;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ id: 1, x, y: at.y + 300 }] });
    await touch('touchStart', 250);
    await touch('touchMove', 280);
    await touch('touchMove', 340);
    await phone.waitForTimeout(200);
    await touch('touchEnd');
  };
  const facing = async () => Number((await game.getByText(/^yaw /).textContent())!.slice(4));
  const dragged = async () => {
    const before = await facing();
    await drag();
    await phone.waitForTimeout(600);
    return Math.abs(await facing() - before);
  };
  const slow = await dragged();
  assert.ok(slow > 0.05, `a drag turns: ${slow}`);
  await phone.getByRole('button', { name: 'More', exact: true }).tap();
  const b = (await button(phone).boundingBox())!;
  assert.ok(b.width >= 43.5 && b.height >= 43.5 && b.x >= 0 && b.x + b.width <= 390, `a touch target: ${JSON.stringify(b)}`);
  await button(phone).tap();
  await inside(phone);
  if (process.env.BUIDL_PLAY_ARTIFACT_DIR) await phone.screenshot({ path: path.join(process.env.BUIDL_PLAY_ARTIFACT_DIR, 'settings-phone.png') });
  await phone.getByRole('slider', { name: 'Look speed' }).fill('0.5');
  await toldLast(phone, 1, 0.5);
  await phone.keyboard.press('Escape');
  await panel(phone).waitFor({ state: 'hidden' });
  assert.equal(await phone.locator('#play-side-panel').count(), 1, 'Escape closed the settings alone');
  await phone.setViewportSize({ width: 360, height: 740 });
  await button(phone).tap();
  await inside(phone);
  await phone.keyboard.press('Escape'); // at once, as soon as it shows
  await panel(phone).waitFor({ state: 'hidden' });
  assert.equal(await phone.locator('#play-side-panel').count(), 1, 'still only the settings');
  await phone.getByRole('button', { name: 'Close', exact: true }).tap();
  const half = await dragged();
  assert.ok(Math.abs(half / slow - 0.5) < 0.1, `half as far: ${slow} then ${half}`);

  assert.deepEqual(errors, []);
});
