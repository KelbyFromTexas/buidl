// A published game that breaks tells its players one friendly thing, in the page, and no red code over their
// buttons. Whoever is making it still reads the error: in the draft, in a test page and in the problem list.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { BrowserContext, Frame, Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
// @ts-ignore engine is browser-first JavaScript, but this rule needs no browser.
import { showsRawErrors } from '../engine/client.js';
import { startServers } from '../server/app.ts';
import { closeGameData } from '../server/game-data.ts';
import { createGame, publish, saveVersion } from '../server/store.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const root = path.resolve(import.meta.dirname, '..');
const webDir = process.env.BUIDL_PLAY_BROWSER_DIST ?? path.join(root, 'web', 'dist');
const BOOM = /Cannot read properties of undefined/;
const BANNER = 'Something in this game broke. Its owner can ask the genie to fix it.';
// breaks once, a second after it starts, and then goes on; says when JUMP and ACT reach it
const code = `let time = 0, broke = false;
export default { title: 'Breaks', setup(w) { w.ground(() => 0); w.controller.mode = 'third'; }, update(w, dt) {
  if (w.me.vel.y > 1) w.hud.text('jumped', 'Jumped', 'top');
  if (w.input.mouse.down) w.hud.text('acted', 'Acted', 'top');
  time += dt;
  if (time > 1 && !broke) { broke = true; let chest; chest.open(); }
} };`;
const early = `export default { title: 'Never starts', setup(w) { let chest; chest.open(); }, update() {} };`;

test('who sees the raw error text', () => {
  assert.equal(showsRawErrors({ framed: false }), true, 'opened on its own, or ?test=1');
  assert.equal(showsRawErrors({ framed: false, quiet: true, initialised: true }), true);
  assert.equal(showsRawErrors({ framed: true }), null, 'not told yet');
  assert.equal(showsRawErrors({ framed: true, overdue: true }), true);
  assert.equal(showsRawErrors({ framed: true, initialised: true }), true, 'a draft, or an older page');
  assert.equal(showsRawErrors({ framed: true, initialised: true, quiet: true }), false);
  assert.equal(showsRawErrors({ framed: true, initialised: true, quiet: true, overdue: true }), false);
  assert.equal(showsRawErrors({ framed: true, initialised: true, editorOnly: true }), false);
});

test('a broken game on a phone: a friendly banner for players, the raw error for its maker', { timeout: 240_000 }, async (t) => {
  if (!existsSync(path.join(webDir, 'index.html'))) return t.skip('web app not built');
  let browser: Awaited<ReturnType<typeof launchChrome>>;
  // the last flag: a page the test hands over itself may still load from this computer
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio', '--disable-features=LocalNetworkAccessChecks'] }); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-error-box-'));
  process.env.DATA_DIR = dir;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  t.after(async () => {
    await browser.close(); await server?.close(); closeGameData(dir);
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', webDir, loadGenie: async () => null, privyAppId: '', privyKey: '' });
  const api = async (route: string, body?: unknown, token?: string) => {
    const headers = { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}) };
    const res = await fetch(`${s.appOrigin}/api/${route}`, { headers, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
    assert.ok(res.ok, `${route}: ${res.status}`);
    return await res.json() as any;
  };
  const owner = await api('guest', { name: 'Maker' });
  const make = async (source: string) => {
    const game = await createGame({ ownerId: owner.user.id, title: 'Breaks', template: 'blank' });
    await publish(game.id, await saveVersion(game.id, source, 'fixture'));
    return game.id;
  };
  const id = await make(code);

  const phone = async (saved?: object, prepare?: (context: BrowserContext) => Promise<void>) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await context.addInitScript(NO_POINTER_LOCK);
    // the game's frame has no storage of its own to write to
    if (saved) await context.addInitScript((value) => { try { localStorage.setItem('genie.session', value); } catch { /* sandboxed */ } }, JSON.stringify(saved));
    await context.route('**/*', (r) => ['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort());
    await prepare?.(context);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    return page;
  };
  const gameFrame = async (page: Page) => await (await page.waitForSelector('iframe[title="Game"]')).contentFrame() as Frame;
  const reported = (frame: Frame) => frame.waitForFunction(() => document.getElementById('errors')!.childElementCount > 0);
  const hidden = (frame: Frame) => frame.evaluate(() => document.getElementById('errors')!.hidden);

  // the published game, as a player
  const player = await phone();
  await player.goto(`${s.appOrigin}/p/${id}`);
  await player.getByText('1 here', { exact: true }).waitFor(); // the page has its game frame for good
  const live = await gameFrame(player);
  await reported(live);
  await player.getByText(BANNER).waitFor();
  assert.equal(await hidden(live), true, 'no raw text for a player');
  for (const [name, said] of [['JUMP', 'Jumped'], ['ACT', 'Acted']] as const) {
    const button = live.getByRole('button', { name, exact: true });
    assert.ok(await button.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === e;
    }), `${name} is uncovered`);
    const box = (await button.boundingBox())!;
    const cdp = await player.context().newCDPSession(player);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    await live.getByText(said, { exact: true }).waitFor();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  }
  for (let i = 0; ; i++) {
    const { problems } = await api(`games/${id}/problems`, undefined, owner.token);
    if (problems.some((p: any) => BOOM.test(p.message))) break;
    assert.ok(i < 100, `the maker was not told: ${JSON.stringify(problems)}`);
    await new Promise((done) => setTimeout(done, 100));
  }

  // one that breaks before its first frame: the loading note goes, the banner comes
  const stopped = await phone();
  await stopped.goto(`${s.appOrigin}/p/${await make(early)}`);
  await stopped.getByText(BANNER).waitFor();
  await stopped.getByText('Summoning the world…').waitFor({ state: 'detached' });
  assert.equal(await hidden(await gameFrame(stopped)), true);

  // even an engine that breaks before it has asked for anything does not leave the loading note up
  const dead = await phone(undefined, (context) => context.route('**/engine/client.js', (r) => r.fulfill({
    contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' },
    body: `export async function boot() { parent.postMessage({ genie: 1, type: 'error', message: 'engine', stack: '' }, '*'); }`,
  })));
  await dead.goto(`${s.appOrigin}/p/${id}`);
  await dead.getByText(BANNER).waitFor();
  await dead.getByText('Summoning the world…').waitFor({ state: 'detached' });

  // the same code as a draft, in the studio
  const maker = await phone({ mode: 'guest', token: owner.token, user: owner.user });
  await maker.goto(`${s.appOrigin}/g/${id}`);
  const draft = await gameFrame(maker);
  await reported(draft);
  assert.equal(await hidden(draft), false, 'the maker reads it over the draft');
  assert.match(await draft.locator('#errors').innerText(), BOOM);

  // a test page opened on its own (the server serves a frame only to a frame, so ask as one)
  const alone = await phone(undefined, (context) => context.route(/[?&]test=1/, async (r) => r.fulfill({
    response: await r.fetch({ headers: { ...r.request().headers(), 'sec-fetch-dest': 'iframe' } }),
  })));
  await alone.goto(`${s.gameOrigin}/frame?g=${id}&v=live&test=1`);
  await alone.waitForFunction(() => (window as any).__genie?.errors.length > 0);
  assert.match(await alone.evaluate(() => (window as any).__genie.errors.join()), BOOM);
  assert.match(await alone.locator('#errors').innerText(), BOOM);

  // a frame that is never told what it is: the lines wait a few seconds, and the first answer counts
  const silent = await phone(undefined, (context) => context.route(`${s.appOrigin}/silent`, (r) => r.fulfill({
    contentType: 'text/html', body: `<!doctype html><iframe title="Game" src="${s.gameOrigin}/frame?g=${id}&v=live" sandbox="allow-scripts"></iframe>`,
  })));
  const waiting = async () => {
    await silent.goto(`${s.appOrigin}/silent`);
    const frame = await gameFrame(silent);
    await frame.waitForFunction(() => (window as any).__genie?.report);
    await frame.evaluate(() => (window as any).__genie.report(new Error('early trouble')));
    return frame;
  };
  const init = (quiet: boolean) => silent.evaluate((quiet) => document.querySelector('iframe')!.contentWindow!.postMessage(
    { genie: 1, type: 'init', player: { id: 'p', name: 'P' }, ...(quiet ? { quiet: true } : {}) }, '*'), quiet);
  let frame = await waiting();
  assert.equal(await hidden(frame), true, 'not before it knows');
  await frame.locator('#errors').waitFor(); // four seconds without an answer
  await init(true);
  await frame.locator('#errors').waitFor({ state: 'hidden' });
  await init(false); // a reconnect does not switch it back
  await frame.waitForTimeout(300);
  assert.equal(await hidden(frame), true);
  frame = await waiting();
  await init(false);
  await frame.locator('#errors').waitFor({ timeout: 3000 }); // a draft, or an older page: at once
});
