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
