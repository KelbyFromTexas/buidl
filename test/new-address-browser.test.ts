// The site moves to a new address: people who open the old one land on the same page of the new one, still signed in.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startServers } from '../server/app.ts';
import { launchChrome } from '../genie/browser.ts';

const built = existsSync(path.join(import.meta.dirname, '..', 'web', 'dist', 'index.html'));
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });

test('the old address sends people on to the new one with their account', { skip: !built, timeout: 90_000 }, async () => {
  const before = process.env.DATA_DIR, dir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'buidl-move-'));
  const port = await freePort(), now = `http://localhost:${port}`, old = `http://127.0.0.1:${port}`;
  const s = await startServers({ port, gamePort: 0, host: '127.0.0.1', appOrigin: now, oldOrigins: [old], loadGenie: async () => null, chain: { networks: [] } as any });
  const browser = await launchChrome({ args: ['--mute-audio'] });
  try {
    const ann = await (await fetch(`${now}/api/guest`, { method: 'POST', body: JSON.stringify({ name: 'Ann' }) })).json() as any;
    const visit = async (answer: boolean, sessions: Record<string, unknown>) => {
      const page = await (await browser.newContext()).newPage(), asked: string[] = [];
      page.on('dialog', (d) => { asked.push(d.message()); void (answer ? d.accept() : d.dismiss()); });
      await page.addInitScript((all) => { const x = (all as any)[location.origin]; if (x && !sessionStorage.seen) { sessionStorage.seen = '1'; localStorage.setItem('genie.session', JSON.stringify(x)); } }, sessions);
      await page.goto(`${old}/games?view=list#invite`);
      await page.waitForURL(`${now}/games?view=list#invite`);
      await page.getByRole('link', { name: 'BUIDL home' }).waitFor();
      return { asked, user: () => page.evaluate(() => JSON.parse(localStorage.getItem('genie.session') ?? 'null')?.user ?? null), page };
    };
    const saved = { mode: 'guest', token: ann.token, user: ann.user };
    const yes = await visit(true, { [old]: saved });
    await yes.page.waitForFunction(() => localStorage.getItem('genie.session'));
    assert.equal((await yes.user()).id, ann.user.id);
    assert.equal(yes.asked.length, 1);
    const no = await visit(false, { [old]: saved });
    assert.equal(await no.user(), null, 'only when they agree');
    const bob = await (await fetch(`${now}/api/guest`, { method: 'POST', body: JSON.stringify({ name: 'Bob' }) })).json() as any;
    const other = await visit(true, { [old]: saved, [now]: { mode: 'guest', token: bob.token, user: bob.user } });
    assert.equal((await other.user()).id, bob.user.id, 'an account already here stays');
    const nobody = await visit(true, {});
    assert.deepEqual([nobody.asked, await nobody.user()], [[], null]);
  } finally {
    await browser.close(); await s.close();
    if (before === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = before;
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});
