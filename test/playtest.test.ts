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

test('two players join, and a bug only the second one hits is found', { timeout: 120_000 }, async () => {
  const { testDuo } = await import('../genie/duo.ts');
  const game = (extra: string) => `export default { title: 't', setup(world) { world.kit.terrain(); },
    update(world) { if (world.isHost) world.shared.n = 1; ${extra} } };`;
  const good = await testDuo(game(''), 3);
  assert.deepEqual(good.errors, []);
  assert.equal(good.players, 2);
  assert.ok(good.messages.shared! > 0 && good.messages.state! > 0);
  const still = await testDuo(`export default { title: 't', setup() {}, update(world) { world.me.pos.set(0, 0, 0); } };`, 3);
  assert.deepEqual(still.errors, [], 'players who never move are not called too slow');
  const bad = await testDuo(game(`if (!world.isHost && world.players.size) throw new Error('guest bug');`), 3);
  assert.match(bad.errors.join(), /Player 2: .*guest bug/);
});
