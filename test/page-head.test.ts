import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import { gameDescription, pageHead } from '../server/page-head.ts';
import { myProfile } from '../server/players.ts';
import * as store from '../server/store.ts';

const source = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const count = (s: string, part: string) => s.split(part).length - 1;
const base = { title: 'T', description: 'D', url: 'https://x.test/p/a', image: 'https://x.test/i.png' };

test('hostile titles stay inside their tags and the site defaults are replaced', () => {
  const bad = pageHead(source, { ...base, title: '</title><script>x', description: `" onload='y' & more` });
  assert.ok(bad.includes('<title>&lt;/title&gt;&lt;script&gt;x</title>'));
  assert.ok(!bad.includes('<script>x'));
  assert.ok(bad.includes('content="&quot; onload=&#39;y&#39; &amp; more"'));
  const dollars = pageHead(source, { ...base, title: '$& "q" $1' });
  assert.ok(dollars.includes('<title>$&amp; &quot;q&quot; $1</title>'));
  assert.ok(dollars.includes('<meta property="og:title" content="$&amp; &quot;q&quot; $1" />'));
  for (const tag of ['og:title', 'og:description', 'og:image', 'twitter:card', '<title>', 'name="description"']) assert.equal(count(bad, tag), 1, tag);
  assert.ok(!bad.includes('noindex'));
  assert.ok(pageHead(source, { ...base, noindex: true }).includes('<meta name="robots" content="noindex" />'));
  assert.ok(!pageHead(source, { ...base, description: 'a'.repeat(300) }).includes('a'.repeat(201)));
});

test('published links name their game; drafts and unknown games look the same', { timeout: 20000 }, async (t) => {
  const previous = process.env.DATA_DIR;
  const data = await mkdtemp(path.join(tmpdir(), 'buidl-head-')), web = await mkdtemp(path.join(tmpdir(), 'buidl-head-web-'));
  process.env.DATA_DIR = data;
  await writeFile(path.join(web, 'index.html'), source);
  const s = await startServers({ host: '127.0.0.1', port: 0, gamePort: 0, webDir: web, loadGenie: async () => null });
  t.after(async () => {
    await s.close();
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    for (const dir of [data, web]) await rm(dir, { recursive: true, force: true });
  });
  const get = async (p: string, method = 'GET') => {
    const r = await fetch(`http://127.0.0.1:${s.port}${p}`, { method });
    return { status: r.status, headers: r.headers, body: await r.text() };
  };

  const game = await store.createGame({ ownerId: 'owner', title: 'Sky $& Race', template: 'blank' });
  const draft = await get(`/p/${game.id}`);
  assert.equal(draft.status, 200);
  assert.equal(draft.body, source);
  assert.equal((await get('/p/zzzzzzzzzz')).body, draft.body);
  assert.equal((await get('/play/no-such-game')).body, draft.body);

  await store.publish(game.id);
  await store.setDetails(game.id, { slug: 'sky-race' });
  const byId = await get(`/p/${game.id}`), bySlug = await get('/play/sky-race/?room=SECRET&seat=2');
  assert.equal(byId.body, bySlug.body);
  assert.ok(byId.body.includes('<title>Sky $&amp; Race · BUIDL</title>'));
  assert.ok(byId.body.includes('content="Play Sky $&amp; Race in your browser, alone or with friends."'));
  assert.ok(byId.body.includes(`<meta property="og:url" content="${s.appOrigin}/play/sky-race" />`));
  assert.ok(byId.body.includes(`content="${s.appOrigin}/art/hero-pump-engine.webp"`));
  assert.ok(!bySlug.body.includes('SECRET') && !byId.body.includes('noindex'));
  for (const name of ['content-security-policy', 'x-frame-options', 'referrer-policy', 'x-content-type-options', 'cache-control', 'content-type']) {
    assert.equal(byId.headers.get(name), draft.headers.get(name), name);
  }

  await store.setDetails(game.id, { blurb: 'Fly through rings.', unlisted: true });
  await store.setCover(game.id, (await store.getGame(game.id))!.live!, Buffer.from('png'));
  const updated = (await get('/play/sky-race')).body;
  assert.ok(updated.includes('content="Fly through rings."') && updated.includes('content="noindex"'));
  const image = /property="og:image" content="([^"]+)"/.exec(updated)![1]!;
  assert.ok(image.startsWith(`${s.appOrigin}/api/games/${game.id}/cover?v=`));
  assert.equal((await get(image.slice(s.appOrigin.length))).status, 200);

  const head = await get('/play/sky-race', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');

  // A rebuilt page is picked up.
  await writeFile(path.join(web, 'index.html'), source.replace('<div id="root">', '<div id="root" data-new>'));
  await utimes(path.join(web, 'index.html'), new Date(), new Date(Date.now() + 5000));
  assert.ok((await get('/play/sky-race')).body.includes('data-new'));

  await store.deleteGame(game.id);
  assert.equal((await get(`/p/${game.id}`)).body, (await get('/p/zzzzzzzzzz')).body);

  await rm(path.join(web, 'index.html'));
  assert.equal((await get('/play/sky-race')).status, 404);
});

test('the description names the maker, cutting the blurb and not the name', () => {
  const plain = 'Play Sky in your browser, alone or with friends.';
  assert.equal(gameDescription('Sky', 'Fly through rings.', 'Ada'), 'Fly through rings. Made by Ada.');
  assert.equal(gameDescription('Sky', 'Fly through rings', 'Ada'), 'Fly through rings. Made by Ada.');
  assert.equal(gameDescription('Sky', undefined, 'Ada'), `A game made by Ada. ${plain}`);
  assert.equal(gameDescription('Sky'), plain);
  assert.equal(gameDescription('Sky', 'Fly.'), 'Fly.');
  const long = gameDescription('Sky', 'a'.repeat(300), 'Ada');
  assert.equal([...long].length, 200);
  assert.ok(long.endsWith('a… Made by Ada.'));
  const hostile = pageHead(source, { ...base, description: gameDescription('Sky', 'Fly.', '<script>"x"') });
  assert.ok(hostile.includes('content="Fly. Made by &lt;script&gt;&quot;x&quot;."'));
  assert.ok(!hostile.includes('<script>"x'));
});

test('a published link credits its maker; a draft link stays unchanged', { timeout: 20000 }, async (t) => {
  const previous = process.env.DATA_DIR;
  const data = await mkdtemp(path.join(tmpdir(), 'buidl-by-')), web = await mkdtemp(path.join(tmpdir(), 'buidl-by-web-'));
  process.env.DATA_DIR = data;
  await writeFile(path.join(web, 'index.html'), source);
  const s = await startServers({ host: '127.0.0.1', port: 0, gamePort: 0, webDir: web, loadGenie: async () => null });
  t.after(async () => {
    await s.close();
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    for (const dir of [data, web]) await rm(dir, { recursive: true, force: true });
  });
  const get = async (p: string) => (await fetch(`http://127.0.0.1:${s.port}${p}`)).text();
  await myProfile({ id: 'owner', name: 'Ada' });
  const game = await store.createGame({ ownerId: 'owner', title: 'Sky', template: 'blank' });
  assert.equal(await get(`/p/${game.id}`), source);
  await store.publish(game.id);
  const page = await get(`/p/${game.id}`);
  assert.ok(page.includes('content="A game made by Ada. Play Sky in your browser, alone or with friends."'));
  assert.ok(page.includes('<title>Sky · BUIDL</title>'));
});
