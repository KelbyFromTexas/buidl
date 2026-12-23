import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testGame } from '../genie/test-game.ts';

test('a bot finds what only long play reaches, and counts the drawing', { timeout: 120_000 }, async () => {
  const late = `export default { title: 't', setup(world) { world.kit.terrain(); this.t = 0; },
    update(world, dt) { if ((this.t += dt) > 3) throw new Error('late bug'); } };`;
  const bad = await testGame(late, { bot: 8 });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join(), /late bug/);
  const good = await testGame(`export default { title: 't', setup(world) { world.kit.terrain(); }, update() {} };`, { bot: 3 });
  assert.equal(good.ok, true);
  assert.ok(good.stats!.calls > 0 && good.stats!.triangles > 0);
});
