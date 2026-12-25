// What breaks for players reaches the people who build the game, and nobody else. Real loopback server,
// a stand-in genie, temporary data: no model, wallet or outside service.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Browser } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers, type ServerOptions } from '../server/app.ts';

const options: ServerOptions = {
  port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', live: null, proxySecret: '', gamesRepo: null,
  chain: { networks: [], sponsor: false }, maker: { paidPerUser: 0, paidPerDay: 0, blender: null },
  loadGenie: async () => null, trustProxy: true, writesPerMinute: 10_000, guestsPerMinute: 10_000, readsPerMinute: 10_000,
};
let dir: string;
let old: string | undefined;
let s: Awaited<ReturnType<typeof startServers>>;
before(async () => {
  old = process.env.DATA_DIR;
  dir = await mkdtemp(path.join(tmpdir(), 'problems-'));
  process.env.DATA_DIR = dir;
  s = await startServers(options);
});
after(async () => {
  await s?.close();
  if (old === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = old;
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

let address = 0;
/** Each request comes from an address of its own unless one is given. */
async function ask(route: string, o: { token?: string; method?: string; body?: unknown; from?: string } = {}) {
  const r = await fetch(`${s.appOrigin}/api/${route}`, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers: { 'x-forwarded-for': o.from ?? `10.0.${++address >> 8}.${address & 255}`, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
    signal: AbortSignal.timeout(20_000),
  });
  return { status: r.status, data: await r.json() as any };
}
async function ok(route: string, o: Parameters<typeof ask>[1] = {}) {
  const r = await ask(route, o);
  assert.ok(r.status < 300, `${route} ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
const guest = async (name: string) => (await ok('guest', { body: { name } })) as { token: string; user: { id: string; name: string } };
async function makeGame(token: string, publish = true) {
  const game = await ok('games', { token, body: { title: 'Lantern world', template: 'blank' } });
  if (publish) await ok(`games/${game.id}/publish`, { token, body: {} });
  return game.id as string;
}
const report = (id: string, version: unknown, message: unknown, from?: string) => ok(`games/${id}/problems`, { body: { version, message }, from });
const list = (id: string, token: string) => ok(`games/${id}/problems`, { token });
const file = (id: string) => path.join(dir, 'player-problems', `${id}.json`);
const messages = (data: any) => data.problems.map((p: any) => [p.message, p.count]);

test('a guest reports, only for the published version, cleaned and capped', async () => {
  const owner = await guest('Owner'), id = await makeGame(owner.token, false);
  // not published: a stranger cannot even see it, and the owner's own report is not kept
  assert.equal((await ask(`games/${id}/problems`, { body: { version: 1, message: 'draft' } })).status, 404);
  await ok(`games/${id}/problems`, { token: owner.token, body: { version: 1, message: 'draft' } });
  await ok(`games/${id}/publish`, { token: owner.token, body: {} });
  assert.deepEqual(await report(id, 2, 'another version'), {});
  for (const bad of [['draft', 'x'], ['1', 'x'], [1, ''], [1, ' \n\u202e '], [1, 7], [1, null]]) assert.deepEqual(await report(id, bad[0], bad[1]), {});
  assert.deepEqual(await list(id, owner.token), { version: 1, problems: [], others: 0, canFix: false });

  await report(id, 1, '  boom\r\n\tat \u202eevil\u2066 \u200fplace\u2028now\u0007 ');
  await report(id, 1, 'boom at evil place now');
  assert.deepEqual(messages(await list(id, owner.token)), [['boom at evil place now', 2]]);
  await report(id, 1, 'x'.repeat(299) + '\u{1F9DE} tail');
  assert.equal((await list(id, owner.token)).problems[1].message, 'x'.repeat(299), 'cut at 300, never through a character');
  assert.equal((await ask(`games/${id}/problems`, { body: { version: 1, message: 'y'.repeat(5000) } })).status, 413);
  for (const word of ['c', 'd', 'e', 'f', 'g', 'f']) await report(id, 1, word);
  const full = await list(id, owner.token);
  assert.deepEqual([full.problems.length, full.others], [5, 3]);
  assert.ok(full.problems.every((p: any) => p.first <= p.last && Object.keys(p).join() === 'message,count,first,last'), 'no player, address or stack');
});

test('one address is limited for each game, and a flood cannot grow the file', async () => {
  const owner = await guest('Owner'), id = await makeGame(owner.token), other = await makeGame(owner.token);
  for (let i = 0; i < 60; i++) assert.deepEqual(await report(id, 1, `error ${i}`, '192.0.2.1'), {});
  const got = await list(id, owner.token);
  assert.deepEqual([got.problems.length, got.others], [5, 5], 'ten an hour');
  await report(other, 1, 'still heard', '192.0.2.1');
  assert.equal((await list(other, owner.token)).problems.length, 1, 'the limit is for each game');
  await report(id, 1, 'error 0', '192.0.2.2');
  assert.equal((await list(id, owner.token)).problems[0].count, 2);
  assert.ok((await stat(file(id))).size < 2000);
  assert.ok(!existsSync(path.join(dir, 'games', id, 'player-problems.json')), 'not in the folder that goes to git');
});

test('only builders read and clear; strangers and public lists see nothing', async () => {
  const owner = await guest('Owner'), stranger = await guest('Stranger'), builder = await guest('Builder');
  const id = await makeGame(owner.token);
  await report(id, 1, 'secret words');
  for (const method of ['GET', 'DELETE']) {
    assert.equal((await ask(`games/${id}/problems`, { method })).status, 401);
    assert.equal((await ask(`games/${id}/problems`, { method, token: stranger.token })).status, 403);
  }
  const mine = await ok('games?mine=1', { token: owner.token });
  assert.equal(mine.find((g: any) => g.id === id).problems, 1);
  for (const seen of [await ok('games'), await ok(`games/${id}`), await ok(`games/${id}`, { token: stranger.token }), await ok('games?mine=1', { token: stranger.token })])
    assert.doesNotMatch(JSON.stringify(seen), /secret words|"problems"/);

  const { invite } = await ok(`games/${id}/builders/invite`, { token: owner.token, method: 'POST' });
  await ok(`games/${id}/builders`, { token: builder.token, body: { invite } });
  assert.deepEqual(messages(await list(id, builder.token)), [['secret words', 1]]);
  await ok(`games/${id}/problems`, { token: builder.token, method: 'DELETE' });
  assert.deepEqual((await list(id, owner.token)).problems, []);
  assert.equal((await ok('games?mine=1', { token: owner.token })).find((g: any) => g.id === id).problems, undefined);
});

test('a new release starts empty, unpublishing hides, a restart keeps, a broken file reads empty', async () => {
  const owner = await guest('Owner'), id = await makeGame(owner.token);
  const code = (await ok(`games/${id}/code`, { token: owner.token })).code;
  await report(id, 1, 'old fault');
  await ok(`games/${id}/publish`, { token: owner.token, body: {} }); // the same version again
  assert.equal((await list(id, owner.token)).problems.length, 1);
  await ok(`games/${id}/unpublish`, { token: owner.token, method: 'POST' });
  assert.deepEqual((await list(id, owner.token)).problems, []);
  await ok(`games/${id}/code`, { token: owner.token, method: 'PUT', body: { base: 1, code: code + '\n// two' } });
  await ok(`games/${id}/publish`, { token: owner.token, body: {} });
  assert.deepEqual(await list(id, owner.token), { version: 2, problems: [], others: 0, canFix: false });
  await ok(`games/${id}/publish`, { token: owner.token, body: { version: 1 } });
  assert.deepEqual((await list(id, owner.token)).problems, [], 'going back does not bring old reports up again');

  await report(id, 1, 'kept');
  await report(id, 1, 'kept'); // a repeat waits to be written, and closing writes it
  await s.close();
  s = await startServers(options);
  assert.deepEqual(messages(await list(id, owner.token)), [['kept', 2]]);

  for (const broken of ['{"version":1,', 'null', '{"version":1,"others":0,"problems":[null]}']) {
    await writeFile(file(id), broken);
    assert.deepEqual((await list(id, owner.token)).problems, []);
    assert.equal((await ask('games?mine=1', { token: owner.token })).status, 200);
  }
  await report(id, 1, 'fresh');
  assert.equal(JSON.parse(await readFile(file(id), 'utf8')).problems[0].message, 'fresh');
});

test('all reports together are limited too', async () => {
  await s.close();
  s = await startServers(options); // fresh counters
  const owner = await guest('Owner'), id = await makeGame(owner.token);
  for (let i = 0; i < 610; i += 10) await Promise.all(Array.from({ length: 10 }, () => report(id, 1, 'again')));
  assert.equal((await list(id, owner.token)).problems[0].count, 600);
});

const built = existsSync(path.resolve(import.meta.dirname, '..', 'web', 'dist', 'index.html'));
describe('in the browser', { skip: built ? false : 'web app not built (npm run build)' }, () => {
  test('a game that breaks for a guest tells its owner, and one press readies the fix without a wish', { timeout: 180_000 }, async (t) => {
    let browser: Browser;
    try { browser = await launchChrome({ timeout: 30_000, args: ['--enable-unsafe-swiftshader', '--mute-audio'] }); }
    catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser could not launch'); }
    await s.close();
    s = await startServers({ ...options, loadGenie: async () => ({ genieMode: () => 'api', async grantWish() { throw new Error('No wish may be made'); } }) });
    t.after(() => browser.close());
    const owner = await guest('Maker'), player = await guest('Visitor'), id = await makeGame(owner.token, false);
    const code = "let t = 0;\nexport default { title: 'Lantern world', setup() {}, update(world, dt) { t += dt; if (t > 1) throw new Error('the lantern broke at /game.js?k=door-pass'); } };";
    await ok(`games/${id}/code`, { token: owner.token, method: 'PUT', body: { base: 1, code } });
    await ok(`games/${id}/publish`, { token: owner.token, body: {} });
    const open = async (who: typeof owner) => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
      await context.addInitScript(NO_POINTER_LOCK);
      await context.addInitScript(({ origin, session }) => { if (location.origin === origin) localStorage.setItem('genie.session', JSON.stringify(session)); },
        { origin: s.appOrigin, session: { mode: 'guest', token: who.token, user: who.user } });
      await context.route('**/*', (r) => ['127.0.0.1', 'localhost'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      return page;
    };
    const playing = await open(player);
    const sent: { body: unknown; authorization?: string }[] = [];
    playing.on('request', (r) => { if (r.url().endsWith('/problems')) sent.push({ body: r.postDataJSON(), authorization: r.headers().authorization }); });
    await playing.goto(`${s.appOrigin}/p/${id}`);
    let got = { problems: [] as { message: string }[] };
    for (let i = 0; i < 120 && !got.problems.length; i++) { await playing.waitForTimeout(250); got = await list(id, owner.token); }
    assert.match(got.problems[0]?.message ?? '', /the lantern broke/);
    assert.doesNotMatch(got.problems[0]!.message, /door-pass/, 'a pass in an address is never sent');
    await playing.waitForTimeout(1000); // it goes on throwing every frame
    await playing.close();
    assert.ok(sent.length >= 1 && sent.length <= 3, `${sent.length} reports`);
    assert.deepEqual(Object.keys(sent[0]!.body as object).sort(), ['message', 'version']);
    assert.equal(sent[0]!.authorization, undefined, 'nothing says who played');

    const page = await open(owner);
    const wishes: string[] = [];
    page.on('request', (r) => { if (r.method() !== 'GET' && /\/(wish|plan|grant)/.test(new URL(r.url()).pathname)) wishes.push(r.url()); });
    await page.goto(`${s.appOrigin}/games`);
    await page.getByRole('link', { name: 'Players had a problem' }).click();
    await page.waitForURL(`**/g/${id}?view=test`);
    // the link opens the Test panel by itself
    const section = page.getByRole('region', { name: 'Problems players had' });
    await section.getByRole('heading', { name: 'Problems players had in v2' }).waitFor();
    await section.getByText('the lantern broke', { exact: false }).first().waitFor();
    await section.getByText(/^Reported (once|\d+ times), last just now$/).first().waitFor();
    if (process.env.SHOT) await section.screenshot({ path: process.env.SHOT });
    await section.getByRole('button', { name: 'Ask the genie to fix it' }).click();
    assert.equal(await page.getByLabel('Your wish').inputValue(), 'Fix the problem I attached without changing anything else.');
    assert.match((await page.locator('.creator-chips').getByRole('button', { name: 'Remove the error from this wish' }).getAttribute('title'))!, /the lantern broke/);
    assert.deepEqual(wishes, [], 'nothing is sent by itself');
    await section.getByRole('button', { name: 'Clear the list' }).click();
    await section.waitFor({ state: 'detached' });
  });
});
