import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { findAddons, installAddon, removeAddon, withAddons } from '../engine/addons.js';
import { learn, library } from '../genie/library.ts';
import { planWish, ruleAddon } from '../genie/route.ts';

const block = `//#addon hoop-race: Hoop race
export const addon_hoop_race = { options: { hoops: 10 }, setup(w, o) { w.log.push(\`setup \${o.hoops}\`); }, update(w) { w.log.push('tick'); } };
//#end hoop-race`;
const game = 'export default { setup() {}, update() {} };\n';
const written = `${game}\n${block}\n`;

test('add-ons are copied between games by name, and removed', async () => {
  const [addon] = findAddons(written);
  assert.equal(addon!.title, 'Hoop race');
  const other = installAddon(game, addon!);
  assert.equal(findAddons(installAddon(other, addon!)).length, 1);
  assert.equal(removeAddon(other, 'hoop-race').trim(), game.trim());
  assert.equal(ruleAddon('Add a hoop race!', game, [addon!])!.code, other);
  assert.equal(ruleAddon('remove the hoop race', other, [])!.code!.trim(), game.trim());
  assert.equal(ruleAddon('add a hoop race with a moat', game, [addon!]), null);
  const said = await planWish('a ring flying contest, 5 rings', game, async () => '{"route":"addon","name":"hoop-race","set":{"hoops":5,"x<":1}}', undefined, [addon!]);
  assert.match(said.code!, /export const options_hoop_race = \{"hoops":5\};/);
});

test('the engine runs them with their options, and a broken one stops alone', async () => {
  const world = { log: [] as string[] };
  const errors: unknown[] = [];
  const mod = await import(`data:text/javascript,${encodeURIComponent(`${written}export const options_hoop_race = { hoops: 3 };\nexport const addon_bad = { update() { throw new Error('x'); } };`)}`);
  const run = withAddons(mod.default, mod, (e) => errors.push(e));
  await run.setup(world);
  run.update(world, 0.02);
  run.update(world, 0.02);
  assert.deepEqual(world.log, ['setup 3', 'tick', 'tick']);
  assert.equal(errors.length, 1);
});

test('only new blocks that pass alone are kept, and only for their owner', async () => {
  process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'addons-'));
  const tried: string[] = [];
  const passes = async (code: string) => (tried.push(code), { ok: true, errors: [] });
  assert.deepEqual(await learn('ann', written, game, passes), ['hoop-race']);
  assert.match(tried[0]!, /Add-on check/);
  assert.deepEqual(await learn('ann', written, written, passes), []);
  assert.deepEqual(await learn('bob', written, game, async () => ({ ok: false, errors: ['x'] })), []);
  assert.equal((await library('ann')).length, 1);
  assert.equal((await library('bob')).length, 0);
});

test('a plan is a short list of wishes, and nothing else gets through', async () => {
  const { planSteps } = await import('../genie/plan.ts');
  assert.deepEqual(await planSteps('g', async () => 'Sure: ["Build the arena", "", 4, "Add rounds"]'), ['Build the arena', 'Add rounds']);
  assert.deepEqual(await planSteps('g', async () => 'no'), []);
});

test('the genie wanders off by himself, works where he is and never gets lost', async () => {
  const { roam } = await import('../engine/genie.js');
  const me = { x: 0, z: 0 }, ahead = { x: 0, z: -1 };
  let n = 7;
  const rand = () => (n = (n * 48271) % 2147483647) / 2147483647;
  const g = { x: 1.8, z: 0, goal: null as null | { x: number; z: number }, rest: 0, home: null as null | { x: number; z: number } };
  const far = () => Math.hypot(g.x - me.x, g.z - me.z);
  let most = 0;
  const spots = new Set<string>();
  for (let i = 0; i < 1800; i++) {
    roam(g, 1 / 30, me, ahead, false, rand);
    most = Math.max(most, far());
    spots.add(`${g.goal!.x},${g.goal!.z}`);
  }
  assert.ok(spots.size >= 4 && most > 6 && most < 20, `${spots.size} spots, ${most}`);
  // a wish: the player runs off, and he goes about his work around the place where he was
  const desk = { x: g.x, z: g.z }, seen = new Set<string>();
  let strayed = 0, still = 0;
  for (let i = 0; i < 1800; i++) {
    me.x += 5 / 30;
    const was = { x: g.x, z: g.z };
    roam(g, 1 / 30, me, ahead, true, rand);
    strayed = Math.max(strayed, Math.hypot(g.x - desk.x, g.z - desk.z));
    if (g.x === was.x && g.z === was.z) still++;
    seen.add(`${g.goal!.x},${g.goal!.z}`);
  }
  assert.ok(strayed > 1 && strayed <= 6.01, `strayed ${strayed}`);
  assert.ok(seen.size >= 4 && still > 600, `${seen.size} spots, still for ${still}`);
  assert.ok(far() > 200, 'the player was not followed');
  // done: he comes looking again
  for (let i = 0; i < 900; i++) roam(g, 1 / 30, me, ahead, false, rand);
  assert.ok(far() < 25);
  g.x = me.x + 200;
  for (let i = 0; i < 400; i++) roam(g, 1 / 30, me, ahead, false, rand);
  assert.ok(far() < 25);
});
