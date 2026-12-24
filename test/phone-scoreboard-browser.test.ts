import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const read = (file: string) => readFile(new URL(file, import.meta.url), 'utf8');
const FRIENDS = ['Ember Lynx 83', 'Ember Moth 83', 'Bartholomewington-Smythe', 'Fluffyta🦊🦊Nine', 'Amber Fox 12'];
const LONG = 'Coins collected by the whole team so far: 18';
const standIn = (all: boolean) => `export default { title: 'stand-in', setup(w) {
  w.kit.sky(); w.kit.terrain({ hills: 0 }); w.controller.action = false;
  w.hud.text('tl', '${LONG}', 'top-left');
  ${all ? `w.hud.text('t', 'Round 2', 'top'); w.hud.text('tr', '${LONG}', 'top-right');` : ''}
} };`;

type Box = { name: string; l: number; t: number; r: number; b: number; lines: number; text: string };

test('phone scoreboards keep each player on one line, and the columns never meet', { timeout: 180_000 }, async (t) => {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const html = await read('../engine/frame.html');
  const errors: string[] = [];

  const open = async (code: string, width: number, height: number, touch = true) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    await context.addInitScript(NO_POINTER_LOCK);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => serve(r, code, html, (u) => errors.push(u)));
    await page.goto(GAME + '/frame?g=testgame00&v=draft&test=1');
    await page.waitForFunction(() => (window as any).__genie?.ready, undefined, { timeout: 60_000 });
    return page;
  };
  type Page = Awaited<ReturnType<typeof open>>;
  const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => {
    const from = (window as any).__genie.frames;
    const check = () => ((window as any).__genie.frames >= from + 3 ? done() : requestAnimationFrame(check));
    check();
  }));
  const join = async (page: Page) => {
    await page.evaluate((names) => (window as any).__genie.world.receive({ t: 'welcome', id: 'me', hostId: 'me', players: names.map((name, i) => ({ id: 'p' + i, name })) }), FRIENDS);
    await settle(page);
  };
  // the three top columns and the middle one, with the drawn lines of the text in each
  const columns = (page: Page) => page.evaluate(() => Object.fromEntries(['top-left', 'top', 'top-right', 'center', 'bottom'].map((name) => {
    const node = document.querySelector(`#hud [data-pos="${name}"]`)!;
    const r = node.getBoundingClientRect(), tops = new Set<number>(), range = document.createRange();
    for (const text of node.querySelectorAll('.text')) {
      range.selectNodeContents(text);
      for (const line of range.getClientRects()) tops.add(Math.round(line.top / 6));
    }
    return [name, { name, l: r.left, t: r.top, r: r.right, b: r.bottom, lines: tops.size, text: node.textContent! }];
  }))) as Promise<Record<string, Box>>;
  const apart = (all: Record<string, Box>, at: string) => {
    const boxes = Object.values(all).filter((b) => b.b > b.t);
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
      assert.ok(!(a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5), `${at}: ${JSON.stringify([a, b])}`);
    }
  };
  const SIZES = [[390, 844], [360, 640], [320, 568]] as const;

  for (const starter of ['blank', 'colossus']) {
    const code = await read(`../games-templates/${starter}/game.js`);
    for (const [width, height] of SIZES) {
      const at = `${starter} ${width}x${height}`;
      const page = await open(code, width, height);
      await join(page);
      // well into a fight: four-figure scores
      if (starter === 'colossus') {
        await page.evaluate(() => { const w = (window as any).__genie.world; for (const id of [w.me.id, ...w.players.keys()]) w.shared.score[id] = 1240; });
        await settle(page);
      }
      const all = await columns(page), board = all['top-left']!;
      assert.equal(board.lines, 6, `${at}: one line a player ${JSON.stringify(board)}`);
      // two who would read the same keep their whole names; the others are short
      for (const name of ['Ember Lynx 83', 'Ember Moth 83', 'Amber 12', 'Bartholom…', 'Fluffyta🦊…', 'You']) assert.ok(board.text.includes(name), `${at}: ${name} in ${board.text}`);
      apart(all, at);
      if (starter === 'colossus') {
        // a message in the middle of a short screen takes the room back
        await page.evaluate(() => { Object.assign((window as any).__genie.world.shared, { phase: 'win', wait: 60 }); });
        await settle(page);
        const down = await columns(page);
        assert.ok(down.center!.b > down.center!.t, `${at}: the message shows`);
        apart(down, `${at} won`);
      }
      await page.context().close();
    }
    const desk = await open(code, 1280, 720, false);
    await join(desk);
    const board = (await columns(desk))['top-left']!;
    for (const name of [...FRIENDS, 'You']) assert.ok(board.text.includes(name), `${starter} desktop: ${name} whole`);
    assert.equal((await columns(desk)).bottom!.lines, 0, `${starter} desktop: the hint stays at the top`);
    await desk.context().close();
  }

  for (const [width, height] of SIZES) {
    const lone = await open(standIn(false), width, height);
    let all = await columns(lone);
    assert.ok(all['top-left']!.r - all['top-left']!.l > width / 2, `${width}: a lone list is wide ${JSON.stringify(all['top-left'])}`);
    await lone.context().close();
    const full = await open(standIn(true), width, height);
    all = await columns(full);
    for (const pos of ['top-left', 'top-right']) assert.ok(all[pos]!.r - all[pos]!.l <= width * 0.3 - 7.5, `${width}: ${pos} keeps its limit`);
    apart(all, `stand-in ${width}`);
    await full.context().close();
  }
  assert.deepEqual(errors, []);
});
