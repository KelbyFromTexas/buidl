// On a phone, the genie's words must never lie under the thumb controls or over the game's texts.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { APP, GAME, launch, serve } from '../genie/test-game.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

// The game drives the camera, so the test can put the genie (beside the view) anywhere on the screen.
const GAME_CODE = `export default { title: 'bubble', setup(w) {
  w.kit.sky(); w.kit.terrain({ hills: 0 });
  w.controller.mode = 'none';
  w.controller.actionLabel = 'Swing';
  w.hud.button('KeyF', 'Fire');
  globalThis.view = { tilt: 0, up: 1 };
  w.hud.text('tl', 'Score 12450\\nLives 3', 'top-left');
  w.hud.text('tr', 'Coins 18 of 40', 'top-right');
  w.hud.text('t', 'Round 2 of the tournament', 'top');
  w.hud.text('bl', 'Health', 'bottom-left');
  w.hud.text('br', 'Arrows 12', 'bottom-right');
}, update(w) {
  w.camera.up.set(0, view.up, 0);
  w.camera.position.set(0, 4, 0);
  w.camera.lookAt(0, 4 + view.tilt * 10, -10);
} };`;

const SENTENCE = 'I have built the castle you asked for, with a drawbridge that drops when you come near, four tall towers, '
  + 'a treasure room under the keep and a sleepy green dragon who only wakes when somebody takes the golden cup away.';
const PARENT = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0;overflow:hidden"><iframe src="${GAME}/frame?g=testgame00&v=draft" style="border:0;width:100vw;height:100vh;display:block"></iframe>
<script>addEventListener('message', (e) => { if (e.data?.type === 'ready') e.source.postMessage({ genie: 1, type: 'init', player: { id: 'me', name: 'Tester' } }, '*'); });</script>`;
// a worktree may have no copy of three of its own: take the one Node finds
const threeDir = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('three'))), '..');
const CONTROLS = '#stick, #buttons .btn:not(.away), #prompt, #emotes, [data-pos]';

test('touch: a long reply keeps off the buttons and texts on both phone shapes', { timeout: 180_000 }, async (t) => {
  let browser;
  try { browser = await launch(); } catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser not available'); }
  t.after(() => browser.close());
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const errors: string[] = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.addInitScript(NO_POINTER_LOCK);
  // count how often the page's controls are measured
  await context.addInitScript(`{
    window.__measured = 0;
    const real = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () { if (this.id === 'stick') window.__measured++; return real.call(this); };
  }`);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (r) => {
    const url = r.request().url();
    if (url === APP + '/') return r.fulfill({ body: PARENT, contentType: 'text/html' });
    if (url.startsWith(GAME + '/vendor/three/')) {
      const file = path.join(threeDir, new URL(url).pathname.slice('/vendor/three/'.length));
      return r.fulfill({ body: await readFile(file), contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
    }
    return serve(r, GAME_CODE, html, (u) => errors.push(u));
  });
  await page.goto(APP + '/');
  const game = await (await page.waitForSelector('iframe')).contentFrame();
  assert.ok(game);
  await game.waitForFunction(() => (window as any).__genie?.ready && (window as any).__genie.frames > 5, undefined, { timeout: 60_000 });
  const frames = (n = 3) => game.evaluate((n) => new Promise<void>((done) => {
    const from = (window as any).__genie.frames;
    const check = () => ((window as any).__genie.frames >= from + n ? done() : requestAnimationFrame(check));
    check();
  }), n);
  const settle = async () => { await page.waitForTimeout(350); await frames(); };

  await settle();
  assert.equal(await game.evaluate(() => (window as any).__measured), 0, 'nothing is measured while she says nothing');

  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    for (const foot of [0, 60]) {
      await page.evaluate((m) => document.querySelector('iframe')!.contentWindow!.postMessage({ genie: 1, type: 'genie', ...m }, '*'),
        { text: SENTENCE, mood: 'work', foot });
      await game.evaluate(() => { document.getElementById('emotes')!.hidden = false; });
      // sweep her over the screen: down the left side, then down the right with the view turned over
      for (const up of [1, -1]) for (const tilt of [-0.6, -0.35, -0.15, 0, 0.15, 0.35, 0.6]) {
        await game.evaluate(({ up, tilt }) => Object.assign((window as any).view, { up, tilt }), { up, tilt });
        await frames(20); // she eases to her new place
        await settle();
        const seen = await game.evaluate((selector) => {
          const box = (n: Element) => {
            const r = n.getBoundingClientRect();
            return { name: n.id || n.getAttribute('data-pos') || n.textContent!, l: r.left, t: r.top, r: r.right, b: r.bottom };
          };
          const bubble = document.getElementById('genie')!;
          return {
            bubble: box(bubble), shown: !bubble.hidden, text: bubble.textContent,
            controls: [...document.querySelectorAll(selector)].map(box).filter((r) => r.b > r.t),
          };
        }, CONTROLS);
        const at = `${width}x${height} foot ${foot} up ${up} tilt ${tilt}`;
        const b = seen.bubble;
        assert.ok(seen.shown, at);
        assert.equal(seen.text, SENTENCE, `${at}: the words are all there`);
        assert.ok(b.l >= 7.5 && b.t >= 7.5 && b.r <= width - 7.5 && b.b <= height - foot - 7.5, `${at}: on screen ${JSON.stringify(b)}`);
        assert.ok(b.b - b.t >= 50, `${at}: enough to read ${JSON.stringify(b)}`);
        assert.equal(seen.controls.filter((c) => ['Swing', 'EMOTE', 'Fire'].includes(c.name)).length, 3, `${at}: three buttons ${seen.controls.map((c) => c.name)}`);
        assert.ok(seen.controls.some((c) => c.name === 'emotes'), `${at}: the emote row`);
        for (const c of seen.controls) {
          assert.ok(b.r <= c.l + 0.5 || c.r <= b.l + 0.5 || b.b <= c.t + 0.5 || c.b <= b.t + 0.5, `${at}: the words cover ${c.name} ${JSON.stringify([b, c])}`);
        }
      }
    }
  }
  // the page's answer is open and takes more than half the height: the words show their beginning
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate((text) => document.querySelector('iframe')!.contentWindow!.postMessage({ genie: 1, type: 'genie', text, mood: 'work', foot: 300 }, '*'),
    SENTENCE.padEnd(240, ' and more'));
  await settle();
  const short = await game.evaluate(() => {
    const b = document.getElementById('genie')!.getBoundingClientRect();
    const words = document.querySelector<HTMLElement>('#genie span');
    return { t: b.top, b: b.bottom, cut: !!words && words.scrollHeight > words.clientHeight, text: document.getElementById('genie')!.textContent!, room: innerHeight - parseFloat(document.documentElement.style.getPropertyValue('--foot')) };
  });
  assert.ok(short.cut && short.text.startsWith(SENTENCE), `cut to its beginning: ${JSON.stringify(short)}`);
  assert.ok(short.t >= 7.5 && short.b <= short.room - 7.5, `no taller than the room: ${JSON.stringify(short)}`);
  const before = await game.evaluate(() => (window as any).__measured);
  await page.waitForTimeout(1000);
  const rate = await game.evaluate(() => (window as any).__measured) - before;
  assert.ok(rate >= 1 && rate <= 5, `measured ${rate} times in a second`);
  // the app may send new words many times a second: that measures no more often
  const busy = await game.evaluate(() => (window as any).__measured);
  for (let i = 0; i < 20; i++) {
    await page.evaluate((text) => document.querySelector('iframe')!.contentWindow!.postMessage({ genie: 1, type: 'genie', text, mood: 'work', foot: 0 }, '*'), `Step ${i}`);
    await page.waitForTimeout(50);
  }
  const lasted = await game.evaluate(() => (window as any).__measured) - busy;
  assert.ok(lasted <= 10, `measured ${lasted} times while the words changed for over a second`);
  assert.deepEqual(errors, []);
});
