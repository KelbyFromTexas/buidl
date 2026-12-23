// Games in git, against a plain folder standing in for GitHub.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { addAsset } from '../server/assets.ts';
import { createGamesRepo } from '../server/git.ts';
import * as store from '../server/store.ts';
import { png } from './glb.ts';

const dir = await mkdtemp(path.join(tmpdir(), 'games-'));
process.env.DATA_DIR = path.join(dir, 'data');
after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const remote = path.join(dir, 'hub.git');
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
const hub = (...args: string[]) => execFileSync('git', ['-C', remote, ...args], { encoding: 'utf8' });
const log = () => hub('log', '--reverse', '--format=%s').trim().split('\n');
const files = () => hub('ls-tree', '-r', '--name-only', 'main').trim().split('\n');

test('each version is a commit, and undo, rename, library files, delete and restore all follow', async () => {
  const pic = await addAsset('u', 'pic', png());
  const g = await store.createGame({ ownerId: 'did:privy:secret-owner', title: 'Moon *Base*', template: 'field' });
  await store.saveVersion(g.id, 'export default {}; // two\r\n', 'make it\nblue');
  const repo = createGamesRepo({ remote, name: 'Tester', email: 't@example.com', waitMs: 10 });
  await repo.all();
  const folder = `moon-base-${g.id}`;
  assert.equal(log().length, 2);
  assert.equal(log()[1], 'Moon *Base*: make it blue (v2)');
  assert.deepEqual(files(), ['README.md', 'game.js', 'game.json'].map((f) => `${folder}/${f}`));
  assert.equal(hub('show', `main:${folder}/game.js`), 'export default {}; // two\r\n', 'byte for byte');
  assert.doesNotMatch(hub('grep', '-h', '', 'main') + hub('log', '--format=%an %ae %B'), /secret-owner/);
  await repo.all();
  assert.equal(log().length, 2, 'nothing new, nothing committed');

  await store.saveVersion(g.id, `export default {}; // '${pic.id}'`, 'a picture');
  await repo.close(); // finishes what is waiting
  assert.ok(files().includes(`${folder}/assets/${pic.id}`));

  const again = createGamesRepo({ remote, name: 'Tester', email: 't@example.com', waitMs: 10 });
  await store.setDraft(g.id, 1);
  await again.all();
  assert.equal(log().at(-1), 'Moon *Base*: back to v1');
  await store.setDetails(g.id, { title: '../../Sun' });
  await again.all();
  assert.ok(files().every((f) => f.startsWith(`sun-${g.id}/`)), files().join());
  await store.deleteGame(g.id);
  await again.all();
  assert.equal(hub('ls-tree', '-r', 'main'), '');
  await store.restoreGame(g.id, 'did:privy:secret-owner');
  await again.all();
  assert.ok(files().length >= 3);

  // an edit made on GitHub stays in the history and does not block later pushes
  const other = path.join(dir, 'other');
  execFileSync('git', ['clone', '-q', remote, other]);
  await writeFile(path.join(other, 'NOTE.md'), 'hi');
  for (const args of [['add', '-A'], ['-c', 'user.name=x', '-c', 'user.email=x@example.com', 'commit', '-qm', 'typed on GitHub'], ['push', '-q', 'origin', 'main']]) execFileSync('git', ['-C', other, ...args]);
  await store.saveVersion(g.id, 'export default {}; // later', 'later');
  await again.close();
  assert.ok(files().includes('NOTE.md'));
  assert.ok(log().includes('typed on GitHub'));
  assert.match(log().at(-1)!, /later \(v\d+\)$/);
});
