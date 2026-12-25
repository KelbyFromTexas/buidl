import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchChrome } from '../genie/browser.ts';
import { lostChecks, MOST, performanceFaults } from '../genie/release-rules.ts';
import { testGame } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import { RESTING } from '../server/tester-words.ts';
import type { GenieModule } from '../server/wish.ts';

const cost = (o = {}) => ({ draws: 1, triangles: 1, pictures: 1, shapes: 1, bodies: 0, lamps: 0, advice: [], ...o });
const checks = "export const playtest = { version: 1, steps: [{ name: 'Score', key: 'KeyE', expect: { shared: 'score', changed: true } }] };";
test('only a game that would hardly run anywhere is too slow', () => {
  assert.deepEqual(performanceFaults({ calls: 700, triangles: 1_300_000 }, cost({ pictures: 95 * 2 ** 20 }), { fps: 31, software: false }), []);
  assert.match(performanceFaults({ calls: MOST.draws + 1, triangles: 1 }, cost({ advice: ['400 lamps: share them.'] }))[0]!, /3,001 draws.*400 lamps/);
  assert.match(performanceFaults({ calls: 1, triangles: MOST.triangles + 1 })[0]!, /5,000,001 triangles/); assert.match(performanceFaults({ calls: 1, triangles: 1 }, cost({ pictures: MOST.pictures * 2 }))[0]!, /1,600 MB/);
  assert.match(performanceFaults({ calls: 1, triangles: 1 }, undefined, { fps: 9, software: false })[0]!, /9 pictures a second/); assert.deepEqual(performanceFaults({ calls: 1, triangles: 1 }, undefined, { fps: 9, software: true }), []);
});
test('a new version may change its checks but not drop them all', () => {
  assert.equal(lostChecks('export default {}', checks).length, 1); assert.deepEqual([lostChecks(checks, checks), lostChecks('export default {}', null), lostChecks('export default {}', 'export default {}'), lostChecks(checks, 'export default {}')], [[], [], [], []]);
});

test('publishing without a test makes the test first, and a game that fails stays offline', { timeout: 30_000 }, async (t) => {
  const before = process.env.DATA_DIR, dir = process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'gate-')); let played = 0, away = '';
  const fake: GenieModule = { genieMode: () => 'off', grantWish: async (o) => ({ code: o.code, summary: '' }),
    async playtest(code) { played++; if (away) throw new Error(away); return { ok: !code.includes('BROKEN'), errors: code.includes('BROKEN') ? ['the shader does not compile'] : [] }; } };
  const s = await startServers({ host: '127.0.0.1', port: 0, gamePort: 0, loadGenie: async () => fake, writesPerMinute: 5000, guestsPerMinute: 5000 });
  t.after(async () => { await s.close(); if (before === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = before; await rm(dir, { recursive: true, force: true }); });
  const call = async (p: string, token: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => { const r = await fetch(`http://127.0.0.1:${s.port}/api/${p}`, { method, headers: { authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) as any }; };
  const own = (await call('guest', '', { name: 'Ann' })).body.token, g = (await call('games', own, { title: 'Gate', template: 'blank' })).body, p = `games/${g.id}`;
  const save = async (code: string) => { const { saveVersion, getGame } = await import('../server/store.ts'); await saveVersion(g.id, code, 'x', undefined, (await getGame(g.id))!.draft); return (await getGame(g.id))!.draft; };
  const publish = (body = {}) => call(`${p}/publish`, own, body);
  assert.equal((await publish()).body.live, 1); assert.equal(played, 1); assert.equal((await publish()).status, 200); assert.equal(played, 1, 'what is live already is not tested again');
  const two = await save('export default { setup() { /* BROKEN */ } };'), refused = await publish();
  assert.equal(refused.status, 409); assert.match(refused.body.error, /Not published\. The test found a problem: the shader does not compile/); assert.equal((await call(p, own)).body.live, 1);
  assert.equal((await publish()).status, 409); assert.equal((await publish({ version: 1 })).body.live, 1);
  const three = await save(`export default { setup() {} }; ${checks}`); assert.equal((await publish()).body.live, three); const n = played;
  assert.equal((await publish({ version: two })).status, 409); await save('export default { setup() { let a = 1; } };'); const lost = await publish();
  assert.equal(lost.status, 409); assert.match(lost.body.error, /no longer does/); assert.equal(played, n + 2);
  away = 'no browser here'; const five = await save(`export default { setup() { let b = 1; } }; ${checks}`); assert.equal((await publish()).body.live, five, 'a server without a test browser publishes as before');
  away = RESTING; const six = await save(`export default { setup() { let c = 1; } }; ${checks}`); assert.equal((await publish()).body.live, six, 'so does one whose tester is off');
});

test('a real test turns away a game that is far too heavy, a broken shader and a goal that no longer works', { timeout: 120_000 }, async (t) => {
  const browser = await launchChrome().catch(() => null); if (!browser) return t.skip('Chrome-compatible browser not available'); await browser.close();
  const head = "import * as THREE from 'three'; export default { setup(w) { w.sky(0x4488cc, 0xddeeff); w.ground(() => 0); w.shared.score = 0; ", say = (r: { errors: string[] }) => r.errors.join('\n');
  const [heavy, shader, goal, good] = await Promise.all([
    testGame(`${head} const g = new THREE.SphereGeometry(1, 200, 200); for (let i = 0; i < 90; i++) { const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.9 })); m.position.set((i % 10) - 5, 1, -4 - i / 10); w.scene.add(m); } } };`),
    testGame(`${head} const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.ShaderMaterial({ fragmentShader: 'void main() { gl_FragColor = nothing; }' })); m.position.set(0, 1, -3); w.scene.add(m); } };`),
    testGame(`${head} } }; ${checks}`), testGame(`${head} }, update(w) { if (w.input.pressed('KeyE')) w.shared.score++; } }; ${checks}`)]);
  assert.match(say(heavy), /Too slow for players: [\d,]+ triangles/); assert.equal(shader.ok, false); assert.match(say(shader), /shader|nothing/i); assert.match(say(goal), /Gameplay failed: Score/); assert.deepEqual(good.errors, []);
});
