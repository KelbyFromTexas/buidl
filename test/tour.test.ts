import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { playtest } from '../genie/index.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { offersTour, readTour } from '../web/src/tour-state.ts';
import { after, follow, stepAt, STEPS, type Seen } from '../web/src/tour-steps.ts';

const seen = (v: Partial<Seen> = {}): Seen => ({ page: 'other', game: '', asking: false, starter: false, ready: false, draft: 1, editing: false, menu: false, release: '', published: false, ...v });

test('tour steps: every way forward, back and out leads to a real step, and Genie is only there when she works', () => {
  const ids = STEPS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of STEPS) {
    assert.ok(s.done || s.next, `${s.id} can be finished`);
    if (s.skip) assert.ok(s.skip === 'end' || ids.indexOf(s.skip) > ids.indexOf(s.id), s.id);
  }
  assert.equal(after('back', true), 'wish');
  assert.equal(after('back', false), 'publish');
  assert.equal(stepAt('wish', false)?.id, 'publish');
  assert.equal(after('share', false), 'end');
  assert.equal(stepAt('end', true), undefined);
  assert.equal(stepAt('unknown', true)?.id, 'create');
});

test('tour follows somebody who takes another way, and stays with its own game', () => {
  const at = (id: string) => stepAt(id, false)!;
  assert.deepEqual(follow(at('name'), seen(), ''), { step: 'create' });
  assert.deepEqual(follow(at('starter'), seen({ page: 'studio', game: 'aaaaaaaaaa' }), ''), { step: 'wait', game: 'aaaaaaaaaa' });
  assert.equal(follow(at('edit'), seen({ page: 'studio', game: 'aaaaaaaaaa' }), 'aaaaaaaaaa'), null);
  assert.equal(follow(at('edit'), seen({ page: 'studio', game: 'bbbbbbbbbb' }), 'aaaaaaaaaa'), 'lost');
  assert.equal(follow(at('edit'), seen(), 'aaaaaaaaaa'), 'lost');
});

test('tour is offered once, only where a game begins', () => {
  const kept = (v: unknown) => readTour({ getItem: () => (typeof v === 'string' ? v : JSON.stringify(v)) });
  assert.equal(offersTour(kept(null), '/'), true);
  assert.equal(offersTour(kept('{broken'), '/create'), true);
  assert.equal(offersTour(kept(null), '/play/some-game'), false);
  assert.equal(offersTour(kept({ status: 'off' }), '/'), false);
  assert.deepEqual(kept({ status: 'on', step: 'edit', game: '../../etc', draft: 'x' }), { status: 'on', step: 'edit', game: '', draft: 0 });
});

const built = existsSync(path.join(import.meta.dirname, '../web/dist/index.html'));
test('tour: a first visitor presses only what the arrow points at and ends with a published game', { timeout: 220_000 }, async (t) => {
  if (!built) return t.skip('Build the web app first.');
  let browser: Browser;
  try { browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); } catch { return t.skip('A Chrome-compatible browser is required.'); }
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  const old = process.env.DATA_DIR;
  const dir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'buidl-tour-'));
  t.after(async () => {
    try { await browser.close(); await server?.close(); } finally {
      if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
      await rm(dir, { recursive: true, force: true });
    }
  });
  const s = server = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => ({ genieMode: () => 'off', playtest, async grantWish() { throw Error('no paid calls'); } }) });

  // both at once: they share nothing but the server
  await Promise.all(([['desktop', { viewport: { width: 1280, height: 800 } }], ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]] as const).map(async ([name, options]) => {
    const page: Page = await (await browser.newContext(options)).newPage();
    page.setDefaultTimeout(40_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => void d.accept());
    await page.addInitScript(NO_POINTER_LOCK);
    const card = page.locator('.tour-card');
    let shots = 0;
    /** The card with this title is up, the arrow's button is on screen, and neither covers it. */
    const step = async (title: string, target?: string) => {
      await card.getByRole('heading', { name: title, exact: true }).waitFor();
      const pressable = () => page.waitForFunction((want) => {
        const el = [...document.querySelectorAll(`[data-tour="${want}"]`)].find((e) => e.getClientRects().length)!;
        const c = document.querySelector('.tour-card')!.getBoundingClientRect(), a = document.querySelector('.tour-arrow')!, r = el?.getBoundingClientRect();
        if (!r || a.hasAttribute('hidden')) return false;
        const inside = c.left >= 0 && c.top >= 0 && c.right <= innerWidth + 1 && c.bottom <= innerHeight + 1;
        const x = r.left + r.width / 2, y = r.top + (r.height >= innerHeight ? r.height / 2 : Math.min(r.height / 2, 60));
        const hit = document.elementFromPoint(x, y);
        return inside && !!hit && !hit.closest('.tour-card') && (el.contains(hit) || hit.contains(el));
      }, target).catch((e) => { throw Error(`${name}, "${title}": ${target} cannot be pressed (${e.message.split('\n')[0]})`); });
      // twice: right after a step the page may still be moving
      if (target) { await pressable(); await page.waitForTimeout(500); await pressable(); }
      if (process.env.SHOTS) { await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-${String(++shots).padStart(2, '0')}.png`) }); }
    };
    const press = (target: string) => page.locator(`[data-tour="${target}"]:visible`).first().click();
    const say = (button: string) => card.getByRole('button', { name: button, exact: true }).click();

    await page.goto(s.appOrigin);
    // In the room the greeting is simply there; where it would cover something it waits as a round button.
    const genie = page.getByRole('button', { name: 'Need a hand?' });
    await genie.or(card).first().waitFor(); if (await genie.isVisible()) await genie.click();
    await step('Hi! I’m Genie.');
    await say('Yes, show me!');
    await step('Let’s make a game!', 'create'); await press('create');
    await step('Give it a name', 'name'); await page.getByLabel('Game name').fill('Sheep land'); await say('I named it!');
    await step('Ready?', 'make'); await press('make');
    await step('This is YOUR world!', 'game'); await say('I walked around!');
    await step('Now let’s change it', 'more');
    // a reload in the middle goes on where it was, and leaving the game offers the way back
    await page.reload(); await step('Now let’s change it', 'more');
    const studio = page.url();
    await page.goto(`${s.appOrigin}/docs`); await step('Oops, we walked away!'); await say('Take me back');
    await page.waitForURL(studio);
    await step('Now let’s change it', 'more');
    await page.locator('[data-tour-ready="true"]').waitFor(); await press('more');
    await step('Now let’s change it', 'edit'); await press('edit');
    await step('Put in a sheep!', 'sheep'); await press('sheep');
    await step('Go and see it', 'close'); await press('close');
    await step('Show it to everyone?', 'more'); await press('more');
    await step('Show it to everyone?', 'publish'); await press('publish');
    await step('The big moment!', 'go'); await press('go');
    await card.getByText('Beep boop!').waitFor();
    // Publication may use a real browser validator with a 90s server deadline.
    // Wait for the result, not for an arbitrary short UI interaction deadline.
    const publishStarted=Date.now();
    const reportQuality=async()=>page.evaluate(()=>{
      const q=document.querySelector<HTMLElement>('[data-tour-release]');
      return {state:q?.dataset.tourRelease??'', quality:(q?.innerText??'').slice(0,1200),card:(document.querySelector<HTMLElement>('.tour-card')?.innerText??'').slice(0,500)};
    });
    const publishHeading=card.getByRole('heading',{name:'Tell your friends!',exact:true});
    let result='running';
    for(let i=0;i<10;i++){
      try{await publishHeading.waitFor({timeout:10_000});result='passed';break;}
      catch(e){
        if(!(e instanceof Error)||e.name!=='TimeoutError')throw e;
        const state=await reportQuality();t.diagnostic(JSON.stringify({name,seconds:Math.round((Date.now()-publishStarted)/1000),...state}));
        if(state.state==='failed'){if(process.env.SHOTS)await page.screenshot({path:path.join(process.env.SHOTS,name+'-publish-failed.png')});throw Error(name+' real publication failed: '+state.quality);}
      }
    }
    assert.equal(result,'passed',name+' real publication exceeded validator deadline: '+JSON.stringify(await reportQuality()));
    t.diagnostic(name+' publication completed in '+Math.round((Date.now()-publishStarted)/1000)+'s');
    await step('Tell your friends!', 'share'); await say('All done!');
    await step('Hooray! You made a game!');
    await say('Keep building');
    await card.waitFor({ state: 'detached' });
    // answered once: it does not come back by itself, but it does when asked
    await page.goto(`${s.appOrigin}/#site`); await page.locator('#landing-title').waitFor(); await page.waitForTimeout(600);
    assert.equal(await card.count(), 0);
    await page.getByRole('button', { name: 'New here? Show me how' }).click();
    await step('Let’s make a game!', 'create'); await say('Stop the tour');
    await card.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  }));
});
