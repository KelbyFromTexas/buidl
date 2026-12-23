// A game's budget: money is held, charged once, never below zero, and only the owner can see or change it.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { meter } from '../genie/metrics.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { openLedger } from '../server/ledger.ts';
import type { GenieModule } from '../server/wish.ts';
import { png } from './glb.ts';

const root = path.resolve(import.meta.dirname, '..');
const site = existsSync(path.join(root, 'web', 'dist', 'index.html'));
let tmp: string, s: Awaited<ReturnType<typeof startServers>>, meshy: ReturnType<typeof createServer>;
let answer: 'ok' | 'no' | 'fails' = 'ok';
let go: (() => void) | null = null;
const genie = {
  genieMode: () => 'api',
  async grantWish({ wish, code, purse, signal }: any) {
    purse?.spend(0.03);
    if (wish.startsWith('fail')) throw new Error('did not work');
    if (wish.startsWith('slow')) await new Promise<void>((ok, no) => { go = ok; signal.addEventListener('abort', () => no(signal.reason)); });
    return { code: `${code}\n// ${wish}`, summary: 'done' };
  },
  plan: async (_: string, __: unknown, purse: any) => { purse?.spend(0.001); return ['one', 'two']; },
  drawPicture: async (_: string, __: string, ___: unknown, purse: any) => { purse?.spend(0.002); return png(8, 8); },
} as unknown as GenieModule;

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'ledger-test-'));
  process.env.DATA_DIR = tmp;
  delete process.env.TEMPLATES_DIR;
  meshy = createServer((req, res) => {
    req.resume();
    if (req.method === 'POST' && answer === 'no') { res.writeHead(400); return res.end('no'); }
    res.end(JSON.stringify(req.method === 'POST' ? { result: 'task-1' } : answer === 'fails' ? { status: 'FAILED' } : { status: 'SUCCEEDED', model_urls: { glb: 'http://127.0.0.1:1/gone.glb' } }));
  });
  await new Promise<void>((r) => meshy.listen(0, '127.0.0.1', r));
  s = await startServers({ port: 0, gamePort: 0, host: '127.0.0.1', privyAppId: '', privyKey: '', writesPerMinute: 10_000, guestsPerMinute: 1000, loadGenie: async () => genie,
    maker: { meshyKey: 'mk', meshyUrl: `http://127.0.0.1:${(meshy.address() as AddressInfo).port}`, pollMs: 5, paidPerUser: 50, paidPerDay: 100 } });
});
after(async () => { await s.close(); meshy.close(); await new Promise((r) => setTimeout(r, 50)); await rm(tmp, { recursive: true, force: true }); });

const api = async (p: string, token = '', body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
  const res = await fetch(`${s.appOrigin}/api/${p}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any; try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, text, json };
};
const guest = async () => (await api('guest', '', { name: 'x' })).json.token as string;
const until = async (ok: () => Promise<boolean> | boolean) => { for (let i = 0; i < 400; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('never happened'); };

test('money is held, charged once and never goes below zero', () => {
  const l = openLedger({ file: ':memory:', testCredits: true, markup: 1 });
  assert.equal(l.hold('g', 'wish', 'no budget'), null, 'a game without a budget is not billed');
  l.setRules('g', { on: true, dayLimit: '3', jobLimit: '1' });
  assert.throws(() => l.hold('g', 'wish', 'x'), /run out/);
  l.credit('g', '1.5', 'reference-1');
  l.credit('g', '1.5', 'reference-1'); // the same request again
  assert.throws(() => l.credit('g', '2', 'reference-1'), /another amount/);
  assert.equal(l.view('g').balance, '1.5');
  const a = l.hold('g', 'wish', 'first')!;
  const b = l.hold('g', 'wish', 'second')!; // only half a dollar is left to hold
  assert.deepEqual([l.view('g').held, l.view('g').free], ['1.5', '0']);
  assert.throws(() => l.hold('g', 'wish', 'third'), /run out/, 'held money cannot be promised twice');
  a.spend(0.25); a.spend(NaN); a.end(); a.end(); a.spend(5);
  assert.equal(l.view('g').balance, '1.25', 'charged once, and nothing after the end');
  assert.equal(b.empty(), false);
  b.spend(0.9); // the last call ran over
  assert.equal(b.empty(), true);
  b.end();
  assert.deepEqual([l.view('g').balance, l.view('g').held], ['0.75', '0'], 'never more than was held');
  l.close();
});

test('a game pays twice what its work costs, and both numbers are kept', () => {
  const file = path.join(tmp, 'twice.sqlite');
  const l = openLedger({ file, testCredits: true });
  l.setRules('g', { on: true, dayLimit: '5', jobLimit: '1' });
  l.credit('g', '5', 'reference-1');
  const a = l.hold('g', 'model', 'chest', 0.3)!;
  assert.equal(l.view('g').held, '0.6', 'enough is held for the doubled price');
  a.spend(0.3); a.spend(-0.05); a.end(); // it took less than expected
  assert.equal(l.view('g').balance, '4.5');
  const w = l.hold('g', 'wish', 'x')!; // one dollar at most: fifty cents of work
  w.spend(0.49); assert.equal(w.empty(), false);
  w.spend(0.01); assert.equal(w.empty(), true);
  w.end();
  assert.equal(l.view('g').balance, '3.5');
  l.close();
  const db = new DatabaseSync(file);
  assert.deepEqual(db.prepare('SELECT spent, cost FROM jobs ORDER BY at, spent').all().map((r) => ({ ...r })), [{ spent: 500_000, cost: 250_000 }, { spent: 1_000_000, cost: 500_000 }]);
  db.close();
  for (const markup of [0, 0.5, NaN, -2]) assert.throws(() => openLedger({ file: ':memory:', testCredits: true, markup }), /PRICE_MARKUP/);
});

test('limits for a day and for one job hold, and lines cannot be rewritten', () => {
  const file = path.join(tmp, 'own.sqlite');
  const l = openLedger({ file, testCredits: true, markup: 1 });
  l.setRules('g', { on: true, dayLimit: '1', jobLimit: '0.7' });
  l.credit('g', '10', 'reference-1');
  const a = l.hold('g', 'model', 'chest', 0.6)!; // a known price
  assert.throws(() => l.hold('g', 'model', 'second', 0.6), /today/);
  a.spend(0.7); a.spend(-0.1); a.end(); // settled lower than first billed, without a stray millionth
  assert.equal(l.view('g').usedToday, '0.6');
  l.setRules('g', { on: true, dayLimit: '1', jobLimit: '0.5' });
  assert.throws(() => l.hold('g', 'model', 'x', 0.6), /more than this game allows/);
  for (const bad of [{ dayLimit: '0', jobLimit: '1' }, { dayLimit: '1', jobLimit: '2' }, { dayLimit: '1e3', jobLimit: '1' }, { dayLimit: '-1', jobLimit: '1' }, { dayLimit: '5000', jobLimit: '1' }, {}]) assert.throws(() => l.setRules('g', bad));
  for (const bad of ['0', '-5', '1e9', '0.0000001', '991', null, {}]) assert.throws(() => l.credit('g', bad, 'reference-2'), `${bad}`);
  assert.throws(() => l.credit('g', '1', 'short'), /reference/);
  assert.equal(l.view('other').balance, '0', 'games are apart');
  l.credit('g', '1', 'reference-3', '=HYPERLINK("x")');
  assert.match(l.csv('g'), /"'=HYPERLINK\(""x""\)"/);

  // a crash in the middle of a job: what it had used is charged, the rest is free
  l.setRules('g', { on: true, dayLimit: '9', jobLimit: '2' });
  l.hold('g', 'wish', 'crashed')!.spend(0.1);
  l.close();
  const again = openLedger({ file, testCredits: false, markup: 1 });
  assert.deepEqual([again.view('g').balance, again.view('g').held], ['10.3', '0']);
  assert.match(again.view('g').lines[0]!.note, /cut off/);
  assert.throws(() => again.credit('g', '1', 'reference-4'), /switched off/);
  again.close();
  const db = new DatabaseSync(file);
  assert.throws(() => db.exec('UPDATE lines SET amount=1'), /never changed/);
  assert.throws(() => db.exec('DELETE FROM lines'), /never removed/);
  db.close();
});

test('the genie stops before a model call its budget cannot cover', async () => {
  let spent = 0;
  const m = meter({ spend: (d) => { spent += d; }, empty: () => spent > 0 });
  await m.time('model', async () => m.use({ output: 1000 }, 'claude-opus-5-6'));
  assert.equal(spent, 0.02);
  await assert.rejects(m.time('model', async () => assert.fail('must not be called')), /budget for one job/);
  assert.equal(await m.time('test', async () => 'testing is free'), 'testing is free');
});

test('wishes, plans and makings are paid by the game, and only its owner sees the books', async () => {
  const [ann, bob] = [await guest(), await guest()];
  const g = (await api('games', ann, { title: 'Till' })).json.id as string;
  const book = async () => (await api(`games/${g}/budget`, ann)).json;
  for (const [p, body, method] of [['budget', undefined, 'GET'], ['budget/csv', undefined, 'GET'], ['budget', { on: false, dayLimit: '1', jobLimit: '1' }, 'PUT'], ['budget/credits', { amount: '5', ref: 'reference-1' }, 'POST']] as const) {
    assert.ok([403, 404].includes((await api(`games/${g}/${p}`, bob, body, method)).status), p);
    assert.equal((await api(`games/${g}/${p}`, '', body, method)).status, 401, p);
  }
  assert.match((await api(`games/${g}/wish`, ann, { text: 'free' })).text, /"done"/);
  assert.equal((await book()).lines.length, 0);
  assert.equal((await api(`games/${g}/budget`, ann, { on: true, dayLimit: '5', jobLimit: '1' }, 'PUT')).status, 200);
  const poor = await api(`games/${g}/wish`, ann, { text: 'x' });
  assert.deepEqual([poor.status, /run out/.test(poor.json.error)], [402, true]);
  await api(`games/${g}/budget/credits`, ann, { amount: '2', ref: 'reference-1' });
  assert.match((await api(`games/${g}/wish`, ann, { text: 'a tree' })).text, /"done"/);
  assert.match((await api(`games/${g}/wish`, ann, { text: 'fail' })).text, /did not work/);
  assert.equal((await api(`games/${g}/plan`, ann, { text: 'big' })).status, 200);
  assert.equal((await book()).balance, '1.878', 'two wishes and a plan at twice their cost, the failed one too');

  // two at once cannot both have the money, and leaving gives the rest back
  const away = new AbortController();
  const slow = fetch(`${s.appOrigin}/api/games/${g}/wish`, { method: 'POST', headers: { authorization: `Bearer ${ann}` }, body: '{"text":"slow"}', signal: away.signal }).then((r) => r.text()).catch(() => '');
  await until(() => !!go);
  assert.equal((await book()).held, '1');
  assert.equal((await api(`games/${g}/wish`, ann, { text: 'again' })).status, 409);
  away.abort();
  await slow;
  await until(async () => (await book()).held === '0');
  assert.equal((await book()).balance, '1.818');

  // makings: a set price, shared over the requests; a plain no costs nothing
  const make = async (body: object, token = ann) => {
    const r = await api('assets/make', token, { game: g, ...body });
    if (r.status === 200) await until(async () => (await api('assets', token)).json.jobs.find((j: any) => j.id === r.json.id).status !== 'working');
    return r.status;
  };
  assert.ok([403, 404].includes(await make({ kind: 'picture', prompt: 'x' }, bob)), 'nobody spends another game\'s money');
  assert.equal(await make({ kind: 'picture', prompt: 'coin' }), 200);
  assert.equal((await book()).balance, '1.814');
  for (const [how, left] of [['no', '1.814'], ['fails', '1.814'], ['ok', '1.214']] as const) {
    answer = how;
    assert.equal(await make({ kind: 'model', prompt: 'chest' }), 200);
    assert.deepEqual([how, (await book()).balance, (await book()).held], [how, left, '0']);
  }
  const csv = await api(`games/${g}/budget/csv`, ann);
  assert.equal(csv.text.trim().split('\r\n').length, 1 + (await book()).lines.length);
  const total = (await book()).lines.reduce((n: number, l: any) => n + Number(l.amount), 0);
  assert.equal(total.toFixed(3), '1.214', 'the balance is the sum of the lines');
});

test('the Budget page', { skip: site ? false : 'needs the built site' }, async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
    page.setDefaultTimeout(20_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(NO_POINTER_LOCK);
    const session = (await api('guest', '', { name: 'Ann' })).json;
    const g = (await api('games', session.token, { title: 'Till' })).json.id;
    await page.addInitScript((v) => { if (top === self) localStorage.setItem('genie.session', v); }, JSON.stringify({ mode: 'guest', ...session }));
    await page.goto(`${s.appOrigin}/g/${g}`);
    await page.getByRole('button', { name: 'Budget', exact: true }).click();
    await page.getByText('$0 free to spend').waitFor();
    await page.getByRole('button', { name: 'Add test credits' }).click();
    await page.getByText('$5 free to spend').waitFor();
    await page.getByLabel('This game pays for its genie').check();
    await page.getByLabel('Most for one job').fill('0.5');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('Saved.').waitFor();
    await api(`games/${g}/wish`, session.token, { text: 'a red barn' });
    await page.reload();
    await page.getByRole('button', { name: 'Budget', exact: true }).click();
    await page.getByText('$4.94 free to spend').waitFor();
    await page.getByText('wish: a red barn').waitFor();
    assert.equal(await page.getByLabel('Most for one job').inputValue(), '0.5');
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download all/ }).click()]);
    assert.equal(file.suggestedFilename(), 'budget.csv');
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'budget.png') });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
