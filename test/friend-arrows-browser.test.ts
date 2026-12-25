// The arrows to friends who are out of view, on a phone in the site's frame: they move off the controls
// without breaking the game, point the right way, and carry the whole name where there is room.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { Frame, Page } from 'playwright-core';
import { APP, GAME, serve, launch } from '../genie/test-game.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const GAME_CODE = `export default { title: 'arrows', setup(w) {
  w.kit.sky(); w.kit.terrain({ hills: 0 });
  w.controller.mode = 'first';
}, update() {} };`;

// The site's frame, with a second player it can answer the game's hello with.
const PARENT = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe style="border:0;width:100vw;height:100vh;display:block"></iframe><script>
  const frame = document.querySelector('iframe');
  const send = (msg) => frame.contentWindow.postMessage({ genie: 1, ...msg }, '*');
  window.send = send;
  window.got = [];
  addEventListener('message', (e) => {
    const m = e.data;
    got.push(m);
    if (m.type === 'ready') send({ type: 'init', player: { id: 'me', name: 'Tester' } });
    if (m.type === 'net' && m.msg.t === 'hello' && !location.hash) send({ type: 'net', msg: { t: 'welcome', id: 'me', hostId: 'me', players: [{ id: 'f', name: 'Saffron Gecko 41' }], shared: {} } });
  });
  frame.src = '${GAME}/frame?g=testgame00&v=draft';
</script>`;

type Box = { name: string; l: number; t: number; r: number; b: number };
const meet = (a: Box, b: Box) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;

async function open(t: any, hash = '') {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; t.skip('Chrome-compatible browser not available'); return null; }
  t.after(() => browser.close());
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const errors: string[] = [], warnings: string[] = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(NO_POINTER_LOCK);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'warning' && m.text().startsWith('arrows')) warnings.push(m.text()); });
  // A framed game keeps its world to itself; hand it out here so that the test can place the friend.
  const client = await readFile(new URL('../engine/client.js', import.meta.url), 'utf8');
  const openClient = client.replace('if (test) status.world = world;', 'status.world = world;');
  assert.notEqual(openClient, client);
  await page.route('**/*', (r) => {
    const url = r.request().url();
    if (url.startsWith(APP + '/')) return r.fulfill({ body: PARENT, contentType: 'text/html' });
    if (url === GAME + '/engine/client.js') return r.fulfill({ body: openClient, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
    return serve(r, GAME_CODE, html, (u) => errors.push(u));
  });
  await page.goto(APP + '/' + hash);
  const frame = await (await page.waitForSelector('iframe')).contentFrame() as Frame;
  await frame.waitForFunction(() => (window as any).__genie?.ready, undefined, { timeout: 60_000 });
  return { page, frame, errors, warnings };
}

const frames = (frame: Frame, n = 3) => frame.evaluate((n) => new Promise<void>((done) => {
  const from = (window as any).__genie.frames;
  const check = () => ((window as any).__genie.frames >= from + n ? done() : requestAnimationFrame(check));
  check();
}), n);

/** No error box, nothing told to the page, and every arrow and name on screen and off the controls and texts. */
async function sound({ page, frame, errors }: { page: Page; frame: Frame; errors: string[] }, at: string) {
  const seen = await frame.evaluate(() => {
    const boxes = (selector: string) => [...document.querySelectorAll(selector)]
      .filter((n) => getComputedStyle(n).visibility !== 'hidden' && n.getBoundingClientRect().height)
      .map((n) => {
        const r = n.getBoundingClientRect();
        return { name: n.id || n.getAttribute('class') || n.tagName + ' ' + n.textContent, l: r.left, t: r.top, r: r.right, b: r.bottom };
      });
    return {
      marks: boxes('#markers i, #markers span'), controls: boxes('#hud [data-pos] > *, #stick, #buttons .btn, #prompt'),
      broken: !document.getElementById('errors')!.hidden ? document.getElementById('errors')!.textContent : '',
      names: [...document.querySelectorAll<HTMLElement>('#markers span')].filter((n) => !n.hidden).map((n) => n.textContent),
      width: innerWidth, height: innerHeight,
    };
  });
  assert.equal(seen.broken, '', at);
  assert.deepEqual(await page.evaluate(() => (window as any).got.filter((m: any) => m.type === 'error').map((m: any) => m.message)), [], at);
  assert.deepEqual(errors, [], at);
  for (const mark of seen.marks) {
    assert.ok(mark.l >= -0.5 && mark.t >= 0 && mark.r <= seen.width + 0.5 && mark.b <= seen.height, `${at}: on screen ${JSON.stringify(mark)}`);
    for (const control of seen.controls) assert.ok(!meet(mark, control), `${at}: ${JSON.stringify([mark, control])}`);
  }
  return seen;
}

/** Puts the friend at x, y, z from the player, who looks north and level unless turned. */
async function friend(frame: Frame, x: number, y: number, z: number, yaw = 0) {
  await frame.evaluate(([x, y, z, yaw]) => {
    const w = (window as any).__genie.world, f = w.players.get('f');
    w.me.yaw = yaw; w.me.pitch = 0;
    f.seen = true;
    f.pos.set(w.me.pos.x + x, w.me.pos.y + y, w.me.pos.z + z);
  }, [x, y, z, yaw] as const);
  await frame.waitForTimeout(300); // the controls are measured a few times a second
  await frames(frame);
}

test('friend arrows on a phone: off the controls without an error, pointing right, with the whole name', { timeout: 180_000 }, async (t) => {
  const game = await open(t);
  if (!game) return;
  const { frame, warnings } = game;

  // directly behind: the arrow at the bottom has to move off JUMP and the bottom text
  await frame.evaluate(() => {
    const w = (window as any).__genie.world;
    w.hud.text('b', 'Find the three lost keys before sunset', 'bottom');
  });
  await friend(frame, 0, 0, 30);
  for (const [width, height] of [[390, 844], [320, 568], [844, 390]] as const) {
    await game.page.setViewportSize({ width, height });
    await frame.waitForFunction((width) => innerWidth === width, width);
    // a text right under the arrow, wherever it starts
    await frame.evaluate(() => (window as any).__genie.world.hud.text('mid', 'Gate', 'bottom-right'));
    await friend(frame, 0.2, 0, 30);
    const seen = await sound(game, `behind ${width}x${height}`);
    assert.equal(seen.marks.length >= 1, true);
    if (width === 390) assert.deepEqual(seen.names, ['Saffron Gecko 41']);
  }
  await game.page.setViewportSize({ width: 390, height: 844 });

  await frame.waitForFunction(() => innerWidth === 390);
  await friend(frame, 0.2, 0, 30);
  // a wide button row right across the bottom arrow's own line, so that it cannot stay where it wants
  const moved = await frame.evaluate(async () => {
    const span = document.querySelector<HTMLElement>('#markers div')!;
    const block = document.createElement('div');
    block.className = 'text';
    block.textContent = 'x';
    block.style.cssText = `position:fixed;left:${parseFloat(span.style.left) - 30}px;top:${parseFloat(span.style.top) - 10}px;width:60px;height:20px`;
    document.querySelector('#hud [data-pos=top-left]')!.append(block); // a corner with no transform, so fixed means the screen
    const before = span.style.left;
    await new Promise((done) => setTimeout(done, 600));
    const after = span.style.left;
    block.remove();
    return { before, after };
  });
  assert.notEqual(moved.after, moved.before, 'the arrow moved along its edge');
  await frames(frame);
  await sound(game, 'after moving');

  // in front and above the view, under a top bar and a top text
  await frame.evaluate(() => {
    const w = (window as any).__genie.world;
    w.hud.bar('boss', 0.7, 'The Stone Giant', 'top');
    w.hud.text('t', 'Round 2 of the tournament', 'top');
  });
  await friend(frame, 0, 60, -20);
  let seen = await sound(game, 'above');
  assert.deepEqual(seen.names, ['Saffron Gecko 41']);

  // turning right round: never an error, and the arrow points where the friend is
  for (let i = 0; i <= 16; i++) {
    await friend(frame, 0, 0, -30, (i / 16) * Math.PI * 2);
    seen = await sound(game, `turned ${i}/16`);
    if (seen.marks.length) assert.deepEqual(seen.names, ['Saffron Gecko 41'], `turned ${i}/16`);
  }

  // longer than wide, notched, and turned to the friend
  await friend(frame, 30, 0, 0);
  const shape = await frame.evaluate(() => {
    const i = document.querySelector<HTMLElement>('#markers i')!;
    return { w: i.offsetWidth, h: i.offsetHeight, clip: getComputedStyle(i, '::before').clipPath };
  });
  assert.deepEqual([shape.w, shape.h], [20, 14]);
  assert.match(shape.clip, /polygon\(.*28% 50%\)/);
  for (const degrees of [0, 45, 90, 135, 180]) {
    const turned = await frame.evaluate((degrees) => {
      const w = (window as any).__genie.world;
      const a = (degrees * Math.PI) / 180;
      w.__marks ??= Object.getOwnPropertyDescriptor(w, 'markers');
      Object.defineProperty(w, 'markers', { configurable: true, set() {}, get: () => [{ id: 'f', kind: 'friend', label: 'Saffron Gecko 41', x: Math.cos(a), y: Math.sin(a) }] }); // a new list each time: the runtime adds its own to it
      return new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
        const m = new DOMMatrix(getComputedStyle(document.querySelector('#markers i')!).transform);
        done(Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI));
      })));
    }, degrees);
    assert.equal(Math.abs(turned), degrees); // up the screen is a turn the other way
    await frames(frame);
    await sound(game, `pointing ${degrees}`);
  }

  // two the same way, an empty name, another alphabet and emoji: all drawn, none through a character
  const marks = (list: unknown) => frame.evaluate((list) => {
    const w = (window as any).__genie.world;
    Object.defineProperty(w, 'markers', { configurable: true, set() {}, get: () => [...list as []] });
  }, list);
  const long = 'Жёлтый Крокодил из далёкой реки';
  for (const [width, height] of [[390, 844], [320, 568]] as const) {
    await game.page.setViewportSize({ width, height });
    await frame.waitForFunction((width) => innerWidth === width, width);
    for (const y of [0, 1, -1]) {
      await marks([
        { id: 'a', kind: 'friend', label: 'Saffron Gecko 41', x: y ? 0.1 : 1, y },
        { id: 'b', kind: 'friend', label: 'Saffron Gecko 42', x: y ? 0.1 : 1, y },
      ]);
      await frames(frame, 20);
      const two = await sound(game, `two ${width} ${y}`);
      for (const [i, a] of two.marks.entries()) for (const b of two.marks.slice(i + 1)) {
        if (a.name !== b.name && !a.name.startsWith('I ') && !b.name.startsWith('I ')) assert.ok(!meet(a, b), `${width} ${y}: ${JSON.stringify([a, b])}`);
      }
      for (const name of two.names) assert.match(name!, /^Saffron (Gecko )?4[12]$/);
    }
    await marks([
      { id: 'c', kind: 'friend', label: '', x: -1, y: 0.4 },
      { id: 'd', kind: 'friend', label: long, x: 1, y: 0 },
      { id: 'e', kind: 'friend', label: '🦎'.repeat(30), x: -1, y: -0.2 },
    ]);
    await frames(frame, 20);
    const odd = await sound(game, `odd ${width}`);
    assert.equal(odd.marks.filter((m) => m.name.startsWith('I ')).length, 3);
    assert.equal(odd.names.length, 2, 'no name, no label');
    for (const name of odd.names) assert.ok(name!.isWellFormed(), name!);
  }

  // little room: a row with a gap narrower than the whole name, where the number stays
  await marks([{ id: 'f', kind: 'friend', label: 'Saffron Gecko 41', x: 0, y: -1 }]);
  await frames(frame, 5);
  assert.deepEqual((await sound(game, 'room again')).names, ['Saffron Gecko 41']);
  await frame.evaluate(() => {
    const pin = document.querySelector<HTMLElement>('#markers div')!;
    const gap = pin.querySelector('span')!.offsetWidth - 6, mid = parseFloat(pin.style.left);
    for (const [left, width] of [[0, mid - gap / 2], [mid + gap / 2, innerWidth - mid - gap / 2]]) {
      const block = document.createElement('div');
      block.className = 'text';
      block.textContent = 'x';
      block.style.cssText = `position:fixed;left:${left}px;top:${parseFloat(pin.style.top) - 8}px;width:${width}px;height:24px;overflow:hidden`;
      document.querySelector('#hud [data-pos=top-left]')!.append(block);
    }
  });
  await frames(frame, 30);
  await frame.waitForTimeout(400);
  await frames(frame);
  const tight = await sound(game, 'little room');
  assert.deepEqual(tight.names, ['Saffron 41']);

  // a fault in the arrows is warned about once, and is not the game's
  await marks([{ id: 'x', kind: 'friend', label: null, x: 1, y: 0 }]);
  await frames(frame, 10);
  assert.equal(await frame.locator('#errors').isHidden(), true);
  assert.deepEqual(await game.page.evaluate(() => (window as any).got.filter((m: any) => m.type === 'error')), []);
  assert.equal(warnings.length, 1);
});

test('with no room server in the frame the game runs alone and says nothing of its own, and a late welcome counts', { timeout: 120_000 }, async (t) => {
  const game = await open(t, '#silent');
  if (!game) return;
  const { frame, page } = game;
  await frame.waitForFunction(() => (window as any).__genie.world.hostId === 'me', undefined, { timeout: 30_000 });
  assert.equal(await frame.evaluate(() => (window as any).__genie.world.isHost), true);
  assert.equal(await frame.locator('#toasts').textContent(), '');
  await page.evaluate(() => (window as any).send({ type: 'net', msg: { t: 'welcome', id: 'me', hostId: 'other', players: [{ id: 'other', name: 'Ada' }], shared: {} } }));
  await frame.waitForFunction(() => (window as any).__genie.world.hostId === 'other');
  assert.equal(await frame.evaluate(() => (window as any).__genie.world.isHost), false);
  assert.deepEqual(game.errors, []);
});
