import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { keep } from '../genie/library.ts';
// @ts-ignore plain JavaScript
import { Genie } from '../sdk/genie.mjs';
import { startServers } from '../server/app.ts';
import * as keys from '../server/keys.ts';
import * as packs from '../server/packs.ts';
import * as store from '../server/store.ts';

const root = path.resolve(import.meta.dirname, '..');
const CLI = path.join(root, 'sdk', 'genie.mjs');
const run = promisify(execFile);
const block = (name: string, body = '') => `//#addon ${name}: The ${name}\nexport const addon_${name.replaceAll('-', '_')} = { options: {}, setup() {}, update() {${body}} };\n//#end ${name}`;
const addon = (name: string, body = '') => ({ name, title: `The ${name}`, block: block(name, body) });
let tmp: string;
let s: Awaited<ReturnType<typeof startServers>>;

before(async () => {
  await mkdir(path.join(root, 'data', 'scratch'), { recursive: true });
  tmp = await mkdtemp(path.join(root, 'data', 'scratch', 'packs-test-'));
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.TEMPLATES_DIR = path.join(tmp, 'templates');
  await mkdir(path.join(tmp, 'templates', 'open-world'), { recursive: true });
  await writeFile(path.join(tmp, 'templates', 'open-world', 'game.js'), "export default { title: 'field', setup() {}, update() {} };\n");
  s = await startServers({
    port: 0, gamePort: 0, host: '127.0.0.1', webDir: tmp, writesPerMinute: 10_000, guestsPerMinute: 10_000,
    loadGenie: async () => ({
      genieMode: () => 'api',
      playtest: async (code) => ({ ok: !code.includes('BROKEN'), errors: [], stats: { seconds: 1, fps: 60, calls: 1, triangles: 1 } }),
      grantWish: async ({ code, wish, onEvent }) => { onEvent({ type: 'status', text: 'thinking' }); return { code: `${code}// ${wish}\n`, summary: `did ${wish}` }; },
    }),
  });
});
after(async () => {
  await s?.close();
  await rm(tmp, { recursive: true, force: true });
});

async function api(p: string, token?: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  const res = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, {
    method, headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
const guest = async (name: string) => (await api('guest', undefined, { name })).json as { token: string; user: { id: string; name: string } };
const newGame = async (token: string) => (await api('games', token, { title: 'G' })).json.id as string;
/** A silent sound whose bytes differ by n. */
const wav = (n: number) => { const b = Buffer.alloc(120, n); b.write('RIFF', 0, 'latin1'); b.write('WAVE', 8, 'latin1'); return b; };
let sounds = 1;
const sound = async (token: string, name: string) => (await api(`assets?name=${name}`, token, wav(sounds++))).json.id as string;
const terms = { license: 'CC-BY-4.0', rights: true };

test('a pack is shared, found and got into a game', async () => {
  const [ann, bob] = [await guest('Ann'), await guest('Bob')];
  await keep(ann.user.id, [addon('hoop-race')]);
  const horn = await sound(ann.token, 'horn');
  const made = await api('packs', ann.token, { ...terms, title: 'Race <kit>', blurb: 'Hoops', share: 10, assets: [horn], addons: ['hoop-race'] });
  assert.equal(made.status, 201, made.text);
  const id = made.json.id;

  const found = (await api('packs?q=hoop')).json;
  assert.deepEqual([found.length, found[0].by, found[0].mine, found[0].ownerId, found[0].addons], [1, 'Ann', false, undefined, [{ name: 'hoop-race', title: 'The hoop-race' }]]);
  assert.equal((await api('packs?q=zebra')).json.length, 0);
  assert.match((await api(`packs/${id}`)).json.addons[0].block, /addon_hoop_race/);

  const game = await newGame(bob.token);
  const got = await api(`packs/${id}/get`, bob.token, { game });
  assert.equal(got.json.version, 2, got.text);
  assert.match(await store.readCode(game, 'draft'), /addon_hoop_race/);
  assert.equal((await api('assets', bob.token)).json.assets[0].id, horn);
  assert.equal((await api('addons', bob.token)).json[0].name, 'hoop-race');
  assert.equal((await api(`packs/${id}`)).json.gets, 1);

});

test('credits and shares follow what the published version really uses', async () => {
  const [ann, bob, cy] = [await guest('Ann'), await guest('Bob'), await guest('Cy')];
  await keep(ann.user.id, [addon('boss-fight')]);
  const drum = await sound(ann.token, 'drum');
  const withAddon = (await api('packs', ann.token, { ...terms, title: 'Boss', share: 10, addons: ['boss-fight'] })).json.id;
  const withSound = (await api('packs', ann.token, { ...terms, title: 'Drums', license: 'CC-BY-NC-4.0', share: 5, assets: [drum] })).json.id;
  const game = await newGame(bob.token);
  await api(`packs/${withAddon}/get`, bob.token, { game });
  await api(`packs/${withSound}/get`, bob.token, {});
  const uses = async (g: string) => ((await api(`games/${g}/publish`, g === game ? bob.token : cy.token, {})).json.uses ?? []).map((u: any) => u.title);
  assert.deepEqual(await uses(game), ['Boss'], 'a sound that is only in the library is not used');

  const { version, code } = (await api(`games/${game}/code`, bob.token)).json;
  await api(`games/${game}/code`, bob.token, { base: version, code: `${code}// ${drum}\n` }, 'PUT');
  assert.deepEqual(await uses(game), ['Boss', 'Drums']);
  const split = (await api(`games/${game}/shares`, bob.token)).json;
  assert.deepEqual(split.parts.map((p: any) => [p.why, p.percent]), [['the game', 85], ['the pack Boss', 10], ['the pack Drums', 5]]);
  assert.deepEqual(split.notForSale, ['Drums']);
  assert.equal(split.parts[1].userId, undefined);
  assert.equal((await api(`games/${game}/shares`, cy.token)).status, 403);

  // a dearer pack later does not change what was agreed
  await api(`packs/${withAddon}`, ann.token, { ...terms, title: 'Boss', share: 30, addons: ['boss-fight'] }, 'PUT');
  await api(`packs/${withAddon}/get`, bob.token, { game });
  await uses(game);
  assert.equal((await api(`games/${game}/shares`, bob.token)).json.parts[1].percent, 10);

  // but somebody new gets only the terms they saw
  const old = await api(`packs/${withAddon}/get`, cy.token, { seen: { license: 'CC-BY-4.0', share: 10 } });
  assert.equal(old.status, 409);
  assert.match(old.text, /now CC-BY-4.0 and 30%/);
  for (const seen of [null, 'x', {}]) assert.equal((await api(`packs/${withAddon}/get`, cy.token, { seen })).status, 409);
  assert.equal((await api(`packs/${withAddon}/get`, bob.token, { seen: { license: 'CC-BY-4.0', share: 10 } })).status, 200, 'whoever has it keeps what was agreed');

  // a remix by someone who never got the pack still names it, even after the author takes it down
  await api(`packs/${withAddon}`, ann.token, undefined, 'DELETE');
  assert.equal((await api(`packs/${withAddon}`)).status, 404);
  assert.equal((await api(`games/${game}/remix`, cy.token, {})).status, 403);
  assert.equal((await api(`social/creator/${game}/remix`, bob.token, { allowed: true }, 'PUT')).status, 200);
  const remix = (await api(`games/${game}/remix`, cy.token, {})).json.id;
  assert.deepEqual(await uses(remix), ['Boss', 'Drums']);

  const pay = { gameId: game, ref: 'tx1', amount: 1001, currency: 'USD' };
  const entry = await packs.recordIncome(pay);
  assert.deepEqual(entry.parts.map((p) => p.amount), [851, 100, 50], 'every cent lands once');
  await Promise.all([packs.recordIncome(pay), packs.recordIncome(pay)]);
  assert.deepEqual((await api('me/earnings', ann.token)).json.map((e: any) => e.amount), [100, 50]);
  for (const amount of [0, -5, 1.5, Number.MAX_VALUE]) await assert.rejects(packs.recordIncome({ ...pay, ref: 'x', amount }));
});

test('packs together never take more than half', async () => {
  const [ann, bob] = [await guest('Ann'), await guest('Bob')];
  const game = await newGame(bob.token);
  for (const name of ['one', 'two', 'six']) {
    await keep(ann.user.id, [addon(name)]);
    const id = (await api('packs', ann.token, { ...terms, title: name, share: 30, addons: [name] })).json.id;
    assert.equal((await api(`packs/${id}/get`, bob.token, { game })).status, 200);
  }
  await api(`games/${game}/publish`, bob.token, {});
  const { parts } = (await api(`games/${game}/shares`, bob.token)).json;
  assert.ok(parts[0].percent >= 50 && Math.abs(parts.reduce((n: number, p: any) => n + p.percent, 0) - 100) < 1e-9);
});

test('remix history keeps noncommercial terms through removal, rollback and a second-generation remix', async () => {
  const [author, original, child, grandchild] = await Promise.all(['Author', 'Original', 'Child', 'Grandchild'].map(guest));
  await keep(author.user.id, [addon('inherited-orbit')]);
  const unused = await sound(author.token, 'unused');
  const made = await api('packs', author.token, { ...terms, title: 'Orbit kit', license: 'CC-BY-NC-4.0', share: 12, assets: [unused], addons: ['inherited-orbit'] });
  assert.equal(made.status, 201, made.text);
  const source = await newGame(original.token);
  assert.equal((await api(`packs/${made.json.id}/get`, original.token, { game: source })).status, 200);
  const published = await api(`games/${source}/publish`, original.token, {});
  assert.deepEqual(published.json.uses[0].items, ['inherited-orbit'], 'unreferenced pack assets do not leak into release credits');
  assert.equal((await api(`social/creator/${source}/remix`, original.token, { allowed: true }, 'PUT')).status, 200);
  const copy = (await api(`games/${source}/remix`, child.token, {})).json.id;
  const first = await api(`games/${copy}/publish`, child.token, {});
  assert.deepEqual(first.json.uses.map((u: any) => [u.title, u.license, u.share]), [['Orbit kit', 'CC-BY-NC-4.0', 12]]);
  assert.equal(first.json.packHistory, undefined);
  assert.equal(first.json.packRelease, undefined);
  const clean = 'export default { title:"No pack", setup(){}, update(){} };';
  const edit = await api(`games/${copy}/code`, child.token, { code: clean, base: 1 }, 'PUT');
  assert.equal(edit.status, 200, edit.text);
  assert.deepEqual((await api(`games/${copy}/publish`, child.token, {})).json.uses, []);
  assert.deepEqual((await api(`games/${copy}/shares`, child.token)).json.notForSale, []);
  assert.equal((await api(`packs/${made.json.id}`, author.token, undefined, 'DELETE')).status, 200);
  const rollback = await api(`games/${copy}/publish`, child.token, { version: 1 });
  assert.equal(rollback.json.live, 1);
  assert.equal(rollback.json.draft, 2, 'release rollback need not change the draft');
  assert.deepEqual(rollback.json.uses, first.json.uses);
  const split = (await api(`games/${copy}/shares`, child.token)).json;
  assert.deepEqual(split.notForSale, ['Orbit kit']);
  assert.deepEqual(split.parts.map((p: any) => p.percent), [88, 12]);
  assert.equal((await api(`social/creator/${copy}/remix`, child.token, { allowed: true }, 'PUT')).status, 200);
  const next = (await api(`games/${copy}/remix`, grandchild.token, {})).json.id;
  assert.match(await store.readCode(next, 'draft'), /addon_inherited_orbit/);
  await api(`games/${next}/publish`, grandchild.token, {});
  assert.deepEqual((await api(`games/${next}/shares`, grandchild.token)).json.notForSale, ['Orbit kit']);
  await api(`games/${next}/code`, grandchild.token, { code: clean, base: 1 }, 'PUT');
  assert.deepEqual((await api(`games/${next}/publish`, grandchild.token, {})).json.uses, []);
  assert.deepEqual((await api(`games/${next}/publish`, grandchild.token, { version: 1 })).json.uses, first.json.uses);
});

test('legacy remix credit recovery uses old records and exact copied items even when the source is in trash', async () => {
  const [author, original, child] = await Promise.all(['Legacy author', 'Legacy original', 'Legacy child'].map(guest));
  await keep(author.user.id, [addon('legacy-moon')]);
  const made = await api('packs', author.token, { ...terms, title: 'Legacy moon', license: 'CC-BY-NC-4.0', share: 8, addons: ['legacy-moon'] });
  const source = await newGame(original.token);
  await api(`packs/${made.json.id}/get`, original.token, { game: source });
  await api(`games/${source}/publish`, original.token, {});
  await api(`social/creator/${source}/remix`, original.token, { allowed: true }, 'PUT');
  const copy = (await api(`games/${source}/remix`, child.token, {})).json.id;
  const noPack = 'export default { title:"Removed pack", setup(){}, update(){} };';
  await api(`games/${copy}/code`, child.token, { code: noPack, base: 1 }, 'PUT');
  await api(`games/${copy}/publish`, child.token, {});
  // Simulate the old release after the inherited uses have vanished: neither
  // sidecar exists and the current published code contains no pack at all.
  const gameDir = path.join(tmp, 'data', 'games', copy);
  await rm(path.join(gameDir, 'pack-history.json'));
  await rm(path.join(gameDir, 'pack-release.json'));
  assert.deepEqual((await store.getGame(copy))?.uses ?? [], []);
  await api(`games/${source}/code`, original.token, { code: noPack, base: 2 }, 'PUT');
  await api(`games/${source}/publish`, original.token, {});
  assert.deepEqual((await store.getGame(source))?.uses, []);
  await store.deleteGame(source);
  await api(`packs/${made.json.id}`, author.token, { ...terms, title: 'Later terms', license: 'CC0-1.0', share: 0, addons: ['legacy-moon'] }, 'PUT');
  const rollback = await api(`games/${copy}/publish`, child.token, { version: 1 });
  assert.equal(rollback.status, 200, rollback.text);
  assert.deepEqual(rollback.json.uses.map((u: any) => [u.title, u.license, u.share]), [['Legacy moon', 'CC-BY-NC-4.0', 8]]);
  assert.deepEqual((await api(`games/${copy}/shares`, child.token)).json.notForSale, ['Legacy moon']);
  assert.equal((await store.readPackHistory(copy))?.length, 1);
});

test('transitive remixes retain different terms for different items of the same pack', async () => {
  const [author, original, child, grandchild] = await Promise.all(['Mixed author', 'Mixed original', 'Mixed child', 'Mixed grandchild'].map(guest));
  await keep(author.user.id, [addon('restricted-item'), addon('open-item')]);
  const pack = (await api('packs', author.token, { ...terms, title: 'Mixed pack', license: 'CC-BY-NC-4.0', share: 12, addons: ['restricted-item'] })).json.id;
  const source = await newGame(original.token);
  await api(`packs/${pack}/get`, original.token, { game: source });
  await api(`games/${source}/publish`, original.token, {});
  await api(`social/creator/${source}/remix`, original.token, { allowed: true }, 'PUT');
  const copy = (await api(`games/${source}/remix`, child.token, {})).json.id;
  // The pack changes its terms and contents; only the new item is acquired by
  // this owner. Those terms do not replace the inherited restricted item.
  assert.equal((await api(`packs/${pack}`, author.token, { ...terms, title: 'Mixed pack', share: 3, addons: ['open-item'] }, 'PUT')).status, 200);
  assert.equal((await api(`packs/${pack}/get`, child.token, { game: copy })).status, 200);
  const both = await api(`games/${copy}/publish`, child.token, {});
  assert.equal(both.json.uses[0].license, 'CC-BY-NC-4.0');
  assert.equal(both.json.uses[0].share, 12, 'the pack share is counted once, not 15 percent');
  await api(`social/creator/${copy}/remix`, child.token, { allowed: true }, 'PUT');
  const next = (await api(`games/${copy}/remix`, grandchild.token, {})).json.id;
  const onlyOpen = `export default {title:'Open',setup(){},update(){}};\n${block('open-item')}`;
  const edited = await api(`games/${next}/code`, grandchild.token, { code: onlyOpen, base: 1 }, 'PUT');
  assert.equal(edited.status, 200, edited.text);
  const open = await api(`games/${next}/publish`, grandchild.token, {});
  assert.deepEqual(open.json.uses.map((u: any) => [u.license, u.share, u.items]), [['CC-BY-4.0', 3, ['open-item']]]);
  assert.deepEqual((await api(`games/${next}/shares`, grandchild.token)).json.notForSale, []);
  const rollback = await api(`games/${next}/publish`, grandchild.token, { version: 1 });
  assert.deepEqual(rollback.json.uses, both.json.uses);
});

test('what cannot be shared, taken or changed', async () => {
  const [ann, bob] = [await guest('Ann'), await guest('Bob')];
  const bell = await sound(ann.token, 'bell');
  const good = { ...terms, title: 'Bells', assets: [bell] };
  const tries: [object, RegExp][] = [
    [{ rights: false }, /allowed to share/], [{ license: 'MIT' }, /licence/], [{ share: 31 }, /0 to 30/], [{ share: 1.5 }, /0 to 30/], [{ share: -1 }, /0 to 30/],
    [{ title: ' ' }, /name/], [{ assets: [] }, /at least one/], [{ assets: ['0'.repeat(32) + '.png'] }, /not in your library/], [{ addons: ['nope'] }, /not in your library/],
  ];
  for (const [change, says] of tries) {
    const r = await api('packs', ann.token, { ...good, ...change });
    assert.equal(r.status, 400);
    assert.match(r.json.error, says);
  }
  assert.equal((await api('packs', undefined, good)).status, 401);
  assert.equal((await api('packs', bob.token, good)).status, 400, 'only your own library');
  const id = (await api('packs', ann.token, good)).json.id;
  assert.equal((await api(`packs/${id}`, bob.token, good, 'PUT')).status, 403);
  assert.equal((await api(`packs/${id}`, bob.token, undefined, 'DELETE')).status, 403);
  for (const bad of ['..%2f..%2fsecret', 'aaaaaaaaaa', '__proto__']) assert.equal((await api(`packs/${bad}`)).status, 404);

  await api(`packs/${id}/get`, bob.token, {});
  const again = await api('packs', bob.token, good);
  assert.equal(again.status, 403);
  assert.match(again.json.error, /came from the pack "Bells" by Ann/);

  await keep(ann.user.id, [addon('leaky', ` const k = 'AKIA${'A'.repeat(16)}';`)]);
  assert.match((await api('packs', ann.token, { ...good, addons: ['leaky'] })).json.error, /API key/);

  // someone's own add-on of the same name is not overwritten
  await keep(ann.user.id, [addon('tower')]);
  await keep(bob.user.id, [addon('tower', ' /* bob */')]);
  const tower = (await api('packs', ann.token, { ...good, addons: ['tower'] })).json.id;
  assert.equal((await api(`packs/${tower}/get`, bob.token, {})).status, 409);
  const theirs = await newGame(ann.token);
  assert.notEqual((await api(`packs/${tower}/get`, bob.token, { game: theirs })).status, 200);
});

test('add-ons in a game reach the library only after a play-test', async () => {
  const ann = await guest('Ann');
  const game = await newGame(ann.token);
  assert.equal((await api('addons', ann.token, { game })).status, 400);
  const { version, code } = (await api(`games/${game}/code`, ann.token)).json;
  await api(`games/${game}/code`, ann.token, { base: version, code: `${code}\n${block('good-one')}\n${block('bad-one', ' /* BROKEN */')}\n` }, 'PUT');
  assert.deepEqual((await api('addons', ann.token, { game })).json.kept, ['good-one']);
});

test('keys do what they were given and nothing else', async () => {
  const [ann, bob] = [await guest('Ann'), await guest('Bob')];
  const game = await newGame(ann.token);
  const made = (await api('keys', ann.token, { name: 'bot', scopes: ['edit', 'admin'] })).json;
  assert.deepEqual(made.scopes, ['read', 'edit']);
  const k = made.key as string;
  const listed = await api('keys', ann.token);
  assert.equal(listed.json.length, 1);
  assert.ok(!listed.text.includes(k.slice(14)) && !listed.text.includes('hash'));
  assert.ok(!(await readFile(path.join(tmp, 'data', 'keys.json'), 'utf8')).includes(k.slice(14)), 'only a hash is stored');

  assert.equal((await api('games?mine=1', k)).json[0].id, game);
  assert.equal((await api(`games/${game}/playtest`, k, {})).json.ok, true);
  for (const [p, body, method] of [
    [`games/${game}/publish`, {}, 'POST'], [`games/${game}/wish`, { text: 'x' }, 'POST'], [`games/${game}`, { title: 'x' }, 'PATCH'], ['packs', {}, 'POST'],
    [`games/${game}`, undefined, 'DELETE'], ['keys', { name: 'more' }, 'POST'], ['keys', undefined, 'GET'], ['me', undefined, 'GET'], ['me/earnings', undefined, 'GET'],
    ['assets/make', { kind: 'model', prompt: 'x' }, 'POST'], [`games/${game}/key`, undefined, 'GET'], [`games/${game}/save`, undefined, 'GET'],
    [`games/${game}/launch`, {}, 'POST'], [`games/${game}/launch/send`, {}, 'POST'], [`games/${game}/launch/trade`, {}, 'POST'], [`games/${game}/launch/collect`, {}, 'POST'], ['chain/devnet/prepare', {}, 'POST'], ['chain/devnet/send', {}, 'POST'], ['guest', {}, 'POST'],
  ] as const) assert.equal((await api(p, k, body, method)).status, 403, `${method} ${p}`);
  assert.equal((await api(`games/${game}/code`, (await api('keys', bob.token, { scopes: ['edit'] })).json.key)).status, 404, 'other people\'s drafts stay hidden');

  for (const bad of [`${k.slice(0, -1)}${k.endsWith('A') ? 'B' : 'A'}`, 'gk_', `gk_${'a'.repeat(10)}_${'b'.repeat(43)}`, `gk___proto____${'b'.repeat(43)}`]) assert.equal((await api('games?mine=1', bad)).status, 401);
  assert.equal((await api(`keys/${made.id}`, bob.token, undefined, 'DELETE')).status, 404);
  await api(`keys/${made.id}`, ann.token, undefined, 'DELETE');
  assert.equal((await api('games?mine=1', k)).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await api('keys', ann.token, {})).status, 201);
  assert.equal((await api('keys', ann.token, {})).status, 429);
});

test('every route is closed to keys unless listed', () => {
  assert.equal(keys.needs('GET', ['games', 'x', 'code']), 'read');
  assert.equal(keys.needs('POST', ['games', 'x', 'publish']), 'publish');
  assert.equal(keys.needs('GET', ['something', 'new']), null);
});

test('the library, the command line and MCP work on a real game', async () => {
  const ann = await guest('Ann');
  const { key } = (await api('keys', ann.token, { scopes: ['edit', 'wish', 'publish'] })).json;
  const url = `http://127.0.0.1:${s.port}`;
  const env = { ...process.env, GENIE_KEY: key, GENIE_URL: url };
  const cli = async (...args: string[]) => (await run(process.execPath, [CLI, ...args], { env, cwd: tmp })).stdout.trim();
  assert.throws(() => new Genie({ key, url: 'http://example.com' }), /https/);

  const genie = new Genie({ key, url });
  const id = (await genie.create('Made outside')).id;
  assert.match(await cli('games'), new RegExp(`${id} +draft +Made outside`));
  await cli('pull', id, 'work');
  const file = path.join(tmp, 'work', 'game.js');
  await writeFile(file, `${await readFile(file, 'utf8')}// by hand\n`);
  assert.equal(await cli('push', 'work'), 'Saved as version 2');
  assert.equal(await cli('test', id), 'It works, 60 frames a second');
  assert.match(await cli('wish', id, 'add', 'sheep'), /did add sheep \(version 3\)/);
  await assert.rejects(cli('push', 'work'), /changed while you were editing/);
  assert.match(await cli('docs'), /world/);
  const heard: string[] = [];
  assert.equal((await genie.wish(id, 'more', (e: any) => heard.push(e.text))).version, 4);
  assert.deepEqual(heard, ['thinking']);
  assert.match(await cli('publish', id), /\/play\/made-outside$/);

  const child = spawn(process.execPath, [CLI, 'mcp'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let n = 0;
  const ask = async (method: string, params: object = {}) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params })}\n`);
    const m = JSON.parse((await lines.next()).value);
    assert.equal(m.id, n);
    return m;
  };
  const call = async (name: string, args = {}) => (await ask('tools/call', { name, arguments: args })).result;
  try {
    assert.equal((await ask('initialize', { protocolVersion: '2025-03-26' })).result.protocolVersion, '2025-03-26');
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    const { tools } = (await ask('tools/list')).result;
    assert.ok(tools.length > 8 && tools.every((t: any) => t.description && t.inputSchema.type === 'object' && !t.run));
    const edited = await call('edit_code', { game: id, old_text: '// by hand', new_text: '// $& by agent' });
    assert.equal(JSON.parse(edited.content[0].text).version, 5);
    assert.match(await store.readCode(id, 'draft'), /\/\/ \$& by agent/);
    assert.equal((await call('edit_code', { game: id, old_text: 'nowhere', new_text: '' })).isError, true);
    assert.equal((await call('read_code', {})).isError, true);
    assert.equal((await call('constructor')).isError, true);
    assert.equal(JSON.parse((await call('test_game', { game: id })).content[0].text).ok, true);
    assert.equal((await ask('nothing/here')).error.code, -32601);
  } finally {
    child.kill();
  }
});
