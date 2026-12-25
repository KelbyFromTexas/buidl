// Coming back to the Forge: a model still being made is shown, a finished one can be opened, and nothing is made twice.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AssetJob, Make } from '../web/src/api.ts';
import { ago, MOST, recall, remember, runner, see, whatToShow, type Mine } from '../web/src/forge/running.ts';
import { cleanRecipe } from '../engine/forge.js';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { WOLF } from './forge-models.ts';

const NOW = 10_000_000;
const job = (id: string, kind: Make, status: AssetJob['status']): AssetJob => ({ id, kind, status, name: id, note: 'note', at: NOW - 60_000, assets: [] });
const mine = (id: string, at = NOW - 60_000): Mine => ({ id, at, name: id });
const what = (kind: Make, status: AssetJob['status']) => whatToShow([job('a', kind, status)], [mine('a')], [], NOW).map((c) => c.what);

test('every status and kind has its card', () => {
  for (const kind of ['sculpt', 'model', 'concept', 'texture', 'rig', 'adjust', 'motion'] as const) {
    assert.deepEqual(what(kind, 'working'), ['working']);
    assert.deepEqual(what(kind, 'failed'), ['failed']);
    assert.deepEqual(what(kind, 'done'), [kind === 'adjust' || kind === 'motion' ? 'gone' : kind === 'concept' ? 'library' : 'open']);
  }
  assert.deepEqual(what('voice', 'done'), []);
});

test('only jobs started here and not shown yet, and one that vanished within the hour', () => {
  const jobs = [job('a', 'sculpt', 'done'), job('studio', 'model', 'working'), job('b', 'sculpt', 'done')];
  assert.deepEqual(whatToShow(jobs, [mine('a'), mine('b')], ['b'], NOW).map((c) => c.id), ['a']);
  assert.deepEqual(whatToShow([], [mine('a')], [], NOW).map((c) => c.what), ['lost']);
  assert.deepEqual(whatToShow([], [mine('old', NOW - 3_700_000)], [], NOW), [], 'the server no longer keeps it');
  assert.deepEqual(whatToShow([], [mine('new', NOW + 1)], [], NOW), [], 'started after the list was asked for');
  assert.deepEqual(whatToShow([], [mine('a')], ['a'], NOW), []);
  assert.deepEqual(whatToShow(jobs, null, [], NOW).map((c) => [c.id, c.what]), [['studio', 'working']], 'storage blocked: work in progress only');
  assert.equal(ago(NOW - 130_000, NOW), '2 minutes ago');
});

function disk(blocked = false) {
  const kept = new Map<string, string>();
  return () => { if (blocked) throw new Error('blocked'); return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }; };
}

test('what was started and shown is kept for each account, at most 50', () => {
  const store = disk();
  for (let i = 0; i < MOST + 5; i++) { remember('ann', mine(`j${i}`), store); see('ann', `j${i}`, store); }
  const m = recall('ann', store)!;
  assert.equal(m.mine.length, 50); assert.equal(m.seen.length, 50);
  assert.equal(m.mine[0]!.id, 'j5'); assert.equal(m.seen.at(-1), 'j54');
  assert.deepEqual(recall('bob', store), { mine: [], seen: [] });
  assert.equal(recall('ann', disk(true)), null);
  remember('ann', mine('x'), disk(true)); see('ann', 'x', disk(true));
});

test('one task at a time, shown to whatever page is open, and never to another account', () => {
  const r = runner(), got: unknown[] = [], page = (n: string) => ({ opened: () => got.push(`${n} opened`), ended: (end: unknown, elsewhere: boolean) => got.push([n, end, elsewhere]), drew: () => got.push(`${n} drew`) });
  r.account('ann');
  const leave = r.attach(page('first')), task = r.start('Making the model')!;
  task.say('Shaping', 0.5);
  leave(); r.attach(page('second'));
  assert.deepEqual(r.get(), { name: 'Making the model', note: 'Shaping', share: 0.5 });
  assert.equal(r.start('Another'), null);
  r.stop(); assert.equal(task.stopped(), true);
  r.opened({}); r.drew({}, (s) => s); task.end({ text: 'Ready' });
  assert.equal(r.get(), null);
  assert.deepEqual(got, ['second opened', 'second drew', ['second', { text: 'Ready' }, true]]);

  const old = r.start('Making the model')!;
  r.follow('j', true); r.account(null);
  assert.equal(r.get(), null); assert.equal(r.following('j'), false); assert.equal(old.stopped(), true);
  r.account('bob');
  const next = r.start('Saving')!;
  got.length = 0; old.say('late'); old.end({ text: 'late' });
  assert.equal(r.get()!.note, 'Saving'); assert.deepEqual(got, []);
  next.end(null);
  r.account(null); r.start('Opening'); r.account('cat');
  assert.equal(r.get()!.name, 'Opening', 'work from before signing in comes along');
});

test('in a browser, a model is found again after leaving and after a reload', { timeout: 180_000 }, async (t) => {
  if (!existsSync(path.resolve(import.meta.dirname, '../web/dist/index.html'))) return t.skip('web not built (npm run build)');
  const old = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-return-')); process.env.DATA_DIR = dir;
  let asked = 0, finish = () => {};
  const forge = async (_: string, __: string, o: any) => { asked++; await new Promise<void>((ok) => { finish = ok; }); return { recipe: cleanRecipe({ ...WOLF, triangles: o.triangles }), note: 'A wolf' }; };
  const s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', loadGenie: async () => ({ genieMode: () => 'api', drawPicture: async () => { throw new Error('no'); }, forge, async grantWish() { throw new Error('no'); } }) as any, maker: { meshyKey: '', tripoKey: '', elevenKey: '', blender: null } });
  const browser = await launchChrome({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  t.after(async () => { finish(); await browser.close(); await s.close(); if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old; await rm(dir, { recursive: true, force: true }).catch(() => {}); });
  const guest = await (await fetch(`${s.appOrigin}/api/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Smith' }) })).json() as any;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); }, { origin: s.appOrigin, session: { mode: 'guest', token: guest.token, user: guest.user } });
  await context.route('**/*', (r) => (['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort()));
  const page = await context.newPage(); page.setDefaultTimeout(20_000); const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  const only = page.getByRole('button', { name: 'Only the model' }), meshes = page.locator('.forge-outline li'), card = page.locator('.forge-card');
  const make = async (words: string) => { await page.getByPlaceholder(/dwarven battle axe/).fill(words); await only.click(); await page.locator('.forge-spin').waitFor(); };
  const nav = (n: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: n }).click();
  const away = async () => { await nav('Docs'); await page.locator('.forge').waitFor({ state: 'detached' }); await nav('Forge'); };

  await page.goto(`${s.appOrigin}/forge`); await make('A grey wolf');
  await away(); await page.locator('.forge-note', { hasText: 'modelling' }).waitFor(); await page.locator('.forge-spin').waitFor();
  await page.getByPlaceholder(/dwarven battle axe/).fill('Another'); assert.equal(await only.isDisabled(), true); assert.equal(await card.count(), 0);
  finish(); await meshes.first().waitFor(); await page.locator('.forge-note', { hasText: 'A wolf' }).waitFor(); assert.equal(asked, 1);
  const parts = await meshes.count();
  await page.reload(); await only.waitFor(); await page.waitForTimeout(1500); assert.equal(await card.count(), 0, 'a result already used is not offered again');

  await make('A second wolf'); await page.waitForTimeout(500); await page.reload();
  await card.filter({ hasText: 'Still making: A second wolf' }).waitFor(); await page.getByPlaceholder(/dwarven battle axe/).fill('Another');
  assert.equal(await only.isDisabled(), true); await page.getByText('one thing is made at a time').first().waitFor();
  finish(); await card.filter({ hasText: 'Ready: A second wolf' }).waitFor();
  assert.equal(await meshes.count(), 0, 'nothing opens by itself'); assert.equal(await only.isDisabled(), false);
  // over unsaved work it asks first
  await page.locator('.forge-panel').getByRole('button', { name: '+ box' }).click(); await meshes.first().waitFor();
  await card.getByRole('button', { name: 'Open it' }).click(); const ask = page.getByRole('dialog', { name: 'Open the new model' });
  assert.equal(await ask.getByRole('button', { name: 'Keep my model' }).evaluate((b) => b === document.activeElement), true);
  await ask.getByRole('button', { name: 'Keep my model' }).click(); assert.equal(await meshes.count(), 1);
  await card.getByRole('button', { name: 'Open it' }).click(); await ask.getByRole('button', { name: 'Open it' }).click();
  await card.waitFor({ state: 'detached' }); assert.equal(await meshes.count(), parts); assert.equal(asked, 2, 'coming back asks for nothing to be made');
  assert.deepEqual(errors, []);
});
