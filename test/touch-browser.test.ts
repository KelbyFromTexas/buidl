import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const GAME_CODE = `export default { title: 'touch', setup(w) {
  w.kit.sky(); w.kit.terrain({ hills: 0 });
  w.me.data.clicks = 0;
  w.controller.actionLabel = 'Swing';
  w.hud.text('tl', 'Score 12450\\nLives 3', 'top-left');
  w.hud.text('tr', 'Coins 18 of 40\\nTime left 1:25', 'top-right');
  w.hud.text('t', 'Round 2 of the tournament', 'top');
  w.hud.bar('boss', 0.7, 'The Stone Giant', 'top');
  w.hud.text('c', 'Get ready for the next wave!', 'center');
  w.hud.text('b', 'Find the three lost keys before sunset', 'bottom');
  w.hud.text('bl', 'Health', 'bottom-left');
  w.hud.bar('hp', 0.5, 'HP 50', 'bottom-left');
  w.hud.text('br', 'Arrows 12\\nBombs 2', 'bottom-right');
  w.interact(w.add(new w.THREE.Object3D()), { label: 'Open the old wooden chest', range: 99 });
}, update(w) { if (w.input.mouse.clicked) w.me.data.clicks++; } };`;

// Phones let sound start on finger lift only: say the context is paused, and note which events try to resume it.
const AUDIO_SPY = `{
  window.__resumes = [];
  Object.defineProperty(BaseAudioContext.prototype, 'state', { configurable: true, get: () => 'interrupted' });
  AudioContext.prototype.resume = function () { window.__resumes.push(window.event?.type); return Promise.resolve(); };
}`;

test('touch: taps click anywhere, the stick only moves, corners stay apart; the mouse still clicks', { timeout: 180_000 }, async (t) => {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const errors: string[] = [];
  const open = async (touch: boolean) => {
    const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: touch, isMobile: touch });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.addInitScript(AUDIO_SPY);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => serve(r, GAME_CODE, html, (u) => errors.push(u)));
    await page.goto(GAME + '/frame?g=testgame00&v=draft&test=1');
    await page.waitForFunction(() => (window as any).__genie?.ready, undefined, { timeout: 60_000 });
    return page;
  };
  type Page = Awaited<ReturnType<typeof open>>;
  const frames = (page: Page, n = 3) => page.evaluate((n) => new Promise<void>((done) => {
    const from = (window as any).__genie.frames;
    const check = () => ((window as any).__genie.frames >= from + n ? done() : requestAnimationFrame(check));
    check();
  }), n);
  const read = (page: Page) => page.evaluate(() => {
    const w = (window as any).__genie.world;
    return { clicks: w.me.data.clicks as number, x: w.me.pos.x as number, z: w.me.pos.z as number,
      down: w.input.mouse.down as boolean, stick: Math.hypot(w.input.stick.x, w.input.stick.z) };
  });

  const page = await open(true);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...points: [number, number, number][]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
  const x = 844 * 0.2, y = 200;

  let before = await read(page);
  await touch('touchStart', [1, x, y]);
  await touch('touchEnd');
  await frames(page, 8);
  let after = await read(page);
  assert.equal(after.clicks, before.clicks + 1, 'a tap on the left is one click');
  assert.equal(after.down, false);
  assert.ok(Math.hypot(after.x - before.x, after.z - before.z) < 0.01, 'and does not move');
  const resumes: string[] = await page.evaluate(() => (window as any).__resumes);
  assert.ok(resumes.some((type) => ['pointerup', 'touchend', 'click'].includes(type)), `sound resumed on lift: ${resumes}`);

  before = after;
  await touch('touchStart', [1, x, y]);
  await touch('touchMove', [1, x, y - 60]);
  await frames(page, 20);
  // a second finger taps while the first one keeps walking, on the same half of the screen
  await touch('touchStart', [2, 300, 100]);
  await touch('touchEnd', [2, 300, 100]); // Chrome lifts only the finger named
  await frames(page, 8);
  after = await read(page);
  assert.equal(after.clicks, before.clicks + 1, 'the second finger clicked once');
  assert.ok(after.stick > 0.9, 'and the stick is still held');
  assert.ok(Math.hypot(after.x - before.x, after.z - before.z) > 0.5, 'dragging moves');
  before = after;
  await touch('touchEnd');
  await frames(page, 4);
  after = await read(page);
  assert.equal(after.clicks, before.clicks, 'a drag is no click');
  assert.equal(after.stick, 0);

  await touch('touchStart', [1, x, y]);
  await touch('touchMove', [1, x + 60, y]);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  assert.equal((await read(page)).stick, 0, 'losing focus lets go');
  await touch('touchCancel');
  await frames(page);
  assert.equal((await read(page)).clicks, after.clicks);

  for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1024, 768]] as const) {
    for (const foot of [0, 60]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((foot) => document.documentElement.style.setProperty('--foot', foot + 'px'), foot);
      await frames(page);
      const boxes = await page.evaluate(() => [...document.querySelectorAll('#hud [data-pos]:not([data-pos=top]), #hud [data-pos=top] > *, #buttons .btn, #prompt, #stick')]
        .filter((n) => !(n as HTMLElement).hidden)
        .map((n) => {
          const r = n.getBoundingClientRect();
          return { name: n.getAttribute('data-pos') ?? (n.id || n.textContent!), l: r.left, t: r.top, r: r.right, b: r.bottom, w: n.scrollWidth - n.clientWidth };
        }));
      const at = `${width}x${height} foot ${foot}`;
      // the top corner is as wide as its bar, so what is in it is measured instead
      assert.equal(boxes.length, 13, `${at}: six corners, the two things at the top, three buttons, prompt and stick: ${boxes.map((b) => b.name)}`);
      for (const [i, a] of boxes.entries()) {
        assert.ok(a.l >= 0 && a.t >= 0 && a.r <= width + 0.5 && a.b <= height + 0.5, `${at}: ${a.name} is on screen`);
        for (const b of boxes.slice(i + 1)) {
          assert.ok(a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5,
            `${at}: ${a.name} covers ${b.name} ${JSON.stringify([a, b])}`);
        }
      }
    }
  }

  // someone who only watches: no buttons that reach nobody, and nothing stays held when they join in
  await page.evaluate(() => {
    const w = (window as any).__genie.world;
    w.hud.button('KeyF', 'Fire');
    document.documentElement.style.setProperty('--foot', '0px');
  });
  const shown = () => page.evaluate(() => ({
    buttons: [...document.querySelectorAll('#buttons .btn')].filter((n) => !(n as HTMLElement).hidden).map((n) => n.textContent),
    prompt: !(document.getElementById('prompt') as HTMLElement).hidden,
    line: (document.getElementById('watching') as HTMLElement).hidden ? null : document.getElementById('watching')!.textContent,
    space: (window as any).__genie.world.input.down('Space') as boolean,
    mode: (window as any).__genie.world.controller.mode as string,
  }));
  const welcome = (watching: boolean) => page.evaluate((watching) => (window as any).__genie.world.receive({ t: 'welcome', id: 'me', hostId: 'host', watching, players: [], shared: {} }), watching);
  await frames(page);
  const playing = await shown();
  assert.deepEqual(playing.buttons, ['Swing', 'JUMP', 'EMOTE', 'Fire']);
  await welcome(true);
  await frames(page);
  let now = await shown();
  assert.deepEqual([now.buttons, now.prompt], [['UP'], false]);
  assert.equal(now.line, 'You are watching. To play, press Join in. Drag on the right to look around.');
  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await frames(page);
    const boxes = await page.evaluate(() => [...document.querySelectorAll('#watching, #hud [data-pos], #buttons .btn, #stick')]
      .filter((n) => !(n as HTMLElement).hidden && n.getBoundingClientRect().height)
      .map((n) => {
        const r = n.getBoundingClientRect();
        return { name: n.getAttribute('data-pos') ?? (n.id || n.textContent!), l: r.left, t: r.top, r: r.right, b: r.bottom };
      }));
    const line = boxes.find((b) => b.name === 'watching')!;
    assert.ok(line.l >= 0 && line.r <= width && line.b <= height, `${width}x${height}: the line is on screen`);
    for (const b of boxes) {
      if (b !== line) assert.ok(line.r <= b.l + 0.5 || b.r <= line.l + 0.5 || line.b <= b.t + 0.5 || b.b <= line.t + 0.5, `${width}x${height}: the line covers ${b.name} ${JSON.stringify([line, b])}`);
    }
  }
  const up = (await page.locator('#buttons .btn.jump').boundingBox())!;
  await touch('touchStart', [1, up.x + up.width / 2, up.y + up.height / 2]);
  await frames(page);
  assert.equal((await shown()).space, true, 'UP is held');
  await welcome(false);
  await frames(page);
  now = await shown();
  assert.deepEqual(now, { ...playing, space: false }, 'everything is back, and no key is held');
  await touch('touchEnd');

  const desk = await open(false);
  // a watcher at a desk reads the line above the game's bottom texts, with nothing about dragging
  await desk.setViewportSize({ width: 1366, height: 680 });
  const seat = (watching: boolean) => desk.evaluate((watching) => (window as any).__genie.world.receive({ t: 'welcome', id: 'me', hostId: 'host', watching, players: [], shared: {} }), watching);
  await seat(true);
  await frames(desk);
  const line = desk.locator('#watching');
  assert.equal(await line.textContent(), 'You are watching. To play, press Join in.');
  const low = (await line.boundingBox())!;
  for (const pos of ['bottom', 'bottom-left', 'bottom-right']) {
    const b = (await desk.locator(`#hud [data-pos="${pos}"]`).boundingBox())!;
    assert.ok(low.y + low.height <= b.y || low.x + low.width <= b.x || b.x + b.width <= low.x, `the line is clear of ${pos}: ${JSON.stringify([low, b])}`);
  }
  await seat(false);
  await frames(desk);
  assert.equal(await line.isHidden(), true);
  await desk.setViewportSize({ width: 844, height: 390 });
  await frames(desk);
  before = await read(desk);
  await desk.mouse.click(170, 200);
  await frames(desk, 5);
  after = await read(desk);
  assert.equal(after.clicks, before.clicks + 1, 'a mouse click still works');
  assert.equal(after.down, false);
  assert.deepEqual(errors, []);
});

const STEADY_CODE = `export default { title: 'steady', setup(w) {
  w.kit.sky(); w.kit.terrain({ hills: 0 });
  w.me.data.clicks = 0;
  w.controller.action = false;
  w.hud.text('bl', 'Health', 'bottom-left');
  w.hud.bar('hp', 0.5, 'HP 50', 'bottom-left');
  w.thing('ball', { carry: { label: 'Pick up ball' }, make: (w) => {
    const ball = new w.THREE.Mesh(new w.THREE.SphereGeometry(0.4), new w.THREE.MeshStandardMaterial());
    ball.position.set(0, 0.4, -9);
    return ball;
  } });
}, update(w) { if (w.input.mouse.clicked) w.me.data.clicks++; } };`;

type Box = { name: string; l: number; t: number; r: number; b: number };
const meet = (a: Box, b: Box) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;

test('touch: buttons keep their places, arrows and room messages keep off the controls', { timeout: 180_000 }, async (t) => {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../web/src/room-news.css', import.meta.url), 'utf8');
  const errors: string[] = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(NO_POINTER_LOCK);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (r) => serve(r, STEADY_CODE, html, (u) => errors.push(u)));
  await page.goto(GAME + '/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(() => (window as any).__genie?.ready, undefined, { timeout: 60_000 });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', ...points: [number, number, number][]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
  const frames = (n = 3) => page.evaluate((n) => new Promise<void>((done) => {
    const from = (window as any).__genie.frames;
    const check = () => ((window as any).__genie.frames >= from + n ? done() : requestAnimationFrame(check));
    check();
  }), n);
  const run = async (code: string) => { await page.evaluate(`{ const w = window.__genie.world; ${code} }`); await frames(); };
  const boxes = (selector: string) => page.evaluate((selector) => [...document.querySelectorAll(selector)]
    .filter((n) => getComputedStyle(n).visibility !== 'hidden' && n.getBoundingClientRect().height)
    .map((n) => {
      const r = n.getBoundingClientRect();
      return { name: n.id || n.getAttribute('class') || n.tagName + ' ' + n.textContent, l: r.left, t: r.top, r: r.right, b: r.bottom };
    }), selector);
  const box = async (selector: string) => (await boxes(selector))[0];
  const read = () => page.evaluate(() => {
    const w = (window as any).__genie.world;
    const act = document.querySelector('.btn.act')!;
    return { clicks: w.me.data.clicks as number, down: w.input.mouse.down as boolean, use: w.input.down('KeyE') as boolean, holding: w.holding as string | null,
      away: act.classList.contains('away'), hidden: act.getAttribute('aria-hidden'), on: act.classList.contains('on') };
  });
  const NEAR = 'w.me.pos.set(0, 0, -8);', AWAY = 'w.me.pos.set(0, 0, 0);';
  const CONTROLS = '#hud [data-pos] > *, #stick, #buttons .btn, #prompt, #emotes .btn';

  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    const at = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    await run(`w.controller.action = false; w.controller.actionLabel = undefined; ${AWAY}`);
    for (const foot of [0, 60]) {
      await page.evaluate((foot) => document.documentElement.style.setProperty('--foot', foot + 'px'), foot);
      await frames();
      const still = [await box('.btn.jump'), await box('.btn.emote')];
      const same = async (when: string) => assert.deepEqual([await box('.btn.jump'), await box('.btn.emote')].map(({ name, ...b }) => b), still.map(({ name, ...b }) => b), `${at} ${when}: JUMP and EMOTE stay`);
      assert.equal((await read()).away, true);
      assert.equal((await read()).hidden, 'true');
      await run(NEAR);
      await same('with ACT');
      const act = await box('.btn.act');
      assert.deepEqual([act.r, act.b, act.r - act.l, act.b - act.t], [width - 14, height - 18 - foot, 88, 88], `${at}: ACT is in its own slot`);
      assert.ok(still[0].r <= act.l && still[1].b <= act.t, `${at}: JUMP left of the slot, EMOTE above`);
      assert.equal((await read()).hidden, null);
      await run(`w.hud.button('KeyF', 'Fire');`);
      await same('with a game button');
      await run(`w.hud.clear('KeyF');`);
      await same('without it');
      await run(AWAY);
      await same('without ACT');
    }
    await page.evaluate(() => document.documentElement.style.setProperty('--foot', '0px'));
    await frames();

    // the empty slot is the game's: a tap there is an ordinary tap
    let before = await read();
    await touch('touchStart', [1, width - 58, height - 62]);
    await touch('touchEnd');
    await frames(8);
    let after = await read();
    assert.deepEqual([after.clicks, after.use, after.holding], [before.clicks + 1, false, null], `${at}: a tap in the empty slot`);

    // ACT goes away under a held finger: nothing stays pressed, and lifting does nothing more
    await run(`w.controller.action = true;`);
    before = await read();
    await touch('touchStart', [1, width - 58, height - 62]);
    await frames();
    assert.equal((await read()).down, true, `${at}: ACT is held`);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: width - 54, y: height - 60 }] });
    await frames();
    assert.equal((await read()).down, true, `${at}: and stays held while the thumb rolls on its label`);
    await run(`w.controller.action = false;`);
    after = await read();
    assert.deepEqual([after.away, after.down, after.on], [true, false, false], `${at}: let go`);
    await touch('touchEnd');
    await frames(8);
    assert.equal((await read()).clicks, before.clicks + 1, `${at}: one press is one click`);

    // a long label shrinks inside the button, on three lines at most
    await run(`w.controller.action = true; w.controller.actionLabel = 'Open the extraordinarily old treasure chest';`);
    const label = await page.evaluate(() => {
      const span = document.querySelector<HTMLElement>('.btn.act span')!;
      return { size: parseFloat(span.style.fontSize), tall: span.clientHeight, button: span.parentElement!.offsetHeight };
    });
    assert.ok(label.size < 13 && label.size >= 8 && label.tall <= 3 * label.size * 1.15 + 1 && label.button === 88, `${at}: ${JSON.stringify(label)}`);
  }

  // arrows to a friend behind: off the health bar, the texts, the stick and the buttons, and steady
  await run(`w.controller.action = true; w.controller.actionLabel = 'Swing'; ${AWAY}`);
  await page.evaluate(() => (window as any).__genie.world.receive({ t: 'welcome', id: 'me', hostId: 'me', players: [{ id: 'f', name: 'Amber Fox 12' }] }));
  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    for (const aside of [-1.5, -0.9, -0.7, -0.4, 0, 0.7, 1.5]) {
      await run(`const f = w.players.get('f'); f.seen = true; f.pos.set(w.camera.position.x + ${aside}, 0, 30);`);
      await page.waitForTimeout(300); // the controls are measured a few times a second
      await frames();
      const places = await page.evaluate(() => new Promise<string[]>((done) => {
        const seen: string[] = [];
        const look = () => {
          seen.push(document.getElementById('markers')!.innerHTML);
          if (seen.length < 10) requestAnimationFrame(look);
          else done(seen);
        };
        requestAnimationFrame(look);
      }));
      assert.equal(new Set(places).size, 1, `${width}x${height} aside ${aside}: arrows stay put`);
      const marks = await boxes('#markers .friend i, #markers .friend span');
      assert.ok(marks.length, `${width}x${height} aside ${aside}: an arrow`);
      for (const mark of marks) for (const control of await boxes(CONTROLS)) {
        assert.ok(!meet(mark, control), `${width}x${height} aside ${aside}: ${JSON.stringify([mark, control])}`);
      }
    }
  }

  // the page's joined and left message, laid over the game as GameFrame lays it
  await page.addStyleTag({ content: css });
  await page.evaluate(() => document.body.append(Object.assign(document.createElement('div'), { className: 'room-news' })));
  await run(NEAR);
  for (const watching of [false, true]) {
    await page.evaluate((watching) => (window as any).__genie.world.receive({ t: 'welcome', id: 'me', hostId: 'host', watching, players: [], shared: {} }), watching);
    for (const [width, height] of [[390, 844], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      for (const who of ['Brass Raven 39 joined', 'WWWWWWWWWWWWWWWWWWWWWWWW joined']) {
        await page.evaluate((who) => { document.querySelector('.room-news')!.textContent = who; }, who);
        await frames();
        const news = await box('.room-news');
        const under = await boxes('#stick, #watching, #prompt');
        assert.equal(under.length, 2, `the stick and ${watching ? 'the watching line' : 'the prompt'}: ${under.map((b) => b.name)}`);
        for (const other of under) assert.ok(!meet(news, other), `${width}x${height}: ${JSON.stringify([news, other])}`);
      }
    }
  }
  assert.deepEqual(errors, []);
});

const BAR_CODE = `export default { title: 'bars', setup(w) {
  w.kit.sky(); w.kit.terrain({ hills: 0 });
  w.controller.action = false;
  w.hud.text('t', 'Round 2 of the tournament', 'top');
  w.hud.bar('boss', 0.7, 'THE COLOSSUS 100%', 'top');
  w.hud.text('tl', 'Score 12450\\nLives 3', 'top-left');
  w.hud.text('tr', 'Coins 18 of 40\\nTime left 1:25', 'top-right');
  w.hud.text('bl', 'Health', 'bottom-left');
  w.hud.text('br', 'Arrows 12\\nBombs 2', 'bottom-right');
} };`;
// long enough not to fit the widest of the four screens
const LONG = 'The Ancient Stone Giant of the Forgotten Northern Valleys, Keeper of the Seven Frozen Gates 100';

test('the top bar shows its whole label on small phones, and nothing covers anything', { timeout: 180_000 }, async (t) => {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const errors: string[] = [];
  const open = async (touch: boolean, width: number, height: number) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    await context.addInitScript(NO_POINTER_LOCK);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) => serve(r, BAR_CODE, html, (u) => errors.push(u)));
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
  const run = async (page: Page, code: string) => { await page.evaluate(`{ const w = window.__genie.world; ${code} }`); await settle(page); };
  const boxes = (page: Page) => page.evaluate(() => [...document.querySelectorAll('#hud [data-pos] > *, #site:not([hidden])')].map((n) => {
    const r = n.getBoundingClientRect();
    return { name: n.id || `${n.parentElement!.getAttribute('data-pos')} ${n.textContent}`, l: r.left, t: r.top, r: r.right, b: r.bottom };
  }));
  const apart = async (page: Page, at: string) => {
    const all = await boxes(page), width = page.viewportSize()!.width;
    for (const [i, a] of all.entries()) {
      assert.ok(a.l >= 0 && a.r <= width + 0.5, `${at}: ${a.name} is on screen ${JSON.stringify(a)}`);
      for (const b of all.slice(i + 1)) assert.ok(!meet(a, b), `${at}: ${JSON.stringify([a, b])}`);
    }
    return all;
  };
  // where the first and last letters of the top bar's label are, against the room it has
  const label = (page: Page) => page.evaluate(() => {
    const span = document.querySelector<HTMLElement>('#hud [data-pos=top] .bar span')!;
    const text = span.firstChild!, length = text.textContent!.length, range = document.createRange();
    const at = (i: number) => { range.setStart(text, i); range.setEnd(text, i + 1); return range.getBoundingClientRect(); };
    const room = span.getBoundingClientRect(), first = at(0), last = at(length - 1);
    const inside = (r: DOMRect) => r.left >= room.left - 0.5 && r.right <= room.right + 0.5;
    return { over: span.scrollWidth - span.clientWidth, first: inside(first), last: inside(last), ellipsis: getComputedStyle(span).textOverflow, size: getComputedStyle(span).fontSize };
  });

  const page = await open(true, 320, 640);
  for (const [width, height] of [[320, 640], [390, 844], [640, 360], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    for (const site of [false, true]) {
      const at = `${width}x${height}${site ? ' with the site note' : ''}`;
      await page.evaluate((site) => {
        const note = document.getElementById('site')!;
        note.textContent = 'Castle 45% · grab a glowing block';
        note.hidden = !site;
      }, site);
      for (const name of ['THE COLOSSUS 100%', 'The Stone Giant 100', '👹 The Ogre 100%', 'العملاق 100%', 'הענק 100%']) {
        await run(page, `w.hud.bar('boss', 0.7, '${name}', 'top');`);
        const seen = await label(page);
        assert.ok(seen.over <= 0 && seen.first && seen.last, `${at}: ${name} shows whole ${JSON.stringify(seen)}`);
        assert.equal(seen.size, width <= 600 ? '11px' : '12px', at);
        await apart(page, at);
      }
      for (const [name, rtl] of [[LONG, false], ['הענק העתיק מן העמקים הצפוניים הנשכחים והרחוקים, שומר שבעת השערים הקפואים של ממלכת הקרח הגדולה 100', true]] as const) {
        await run(page, `w.hud.bar('boss', 0.7, '${name}', 'top');`);
        const seen = await label(page);
        assert.ok(seen.over > 0 && seen.first && !seen.last, `${at}: a long ${rtl ? 'Hebrew ' : ''}label is cut at its end only ${JSON.stringify(seen)}`);
        assert.equal(seen.ellipsis, 'ellipsis');
        await apart(page, at);
      }
    }
  }
  // more top bars than fit above the corners: the later ones stay between them
  await page.setViewportSize({ width: 320, height: 640 });
  for (const site of [false, true]) {
    await page.evaluate((site) => { document.getElementById('site')!.hidden = !site; }, site);
    await run(page, `w.hud.bar('boss', 0.7, 'THE COLOSSUS 100%', 'top'); w.hud.bar('b2', 1, 'Gate 100%', 'top'); w.hud.bar('b3', 1, 'Tower 100%', 'top');`);
    await apart(page, `three bars${site ? ' with the site note' : ''}`);
    await run(page, `w.hud.clear('b2'); w.hud.clear('b3');`);
  }

  // a mouse screen keeps the bar where and as big as it was
  const desk = await open(false, 1280, 720);
  const top = (await boxes(desk)).filter((b) => b.name.startsWith('top ') && !b.name.startsWith('top-'));
  const [text, bar] = top;
  assert.deepEqual([bar.l, bar.r, bar.b - bar.t, Math.round((bar.t - text.b) * 10) / 10], [430, 850, 20, 6]);
  assert.equal(text.t, 12);
  assert.deepEqual(errors, []);
});
