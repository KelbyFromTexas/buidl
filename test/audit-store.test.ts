import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as store from '../server/store.ts';

test('a full version history preserves an old draft and its branch when saving', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'genie-version-audit-'));
  const prior = process.env.DATA_DIR;
  process.env.DATA_DIR = dir;
  try {
    const game = await store.createGame({ ownerId: 'audit-owner', title: 'Version audit' });
    const root = path.join(dir, 'games', game.id);
    const versions = Array.from({ length: 500 }, (_, i) => ({ n: i + 1, note: `v${i + 1}`, at: i + 1, ...(i ? { parent: i } : {}) }));
    for (let i = 2; i <= 500; i++) await writeFile(path.join(root, 'v', `${i}.js`), `// version ${i}`);
    await writeFile(path.join(root, 'versions.json'), JSON.stringify(versions));
    const original = await store.readCode(game.id, 'draft');
    assert.equal(await store.saveVersion(game.id, '// new branch', 'branch', undefined, 1), 501);
    const history = await store.listVersions(game.id);
    assert.equal(history.length, 500);
    assert.equal(history.at(-1)?.parent, 1);
    assert.equal(await store.readCode(game.id, 1), original);
    assert.equal(await store.readCode(game.id, 'draft'), '// new branch');
    assert.ok(!history.some(v => v.n === 2));
    await assert.rejects(readFile(path.join(root, 'v', '2.js')), { code: 'ENOENT' });
  } finally {
    if (prior === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = prior;
    await rm(dir, { recursive: true, force: true });
  }
});
