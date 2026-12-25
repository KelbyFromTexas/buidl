import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { openMenu, pick } from './studio-menu.ts';
import { startServers } from '../server/app.ts';

const SUMMARY = `Added: There is your tower! ${'It stands by the pond, with a door, a stair and a lamp at the top. '.repeat(5)}With two players, only the one who builds it sees it.`;
const STAGE = 'One moment, I am fetching a grand tower.';
const REASON = `I did not build this, because ${'one part of it is not something I put in games, '.repeat(9)}but I would gladly build a lighthouse.`;

test('the studio is only the game, a line to type on and the genie\'s bubble', { timeout: 300_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('Run npm run build first.');
  const dir = await mkdtemp(path.join(tmpdir(), 'buidl-immersive-'));
  process.env.DATA_DIR = dir;
  let finish = () => {};
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', chain: { networks: [], sponsor: false }, loadGenie: async () => ({
    genieMode: () => 'api',
    grantWish: async ({ code, onEvent, wish }: any) => {
      if (wish.includes('forbidden')) throw new Error(REASON);
      if (wish.includes('moat')) onEvent({ type: 'status', text: 'Trying the game out…' });
      else onEvent({ type: 'say', text: STAGE });
      await new Promise<void>((r) => { finish = r; });
      return { code: `${code}\n// tower`, summary: SUMMARY };
    },
  }) as any });
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  t.after(async () => { finish(); await browser.close(); await s.close(); await rm(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 }).catch(() => {}); });
  const post = async (route: string, body: unknown, token = '') =>
    (await fetch(s.appOrigin + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
  const guest = await post('/api/guest', { name: 'Player' });

  const code = async (id: string) => (await (await fetch(`${s.appOrigin}/api/games/${id}/code`, { headers: { authorization: `Bearer ${guest.token}` } })).json()).code as string;

  for (const [name, width, height] of [['desktop', 1366, 680], ['phone', 390, 844]] as const) {
    const game = await post('/api/games', { title: 'A world with quite a long name', template: 'blank' }, guest.token);
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: name === 'phone', isMobile: name === 'phone' });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.route('**/*', (route) => (['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
    const page = await context.newPage();
    const shot = async (what: string) => { console.info('[immersive '+name+'] '+what); if (process.env.BUIDL_UX_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.BUIDL_UX_ARTIFACT_DIR, `immersive-${name}-${what}.png`) }); };
    await page.goto(s.appOrigin);
    await page.evaluate((v) => {localStorage.setItem('genie.session', JSON.stringify(v));localStorage.setItem('pump-engine.graphics-quality','low');}, { mode: 'guest', token: guest.token, user: guest.user });
    await page.goto(`${s.appOrigin}/g/${game.id}`);
    await page.locator('.studio-preview-status.is-ready').waitFor({ timeout: 60_000 });
    const before = await code(game.id);

    assert.deepEqual(await page.locator('.creator-viewport').boundingBox(), { x: 0, y: 0, width, height }, 'the game has the whole window');
    assert.equal(await page.locator('header.shell').isVisible(), false, 'no site menu');
    assert.deepEqual(await page.locator('main.studio button:visible').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent)), ['Studio menu', 'Wish', 'Menu'], 'only the chat box and the two menu buttons in sight');
    const line = page.getByLabel('Your wish');
    assert.equal(await line.evaluate((e) => getComputedStyle(e).backgroundColor), 'rgba(0, 0, 0, 0)', 'the box around it has the background');
    assert.equal(await page.getByRole('button', { name: 'Wish', exact: true }).isDisabled(), true, 'nothing to send yet');
    await shot('play');

    // Tab goes to Genie, as the hint beside the line says: from the fresh page and from inside the game.
    const hint = page.locator('.wish-help-idle .wish-keys');
    assert.equal(await hint.isVisible(), name === 'desktop', 'the hint is there for people with a keyboard');
    if (name === 'desktop') {
      assert.equal((await hint.innerText()).trim(), 'Press Tab to chat with Genie.');
      const typing = () => page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Your wish', undefined, { timeout: 5_000 });
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press('Tab'); await typing();
      assert.equal(await hint.isVisible(), false, 'the hint is gone while typing');
      await page.frameLocator('iframe[data-game-frame="active"]').locator('#view').click({ position: { x: 300, y: 200 } });
      await page.waitForFunction(() => document.activeElement?.tagName === 'IFRAME');
      await page.keyboard.press('Tab'); await typing();
      await page.keyboard.type('hi'); assert.equal(await line.inputValue(), 'hi', 'the words land on the line');
      await line.fill('');
    }
    // Pause says what happened and is one press from playing again.
    const inside = page.frameLocator('iframe[data-game-frame="active"]');
    // The game tells the page where the player stands, once a second.
    await page.evaluate(() => addEventListener('message', (e) => { if (e.data?.type === 'where') (window as any).stood = e.data.at; }));
    const at = async () => {
      await page.waitForTimeout(1200);
      return page.evaluate(() => [(window as any).stood.x, (window as any).stood.z] as number[]);
    };
    const walks = async () => {
      const from = await at();
      await page.keyboard.down('KeyW'); await page.waitForTimeout(700); await page.keyboard.up('KeyW');
      const to = await at();
      return Math.hypot(to[0] - from[0], to[1] - from[1]) > 0.5;
    };
    const pausedCard = page.locator('.studio-paused');
    const resume = pausedCard.getByRole('button', { name: 'Resume' });
    const test = (await openMenu(page)).getByRole('button', { name: 'Test my game' });
    assert.ok(await test.evaluate((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().height <= 60), 'the longer label fits its button');
    await pick(page, 'Pause');
    await pausedCard.getByRole('status').filter({ hasText: 'Your game is standing still.' }).waitFor();
    assert.equal(await resume.evaluate((e) => e === document.activeElement), true, 'Enter resumes');
    const [shown, typing] = [(await pausedCard.locator('> div').boundingBox())!, (await page.locator('.wish-row').boundingBox())!];
    assert.ok(shown.x >= 0 && shown.x + shown.width <= width && shown.y >= 0 && shown.y + shown.height <= typing.y, `the card fits: ${JSON.stringify(shown)}`);
    await shot('paused');
    await page.keyboard.press('Enter');
    assert.equal(await pausedCard.count(), 0);
    await page.waitForFunction(() => document.activeElement?.tagName === 'IFRAME', undefined, { timeout: 5_000 });
    assert.equal(await walks(), true, 'the keys move the player again');
    await pick(page, 'Pause');
    await pick(page, 'Edit world');
    assert.equal(await pausedCard.count(), 0, 'standing still is normal in the editor');
    await pick(page, 'Play');
    await resume.click();
    assert.equal(await pausedCard.count(), 0);
    await pick(page, 'Pause');
    page.once('dialog', (d) => void d.accept());
    await pick(page, 'Restart');
    assert.equal(await pausedCard.count(), 0, 'a restarted game is not paused');
    await page.locator('.studio-preview-status.is-ready').waitFor({ timeout: 60_000 });

    // Words go in on the line and come back over her head, clear of the line.
    console.info('[immersive '+name+'] first wish');
    await line.fill('a tower');
    await line.press('Enter');
    assert.equal(await line.inputValue(), '');
    await page.waitForFunction(() => document.activeElement?.tagName === 'IFRAME', undefined, { timeout: 5_000 }); // the player can walk on at once
    const bubble = inside.locator('#genie');
    await page.locator('.wish-stage').filter({ hasText: STAGE }).waitFor({ timeout: 20_000 });
    await bubble.waitFor({ state: 'hidden', timeout: 10_000 }); // the line has her words: they are on the screen once
    const row = (await page.locator('.wish-row').boundingBox())!;
    assert.equal(await page.locator('.wish-line .said').count(), 0, 'the page does not repeat her');
    const thumbAt = async () => (await inside.locator('#buttons').boundingBox())!.y;
    if (name === 'phone') for (const thumb of ['#buttons', '#stick']) {
      const b = await inside.locator(thumb).boundingBox();
      assert.ok(b && b.y + b.height <= row.y, `${thumb} is under the typing line`);
    }
    // The stage and the running time sit above the line, clear of her bubble and the send button.
    const progress = page.locator('.wish-progress');
    await progress.filter({ hasText: /^One moment, I am fetching a grand tower\.· \d+ s$/ }).waitFor({ timeout: 10_000 });
    // All of it can be read, and the time and Stop are whole beside it.
    const words = await page.locator('.wish-stage').evaluate((e) => ({ wide: e.scrollWidth - e.clientWidth, tall: e.scrollHeight - e.clientHeight, height: e.clientHeight }));
    assert.ok(words.wide <= 0 && words.tall <= 0, `the stage is cut: ${JSON.stringify(words)}`);
    if (name === 'desktop') assert.ok(words.height < 30, `there is room for one line, not ${words.height}px`);
    const stop = page.locator('.wish-state').getByRole('button', { name: 'Stop', exact: true });
    const boxes = await Promise.all([page.locator('.wish-stage'), page.locator('.wish-time'), stop].map(async (l) => (await l.boundingBox())!));
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i - 1].x + boxes[i - 1].width <= boxes[i].x, `text, time and Stop overlap: ${JSON.stringify(boxes)}`);
    assert.ok(boxes[2].x + boxes[2].width <= width && boxes[2].width >= 44, 'Stop is whole');
    // the empty ends of that row still belong to the game
    const ends = (await page.locator('.wish-state').boundingBox())!;
    if (name === 'desktop') assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [ends.x + 3, ends.y + ends.height / 2]), 'IFRAME');
    assert.equal(await page.locator('[aria-live] .wish-time').count(), 0, 'the seconds are not read out');
    await shot('working');
    finish();
    // The page has the whole answer, so in the game she only points at it. A screen reader still hears it, once.
    await bubble.filter({ hasText: 'Done! Have a look.' }).waitFor({ timeout: 30_000 });
    const says = (await bubble.boundingBox())!;
    assert.ok(says.y + says.height <= row.y, `the bubble ends at ${says.y + says.height}, the line starts at ${row.y}`);
    assert.ok(says.width > 100, `the bubble is squeezed to ${says.width}px`);
    assert.ok(!(await bubble.innerText()).includes('There is your tower!'), 'the answer is on the screen twice');
    await page.getByText('Playing v2.', { exact: true }).waitFor({ timeout: 45_000 }); // no review asked for: it goes straight in
    // Her answer stays: two lines, with the rest one press away, and the game keeps the keys.
    const answer = page.locator('.wish-answer');
    await answer.waitFor({ timeout: 20_000 });
    assert.equal(await answer.innerText(), SUMMARY);
    const cut = () => answer.locator('p').evaluate((e) => e.scrollHeight > e.clientHeight + 1);
    assert.equal(await cut(), true);
    assert.deepEqual((await page.locator('.wish-line [aria-live]').allInnerTexts()).map((s) => s.trim()).filter(Boolean), [SUMMARY]);
    assert.equal(await page.locator('.wish-line .said').count(), 0);
    if (name === 'phone') {
      // With a panel open the card is one row, until the answer is asked for.
      await pick(page, /^Publish(ed)?$/);
      const read = page.getByRole('button', { name: 'Read the answer' });
      await read.waitFor();
      assert.equal(await answer.count(), 0);
      const state = page.locator('.wish-state');
      assert.deepEqual(await state.getByRole('button').allInnerTexts(), ['Undo this wish', 'Read the answer']);
      assert.ok((await state.boundingBox())!.height <= 48, 'one row');
      await shot('tucked');
      await read.click();
      assert.equal(await answer.innerText(), SUMMARY);
      assert.equal(await cut(), false);
      await page.getByRole('button', { name: 'Show less' }).click();
      assert.equal(await answer.count(), 0);
      await page.locator('.creator-inspector').getByRole('button', { name: 'Close', exact: true }).click();
      await answer.waitFor();
      assert.equal(await cut(), true, 'the two-line card again');
    }
    assert.notEqual(await page.evaluate(() => document.activeElement?.closest('.wish-state')?.className), 'wish-state', 'it took the focus');
    await shot('done');
    const all = page.getByRole('button', { name: 'Read all' });
    const clear = async () => {
      const [says, state] = [(await bubble.boundingBox())!, (await page.locator('.wish-state').boundingBox())!];
      assert.ok(says.y + says.height <= state.y + 1, `the bubble ends at ${says.y + says.height}, the answer starts at ${state.y}`);
    };

    // One press takes the wish back, also after a reload.
    if (name === 'desktop') await page.reload();
    await all.click({ timeout: 60_000 });
    assert.equal(await cut(), false, 'all of it');
    // with all of it open, her bubble and the thumb controls move up out of its way
    for (let i = 0; ; i++) {
      const top = (await page.locator('.wish-state').boundingBox())!.y;
      const under = [bubble, ...(name === 'phone' ? [inside.locator('#buttons'), inside.locator('#stick')] : [])];
      const low = await Promise.all(under.map(async (l) => { const b = await l.boundingBox(); return b ? b.y + b.height : Infinity; /* not drawn yet after the reload */ }));
      if (low.every((y) => y <= top + 1)) break;
      assert.ok(i < 100, `under the answer, which starts at ${top}: ${low}`);
      await page.waitForTimeout(100);
    }
    assert.equal(await answer.innerText(), SUMMARY);
    assert.ok((await answer.boundingBox())!.height <= height / 3 + 1, 'no more than a third of the screen');
    await shot('read-all');
    await page.getByRole('button', { name: 'Show less' }).click();
    assert.equal(await cut(), true);
    if (name === 'desktop') await clear();
    if (name === 'phone') {
      await page.locator('.wish-state').getByRole('button', { name: 'OK' }).click();
      assert.equal(await answer.count(), 0);
      await bubble.filter({ hasText: 'What do you wish for?' }).waitFor({ state: 'attached', timeout: 10_000 }); // idle words hide when she is off screen
      assert.equal(await page.getByRole('button', { name: 'Undo this wish' }).count(), 0, 'closed, Undo leaves the game');
      // Closed stays closed, and the wish can still be taken back from the menu.
      await page.reload();
      await page.getByText('Playing v2.', { exact: true }).waitFor({ timeout: 45_000 });
      await (await openMenu(page)).getByRole('button', { name: 'Undo this wish' }).waitFor({ timeout: 60_000 });
      await shot('menu-undo');
      await page.keyboard.press('Escape');
      assert.equal(await page.getByRole('button', { name: 'Undo this wish' }).count(), 0, 'Undo floats again after a reload');
      assert.equal(await answer.count(), 0);
      await bubble.filter({ hasText: 'What do you wish for?' }).waitFor({ state: 'attached', timeout: 20_000 }); // idle words hide when she is off screen
    }
    const undo = page.getByRole('button', { name: 'Undo this wish' });
    if (name === 'phone') await pick(page, 'Undo this wish');
    else await undo.click({ timeout: 60_000 });
    await page.getByText('Undone. The version with the wish is still in History.').waitFor({ timeout: 20_000 });
    assert.equal(await undo.count(), 0);
    await page.getByText('Playing v3.', { exact: true }).waitFor({ timeout: 45_000 });
    assert.equal(await code(game.id), before, 'the old code runs again');
    // She does not go on saying what was taken back, after OK either.
    const takenBack = async () => {
      await bubble.filter({ hasText: 'Undone. What do you wish for?' }).waitFor({ state: 'attached', timeout: 20_000 }); // idle words hide when she is off screen
      assert.equal(await answer.count(), 0);
      assert.ok(!(await page.locator('main.studio').innerText()).includes('Added:'));
      assert.ok(!(await bubble.innerText()).includes('Added:'));
    };
    await takenBack();
    await page.locator('.wish-state').getByRole('button', { name: 'OK' }).click();
    await takenBack();

    // A slow wish shows its real stage, after a reload too, and can be stopped.
    await line.fill('a slow moat');
    await line.press('Enter');
    const moat = progress.filter({ hasText: /^Validating the update in a real game preview…· (\d+ min )?\d+ s$/ });
    await moat.waitFor({ timeout: 20_000 });
    await page.reload();
    await moat.waitFor({ timeout: 60_000 });
    const state = page.locator('.wish-state');
    const fits = async () => {
      const [over, under] = [(await state.boundingBox())!, (await page.locator('.wish-row').boundingBox())!];
      assert.ok(over.x >= 0 && over.x + over.width <= width && over.y + over.height <= under.y + 1 && over.height <= 90, `two rows above the line: ${JSON.stringify(over)}`);
      for (const b of await state.getByRole('button').all()) assert.ok((await b.boundingBox())!.height >= 40, 'big enough to touch');
    };
    await fits();
    await state.getByRole('button', { name: 'Stop', exact: true }).click();
    await state.getByText('Stop this wish?').waitFor();
    await fits();
    await shot('stop');
    await page.keyboard.press('Escape'); // keeps going
    await state.getByRole('button', { name: 'Stop', exact: true }).click();
    await state.getByRole('button', { name: 'Keep going' }).click();
    await state.getByRole('button', { name: 'Stop', exact: true }).click();
    await state.getByRole('button', { name: 'Yes, stop' }).click();
    await state.getByText('Stopped. Your game was not changed.').waitFor({ timeout: 20_000 });
    assert.equal(await page.locator('.wish-trouble').count(), 0, 'stopping is not a failure');
    assert.equal(await code(game.id), before);
    await page.getByText('Playing v3.', { exact: true }).waitFor({ timeout: 45_000 });
    await fits();
    await state.getByRole('button', { name: 'Change my wish' }).click();
    assert.equal(await line.inputValue(), 'a slow moat');
    await line.fill('');

    // Stopped by the tab that is hearing the wish live: still no failure.
    await line.fill('a second moat');
    await line.press('Enter');
    await state.getByRole('button', { name: 'Stop', exact: true }).click({ timeout: 20_000 });
    await state.getByRole('button', { name: 'Yes, stop' }).click();
    await state.getByText('Stopped. Your game was not changed.').waitFor({ timeout: 20_000 });
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.wish-trouble').count(), 0, 'stopping is not a failure');
    // Nothing is said when the line closes, and the game still hears that there is more room again.
    const raised = name === 'phone' ? await thumbAt() : 0;
    await state.getByRole('button', { name: 'OK' }).click();
    for (let i = 0; name === 'phone' && await thumbAt() < raised + 30; i++) {
      assert.ok(i < 50, 'the thumb controls did not move back down');
      await page.waitForTimeout(100);
    }

    // A wish she turns down says why, in full, until it is read. The words can be changed and sent again.
    console.info('[immersive '+name+'] refused wish');
    await line.fill('a forbidden tower');
    await line.press('Enter');
    const trouble = page.locator('.wish-trouble');
    await trouble.getByText('Your wish was not granted').waitFor({ timeout: 30_000 });
    assert.ok((await trouble.innerText()).includes(REASON), 'the whole reason is there');
    await bubble.filter({ hasText: 'The reason is written below' }).waitFor({ timeout: 10_000 });
    const card = (await trouble.boundingBox())!, below = (await page.locator('.wish-row').boundingBox())!;
    assert.ok(card.x >= 0 && card.y >= 0 && card.x + card.width <= width && card.y + card.height <= below.y + 1, `the reason fits: ${JSON.stringify(card)}`);
    await shot('refused');
    await trouble.getByRole('button', { name: 'Change my wish' }).click();
    assert.equal(await line.inputValue(), 'a forbidden tower');
    assert.equal(await trouble.count(), 0);
    await line.fill('');

    // The corner button opens the same menu, right below itself, and closes it again.
    const burger = page.getByRole('button', { name: 'Menu', exact: true }), same = page.getByRole('region', { name: 'Studio menu' });
    const from = (await burger.boundingBox())!;
    assert.ok(from.x + from.width <= width && from.x + from.width >= width - 20 && from.y <= 20, `top right: ${JSON.stringify(from)}`);
    await burger.click();
    const inCorner = await same.locator('button, a').allInnerTexts(), drop = (await same.boundingBox())!;
    assert.ok(drop.x >= 0 && drop.y >= from.y + from.height && drop.x + drop.width <= width && drop.y + drop.height <= height, `it fits below the button: ${JSON.stringify(drop)}`);
    await shot('corner-menu');
    await burger.click(); await same.waitFor({ state: 'detached' });
    assert.deepEqual(await (await openMenu(page)).locator('button, a').allInnerTexts(), inCorner, 'both buttons open the same menu');
    await page.keyboard.press('Escape'); await same.waitFor({ state: 'detached' });
    const scoreTop = await inside.locator('#hud').evaluate((hud) => { const d = document.createElement('div'); d.dataset.pos = 'top-right'; d.textContent = 'Score 1'; hud.append(d); const top = d.getBoundingClientRect().top; d.remove(); return top; });
    assert.ok(scoreTop >= from.y + from.height, `a score in that corner starts at ${scoreTop}, under the button`);

    // Choosing to fix a problem only fills in the wish: she says what is left to press, and nothing is sent.
    const sent: string[] = [];
    const watch = (r: { method(): string; url(): string }) => { if (r.method() === 'POST' && /wish/.test(r.url())) sent.push(r.url()); };
    page.on('request', watch);
    await inside.locator('body').evaluate(() => { setTimeout(() => { throw new Error('the drawbridge is stuck'); }); });
    await page.getByRole('button', { name: 'Fix this' }).click();
    const press = page.locator('.wish-line').getByRole('status').filter({ hasText: 'Press the arrow to fix it.' });
    await press.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Wish', exact: true }).count(), 1, 'the button it names is there');
    assert.equal(await page.getByRole('button', { name: 'Fix this' }).count(), 0, 'the error box does not cover that line');
    const attached = page.locator('.wish-attached');
    for (let i = 0; ; i++) { // the game is told how much room the chip and the hint take
      const [said, top] = [(await inside.locator('#errors').boundingBox())!, (await attached.boundingBox())!.y];
      if (said.y + said.height <= top) break;
      assert.ok(i < 30, `the chip and hint lie over the game's own error words: ${JSON.stringify([said, top])}`);
      await page.waitForTimeout(100);
    }
    await shot('fix');
    await page.locator('.creator-chips').getByRole('button', { name: 'Remove the error from this wish' }).click();
    assert.equal(await press.count(), 0, 'the problem was taken off');
    assert.deepEqual(sent, []);
    page.off('request', watch);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await line.fill('');

    // Everything else waits behind the one button, and the game keeps running around it.
    await page.locator('.creator-viewport iframe[data-game-frame="active"]').evaluate((e) => { (e as any).kept = true; });
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Publish', exact: true }).waitFor();
    assert.equal(await menu.getByRole('button', { name: 'Share', exact: true }).count(), 0, 'nothing to share yet');
    await menu.getByRole('link', { name: 'Projects' }).waitFor();
    const box = (await menu.boundingBox())!;
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `the menu fits: ${JSON.stringify(box)}`);
    await shot('menu');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await pick(page, 'Wishes');
    await page.getByRole('region',{name:'Adaptive Genie Studio'}).waitFor();
    assert.equal(await page.getByLabel('Review proposed code before applying').isChecked(), false);
    const [stage, panel, typed] = [(await page.locator('.creator-viewport').boundingBox())!, (await page.locator('.creator-inspector').boundingBox())!, (await page.locator('.wish-row').boundingBox())!];
    assert.ok(name === 'phone' ? stage.y + stage.height <= panel.y + 1 && typed.y + typed.height <= panel.y : stage.x + stage.width <= panel.x + 1 && typed.x + typed.width <= panel.x, 'a panel covers neither the game nor the line');
    await shot('panel');
    await page.locator('.creator-inspector').getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.locator('.creator-viewport iframe[data-game-frame="active"]').evaluate((e) => (e as any).kept), true, 'the game was reloaded');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'too wide');

    // The owner can reach the new community panel without leaving fullscreen Studio.
    await pick(page,'Community');
    await page.getByRole('region',{name:'Creator and player community'}).waitFor();
    await page.locator('.creator-inspector').getByRole('button',{name:'Close',exact:true}).click();
    // Deleting asks first. Escape and "Keep it" both keep the game.
    await pick(page, 'Details');
    const details = page.locator('.creator-inspector');
    const ask = details.getByRole('button', { name: 'Delete this game' });
    await ask.click();
    await details.getByText(/^Delete A world with quite a long name\? Players can no longer open it\./).waitFor();
    const question = await details.locator('.delete-ask').innerText();
    assert.ok(question.includes('Recently deleted in My Games') && !question.includes('front page'), question);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Keep it');
    await page.keyboard.press('Escape');
    await ask.click();
    await details.getByRole('button', { name: 'Keep it' }).click();
    assert.equal(await code(game.id), before, 'still there');

    // A published game can be shared from the menu.
    const published = await post(`/api/games/${game.id}/publish`, {}, guest.token);
    assert.ok(!published.error, published.error);
    await page.reload();
    await pick(page, 'Share');
    await page.locator('.creator-inspector [data-tour="share"]').waitFor({ timeout: 30_000 });
    await page.locator('.creator-inspector').getByRole('button', { name: 'Close', exact: true }).click();

    // The other pages keep the site menu.
    await (await openMenu(page)).getByRole('link', { name: 'Projects' }).click();
    await page.locator('main.creator-dashboard').waitFor();
    assert.equal(await page.locator('header.shell').isVisible(), true);

    await page.goto(`${s.appOrigin}/g/${game.id}`);
    await pick(page, 'Details');
    await ask.click();
    await details.getByRole('button', { name: 'Delete it' }).click();
    await page.waitForURL(s.appOrigin + '/');
    assert.equal((await fetch(`${s.appOrigin}/api/games/${game.id}`)).status, 404);
    await context.close();
  }
});
