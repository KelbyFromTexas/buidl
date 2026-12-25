import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import * as store from '../server/store.ts';

test('restoring a version also rewinds the wishes and facts the genie remembers', { timeout: 20000 }, async (t) => {
  const previous = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(), 'buidl-restore-'));
  process.env.DATA_DIR = dir;
  const s = await startServers({ host: '127.0.0.1', port: 0, gamePort: 0, loadGenie: async () => null });
  t.after(async () => {
    await s.close();
    if (previous === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  });
  async function call(p: string, token?: string, body?: unknown) {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method: body === undefined ? 'GET' : 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  }
  const own = (await call('guest', undefined, { name: 'Owner' })).body.token;
  const id: string = (await call('games', own, { title: 'Restore fixture', template: 'blank' })).body.id;
  const code = await store.readCode(id, 'draft');
  const wish = (name: string) => store.saveVersion(id, `${code}\n// ${name}`, name, { wish: name, summary: `did ${name}`, remember: [`fact ${name}`] });
  assert.equal(await wish('A'), 2);
  assert.equal(await wish('B'), 3);

  assert.equal((await call(`games/${id}/quality-restore`, own, { version: 2, base: 2 })).status, 409);
  const restored = await call(`games/${id}/quality-restore`, own, { version: 2, base: 3 });
  assert.equal(restored.status, 200);
  assert.equal(restored.body.draft, 4);
  assert.deepEqual((await store.wishHistory(id)).map((w) => w.wish), ['A']);
  assert.deepEqual(await store.projectMemory(id), ['fact A']);

  await wish('C');
  assert.deepEqual((await store.wishHistory(id)).map((w) => w.wish), ['A', 'C']);
  assert.deepEqual(await store.projectMemory(id), ['fact A', 'fact C']);

  await assert.rejects(store.saveVersion(id, code, 'x', undefined, undefined, undefined, 99), /no longer available/);
  assert.equal((await store.getGame(id))!.draft, 5);
});
