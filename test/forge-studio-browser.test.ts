// The Forge in a real browser: everything from words to a test world, with a stand-in genie and no paid calls.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cleanRecipe } from '../engine/forge.js';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { WOLF } from './forge-models.ts';

const shots = process.env.FORGE_SHOTS;
test('the Forge makes, changes, paints, rigs, animates, saves and tests a model', { timeout: 240_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('web not built (npm run build)');
  const old = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-forge-')); process.env.DATA_DIR = dir;
  const asked: { task: string; o: any }[] = [];
  const forge = async (_: string, task: string, o: any) => {
    asked.push({ task, o });
    if (task === 'sculpt') return { recipe: cleanRecipe({ ...WOLF, triangles: o.triangles }), note: 'A wolf' };
    if (task === 'adjust') { const r = structuredClone(o.recipe); r.materials[Object.keys(r.materials)[0]!].color = '#aa3322'; return { recipe: r, note: 'Redder' }; }
    return { motion: { name: 'howl', seconds: 1.2, loop: false, grounded: true, keys: [{ at: 0, turns: {} }, { at: 0.6, turns: { neck: [-40, 0, 0], head: [-30, 0, 0] } }, { at: 1.2, turns: {} }] } };
  };
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => ({ genieMode: () => 'api', drawPicture: async () => { throw new Error('no'); }, forge, async grantWish() { throw new Error('no'); } }) as any, maker: { meshyKey: '', tripoKey: '', elevenKey: '', blender: null } });
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  t.after(async () => { await browser.close(); await s.close(); if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old; await rm(dir, { recursive: true, force: true }).catch(() => {}); });
  const call = async (route: string, token?: string, method = 'GET', body?: unknown) => (await fetch(s.appOrigin + route, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })).json() as Promise<any>;
  const guest = await call('/api/guest', undefined, 'POST', { name: 'Smith' }), game = await call('/api/games', guest.token, 'POST', { title: 'Den', template: 'blank' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); }, { origin: s.appOrigin, session: { mode: 'guest', token: guest.token, user: guest.user } });
  await context.route('**/*', (r) => (['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort()));
  const page = await context.newPage(); page.setDefaultTimeout(8_000); const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
  const shot = async (n: string) => { if (shots) await page.screenshot({ path: path.join(shots, `forge-${n}.png`) }); }, started = Date.now(), say = (m: string) => console.log(`[forge +${Math.round((Date.now() - started) / 1000)}s] ${m}`);
  const stat = async (k: string) => page.locator('.forge-stats div', { hasText: k }).first().locator('dd').innerText(), num = async (k: string) => Number((await stat(k)).replace(/[^\d.]/g, '')), idle = () => page.locator('.forge-spin').waitFor({ state: 'detached', timeout: 90_000 }), tab = (n: string) => page.locator('.forge-side nav').getByRole('button', { name: n, exact: true }).click(), panel = page.locator('.forge-panel');
  const good = async () => { await idle(); const bad = page.locator('.forge-note.bad'); if (await bad.count()) assert.fail(await bad.innerText()); };

  await page.goto(`${s.appOrigin}/forge?game=${game.id}`); await page.getByPlaceholder(/dwarven battle axe/).fill('A grey wolf with a thick winter coat'); await shot('1-start');
  await panel.getByRole('button', { name: 'Low', exact: true }).click(); await panel.getByLabel('Put it in the game I picked').check();
  await panel.getByRole('button', { name: /ULTIMATE CREATE/ }).click(); await page.locator('.forge-steps li[data-state=working]').first().waitFor(); for (let i = 0; i < 30 && await page.locator('.forge-spin').count(); i++) { await page.waitForTimeout(2000); say(await page.locator('.forge-steps li[data-state=working]').allInnerTexts().then((x) => x.join())); } await shot('2-created'); await good();
  const steps = await page.locator('.forge-steps li').evaluateAll((l) => l.map((x) => `${(x as HTMLElement).dataset.state} ${x.textContent}`)); say(steps.join(' | ')); await shot('2-created');
  assert.ok(!steps.some((x) => /^(failed|waiting|working)/.test(x))); const low = await num('Triangles'); assert.ok(low > 500 && low <= 5000, `${low}`); assert.ok(await num('Bones') > 15);
  const { code, version } = await call(`/api/games/${game.id}/code`, guest.token); assert.match(code, /addon_forge_/); assert.match(code, /world\.forgeEntity/); assert.ok(version > game.draft); assert.equal((await call('/api/assets', guest.token)).assets.length, 1);

  await panel.getByPlaceholder(/shoulders 20 percent/).fill('Make its fur red'); await panel.getByRole('button', { name: 'Change it' }).click(); await good(); assert.equal(asked.at(-1)!.task, 'adjust'); say('changed in words'); await shot('3-changed');

  await tab('Shape'); await page.locator('.forge-outline .forge-part').first().click(); const before = await num('Triangles'); await panel.getByRole('button', { name: 'Subdivide all' }).click(); await good(); assert.ok(await num('Triangles') > before); await page.getByRole('button', { name: 'Undo' }).click(); assert.equal(await num('Triangles'), before);
  await panel.getByRole('button', { name: 'Face', exact: true }).click(); await panel.getByRole('button', { name: 'All', exact: true }).click(); await shot('4-shape'); await panel.getByRole('button', { name: 'Object', exact: true }).click(); say('shape edited and undone');
  await panel.locator('summary', { hasText: 'Modifiers' }).click(); await panel.getByRole('button', { name: '+ Fewer triangles' }).click(); await page.waitForFunction((b) => Number(document.querySelector('.forge-stats dd')!.textContent!.replace(/\D/g, '')) < b, before); await panel.getByRole('button', { name: 'Remove Fewer triangles' }).click(); await page.waitForFunction((b) => Number(document.querySelector('.forge-stats dd')!.textContent!.replace(/\D/g, '')) === b, before); say('modifier on and off');

  await tab('Paint'); await panel.getByRole('button', { name: 'leather' }).click(); await panel.getByLabel('Scratches').fill('0.8'); await panel.getByRole('button', { name: 'Paint this part' }).click(); await good(); assert.ok(await num('Textures') >= 3); await shot('5-paint'); say('painted');
  await tab('Rig'); await panel.locator('.forge-joints').getByRole('button', { name: 'neck', exact: true }).click(); await panel.getByRole('button', { name: 'Show neck' }).click(); await panel.getByRole('button', { name: 'Bend every joint to its limits' }).click(); await good(); await panel.locator('.forge-good, .forge-faults').first().waitFor(); await shot('6-rig'); say('rig tested');
  await tab('Animate'); await panel.getByPlaceholder(/rears up/).fill('It howls'); await panel.getByRole('button', { name: 'Animate it' }).click(); await good(); await page.locator('.forge-clips li[data-on=true]', { hasText: 'howl' }).waitFor(); await page.locator('.forge-time').getByRole('button', { name: 'Pause' }).click(); await panel.getByRole('button', { name: 'Look for faults' }).click(); await good(); await shot('7-animate');
  const clips = await page.locator('.forge-clips li').count(); await panel.getByRole('button', { name: 'Menu for howl' }).click(); assert.deepEqual(await panel.locator('.forge-menu button').allInnerTexts(), ['Play', 'Edit', 'Duplicate', 'Regenerate', 'Rename', 'Export', 'Delete']); await panel.locator('.forge-menu').getByRole('button', { name: 'Duplicate' }).click(); assert.equal(await page.locator('.forge-clips li').count(), clips + 1); say('animated');
  await tab('Behave'); await panel.getByRole('button', { name: 'Try it here' }).click(); await panel.getByLabel('Speed', { exact: true }).fill('6'); await panel.locator('strong[role=status]', { hasText: 'run' }).waitFor(); await panel.getByLabel('Speed', { exact: true }).fill('0'); await panel.locator('strong[role=status]', { hasText: 'idle' }).waitFor(); await panel.getByRole('button', { name: 'Stop trying' }).click(); say('states follow the facts');

  await panel.getByRole('button', { name: /TEST IN WORLD/ }).click(); const trial = page.locator('.forge-trial'); await trial.waitFor({ timeout: 60_000 }); let frame = page.frames().find((f) => f !== page.mainFrame());
  for (let i = 0; i < 60 && !(frame && await frame.locator('canvas').count().catch(() => 0)); i++) { await page.waitForTimeout(500); frame = page.frames().filter((f) => f !== page.mainFrame()).at(-1); } await page.waitForTimeout(6000); await shot('8-world'); assert.equal(await trial.locator('.notice').count(), 0, await trial.innerText());
  assert.equal((await call('/api/games?mine=1', guest.token)).length, 2); await trial.getByRole('button', { name: 'Close the test' }).click(); await page.waitForTimeout(1500);
  assert.deepEqual((await call('/api/games?mine=1', guest.token)).map((g: any) => g.id), [game.id], 'the test world is gone'); assert.equal((await call(`/api/games/${game.id}/code`, guest.token)).version, version, 'the real game was not touched'); assert.equal((await call('/api/assets', guest.token)).assets.length, 1); say('tested in a world that is gone again');

  await page.getByRole('button', { name: 'Save', exact: true }).click(); await good(); assert.equal((await call('/api/assets', guest.token)).assets.length, 2); const bones = await num('Bones'), tri = await num('Triangles'), all = await page.locator('.forge-outline li').allInnerTexts();
  await tab('Create'); await page.locator('.forge-panel summary', { hasText: 'Open a model' }).click(); const id = (await call('/api/assets', guest.token)).assets[0].id; await panel.getByLabel('Open from library').selectOption(id); await good(); assert.equal(await num('Bones'), bones); assert.equal(await num('Triangles'), tri); assert.deepEqual(await page.locator('.forge-outline li').allInnerTexts(), all, 'every part keeps its name'); await tab('Animate'); assert.equal(await page.locator('.forge-clips li').count(), clips + 1); await shot('9-reopened'); say('a saved model opens whole');
  // Undo takes back the colour alone, and the model waits while another page of the site is open.
  const parts = () => page.locator('.forge-outline li').count(), colour = panel.getByLabel('Colour', { exact: true }), pick = async () => { await tab('Paint'); await page.locator('.forge-outline .forge-part').first().click(); }, undo = () => page.getByRole('button', { name: 'Undo' }).click(), nav = (n: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: n }).click();
  await pick(); const was = await colour.inputValue(), count = await parts(); await colour.fill('#ff0000'); await colour.fill('#00ff00'); await undo();
  assert.equal(await colour.inputValue(), was); assert.equal(await parts(), count); assert.equal(await num('Triangles'), tri, 'the model is still there'); await colour.fill('#0000ff'); say('one colour change undone');
  await nav('Docs'); await page.locator('.forge').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), true, 'closing the tab still asks');
  await nav('Forge'); await page.locator('.forge-note', { hasText: 'Your unsaved model is still here.' }).waitFor();
  assert.equal(await parts(), count); assert.equal(await num('Triangles'), tri); await pick(); assert.equal(await colour.inputValue(), '#0000ff'); await shot('10-back'); await undo(); assert.equal(await colour.inputValue(), was, 'undo steps came along');
  await page.getByRole('button', { name: 'Start new' }).click(); assert.equal(await parts(), 0); await undo(); assert.equal(await parts(), count); say('the model waited');
  assert.deepEqual(errors, []);
});
