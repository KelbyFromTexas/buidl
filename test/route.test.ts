import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cacheKey, recall, remember } from '../genie/cache.ts';
import { spentToday, summary } from '../genie/metrics.ts';
import { isDown, price } from '../genie/cost.ts';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as THREE from 'three';
import { applyTweaks, readTweaks, writeTweaks } from '../engine/tweaks.js';
import { createWorld } from '../engine/runtime.js';
import { runCliWish } from '../genie/cli.ts';
import { applyBlocks } from '../genie/code.ts';
import { planWish, ruleRoute } from '../genie/route.ts';

const field = await readFile(new URL('../games-templates/field/game.js', import.meta.url), 'utf8');

test('common wishes change a setting with no model, and repeat from where they are', () => {
  const once = ruleRoute('Please make me jump much higher!', field)!;
  assert.equal(once.route, 'instant');
  assert.equal(once.tweaks!.jump, 15.3);
  const again = ruleRoute('jump higher', writeTweaks(field, once.tweaks))!;
  assert.ok((again.tweaks!.jump as number) > 15.3);
  assert.deepEqual(ruleRoute('make it a sunset', field)!.tweaks, { sky: 'sunset' });
  assert.deepEqual(ruleRoute('make it snow', field)!.tweaks, { weather: 'snow' });
  assert.equal(ruleRoute('low gravity', field)!.tweaks!.gravity, 8.8);
  for (const more of ['make me jump higher when I hit a crate', 'make it a sunset with fireworks', 'add a dragon']) {
    assert.equal(ruleRoute(more, field), null, more);
  }
  const rewrites = field.replace('update(world) {', 'update(world) {\n    world.controller.jump = 3;');
  assert.equal(ruleRoute('jump higher', rewrites), null, 'the game would overwrite it');
});

test('a model routes the rest, can only set known settings, and cannot break a wish', async () => {
  const plan = (reply: string) => planWish('something vague', field, async () => reply);
  assert.deepEqual((await plan('{"route":"instant","set":{"speed":999,"evil":1}}')).tweaks, { speed: 30 });
  assert.equal((await plan('{"route":"instant","set":{"evil":1}}')).route, 'fast');
  assert.equal((await plan('{"route":"fast"}')).route, 'fast');
  assert.equal((await plan('no idea')).route, 'deep');
  assert.equal((await planWish('x', field, async () => { throw new Error('down'); })).route, 'deep');
});

test('settings are one line of the game, and apply to a running world', () => {
  const code = writeTweaks(writeTweaks(field, { speed: 9 }), { speed: 11, sky: 'night', junk: true });
  assert.equal(code.match(/export const tweaks/g)!.length, 1);
  assert.deepEqual(readTweaks(code), { speed: 11, sky: 'night' });
  const world = createWorld({ THREE, headless: true });
  world.me.pos.set(5, 0, 5);
  applyTweaks(world, readTweaks(code));
  assert.equal(world.controller.speed, 11);
  assert.equal(world.me.pos.x, 5, 'nothing restarted');
});

test('edit blocks change only what they name', async () => {
  const reply = 'Done.\n<<<<<<< SEARCH\nconst b = 2;\n=======\nconst b = 3; // $&\n>>>>>>> REPLACE\n';
  assert.deepEqual(applyBlocks('const a = 1;\nconst b = 2;\n', reply), { code: 'const a = 1;\nconst b = 3; // $&\n', text: 'Done.' });
  assert.throws(() => applyBlocks('nothing', reply), /not found/);
  const replies = ['<<<<<<< SEARCH\nnot there\n=======\nx\n>>>>>>> REPLACE', reply];
  const done = await runCliWish(
    { gameId: 'g', code: 'export default {};\nconst b = 2;\n', wish: 'three', history: [], onEvent: () => {} },
    { ask: async () => replies.shift()!, test: async () => ({ ok: true, errors: [] }) },
  );
  assert.match(done.code, /const b = 3/);
});

test('the genie keeps notes, shows a plan, and fixes what the screenshot shows', async () => {
  const plan = await planWish('a whole new game mode', field, async () => '{"route":"deep","plan":["Build the arena","Add rounds"]}');
  assert.deepEqual(plan.steps, ['Build the arena', 'Add rounds']);
  const inputs: string[] = [];
  const replies = [
    'Done.\nREMEMBER: the owner likes blue\n<<<<<<< SEARCH\nconst b = 2;\n=======\nconst b = 3;\n>>>>>>> REPLACE',
    '<<<<<<< SEARCH\nconst b = 3;\n=======\nconst b = 4;\n>>>>>>> REPLACE',
  ];
  const done = await runCliWish(
    { gameId: 'g', code: 'export default {};\nconst b = 2;\n', wish: 'w', history: [], memory: ['no <violence>'], onEvent: () => {} },
    { ask: async (_s, input) => (inputs.push(input), replies.shift()!), test: async () => ({ ok: true, errors: [], screenshot: Buffer.from('x') }), review: true },
  );
  assert.match(inputs[0]!, /<project_memory>\n- no  violence>/);
  assert.match(done.code, /const b = 4/);
  assert.deepEqual(done.remember, ['the owner likes blue']);
  assert.equal(done.summary, 'Done.');
});

test('objects are added by name, in batches, and only the new ones appear', () => {
  const one = ruleRoute('add 10 sheep and make it night', field)!;
  assert.deepEqual(one.tweaks, { add: [{ what: 'sheep', n: 10 }], sky: 'night' });
  assert.equal(ruleRoute('add some trees', writeTweaks(field, one.tweaks))!.tweaks!.add!.length, 2);
  assert.equal(ruleRoute('add a dragon', field), null);
  assert.equal(ruleRoute('add a house and a moat', field), null);
  assert.deepEqual(readTweaks(writeTweaks('', { add: [{ what: 'house', n: 99 }, { what: '__proto__', n: 1 }] })), { add: [{ what: 'house', n: 4 }] });
  const made: string[] = [];
  const world: any = { controller: {}, kit: { tree: () => made.push('tree'), herd: (w: string, o: { count: number }) => made.push(`${w}x${o.count}`) } };
  const first = applyTweaks(world, { add: [{ what: 'sheep', n: 3 }] });
  applyTweaks(world, { add: [{ what: 'sheep', n: 3 }, { what: 'tree', n: 2 }] }, first);
  assert.deepEqual(made, ['sheepx3', 'tree', 'tree']);
});

test('a finished wish is reused once per other game, and only for identical input', async () => {
  process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), 'cache-'));
  const o = { gameId: 'a', code: field, wish: 'A boss!', history: [], onEvent: () => {} };
  const key = await cacheKey(o);
  assert.equal(await cacheKey({ ...o, gameId: 'b' }), key);
  assert.notEqual(await cacheKey({ ...o, gameId: 'b', wish: ' a boss ' }), key);
  assert.notEqual(await cacheKey({ ...o, code: `${field} ` }), key);
  await remember(key, 'a', { code: 'x', summary: 's' });
  assert.equal(await recall(key, 'a'), null, 'asking again means trying again');
  assert.equal((await recall(key, 'b'))!.code, 'x');
  assert.equal(await recall(key, 'b'), null);
  const s = await summary(path.join(process.env.DATA_DIR, 'none'));
  assert.equal(s.wishes, 0);
});

test('calls are priced, the day is totted up, and only outages change model', async () => {
  assert.equal(price('claude-opus-5-6', { input: 1e6, output: 1e6, cacheRead: 0 }), 24);
  assert.ok(price('something-new', { input: 1, output: 0, cacheRead: 0 }) > price('claude-opus-5-6', { input: 1, output: 0, cacheRead: 0 }));
  const dir = await mkdtemp(path.join(tmpdir(), 'spend-'));
  const file = path.join(dir, 'm.jsonl');
  await writeFile(file, [{ at: Date.now(), cost: 0.5 }, { at: Date.now() - 2 * 86_400_000, cost: 9 }, { at: Date.now() }].map((r) => JSON.stringify(r)).join('\n') + '\nbroken\n');
  assert.equal(await spentToday(file), 0.5);
  assert.ok(isDown(new Error('The claude CLI reported an error: overloaded')));
  assert.ok(!isDown(new Error('The Genie will not grant that wish.')));
});
