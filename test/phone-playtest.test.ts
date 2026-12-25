import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { testGame } from '../genie/test-game.ts';
import type { TestResult } from '../genie/test-game.ts';

// The tester on a phone-sized screen, against the real engine in local Chrome. No model is involved.
const PHONE = { viewport: { width: 390, height: 844 } };
const game = (setup: string, update = '', extra = '') => `export default { title: 'phone', setup(world) { world.kit.terrain({ hills: 0 }); ${setup} },
  update(world) { ${update} } };\n${extra}`;
const phoneLine = (r: TestResult) => r.gameplay!.checks.find((c) => c.name === 'Phone controls');
const chrome = async () => {
  try { await (await launchChrome()).close(); return true; }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return false; }
};
const skip = !(await chrome()) && 'Chrome-compatible browser not available';

test('a phone test has touch, moves by the stick and presses the buttons', { skip, timeout: 120_000 }, async () => {
  const moving = game(`if (!world.input.touch) throw new Error('no touch');`);
  const moved = await testGame(moving, PHONE);
  assert.deepEqual(moved.errors, []);
  // no key is ever pressed on a phone, so only the stick can have moved the player
  assert.equal(moved.gameplay!.checks.find((c) => c.name === 'Player movement observation')!.status, 'passed');
  assert.match(phoneLine(moved)!.detail, /^The stick and \d+ buttons were pressed with touch\.$/);

  const broken = game(`world.hud.button('KeyF', 'DASH');`, `if (world.input.pressed('KeyF') && world.input.touch) throw new Error('dash is broken');`);
  const phone = await testGame(broken, PHONE);
  assert.equal(phone.ok, false);
  assert.match(phone.errors.join(), /dash is broken/);

  const desk = game(`world.hud.button('KeyG', 'DASH');`, `if (world.input.touch) throw new Error('touch at the standard size'); if (world.input.pressed('KeyG')) throw new Error('pressed');`);
  const standard = await testGame(desk);
  assert.deepEqual(standard.errors, []);
  assert.deepEqual(standard.gameplay!.checks.map((c) => c.name), ['Simulation progress', 'Player movement observation', 'State / HUD observation', 'Objective completion']);
  const wide = await testGame(desk, { viewport: { width: 800, height: 450 } });
  assert.deepEqual(wide.errors, []);
  assert.equal(phoneLine(wide), undefined);
});

test('a key with no button on a phone is named, without failing the game', { skip, timeout: 120_000 }, async () => {
  const read = `if (world.input.pressed('KeyF')) world.hud.text('f', 'dashed');`;
  const without = await testGame(game('', read), PHONE);
  assert.equal(without.ok, true, without.errors.join());
  assert.equal(phoneLine(without)!.status, 'unverified');
  assert.match(phoneLine(without)!.detail, /no button on a phone: F\./);
  const withButton = await testGame(game(`world.hud.button('KeyF', 'DASH');`, read), PHONE);
  assert.equal(phoneLine(withButton)!.status, 'passed', phoneLine(withButton)!.detail);
  // the finger on that button really is the key
  assert.equal(withButton.gameplay!.checks.find((c) => c.name === 'State / HUD observation')!.status, 'passed');
  // a button whose name is computed is only known from the page
  const computed = await testGame(game(`const key = 'Key' + 'F'; world.hud.button(key, 'DASH');`, read), PHONE);
  assert.equal(phoneLine(computed)!.status, 'passed', phoneLine(computed)!.detail);
});

test('contract steps keep working by key and by tap, and stay last', { skip, timeout: 120_000 }, async () => {
  const contract = { version: 1, steps: [
    { name: 'Key step', key: 'KeyF', expect: { shared: 'keys', equals: 1 } },
    { name: 'Click step', click: [0.5, 0.4], holdMs: 600, expect: { shared: 'clicks', equals: 1 } },
  ] };
  const code = game('', `if (!world.isHost) return; world.shared.keys ??= 0; world.shared.clicks ??= 0;
    if (world.input.pressed('KeyF')) world.shared.keys++; if (world.input.mouse.clicked) world.shared.clicks++;`,
    `export const playtest = ${JSON.stringify(contract)};`);
  const result = await testGame(code, PHONE);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.gameplay!.checks.slice(-3).map((c) => [c.name, c.status]),
    [['Phone controls', 'unverified'], ['Key step', 'passed'], ['Click step', 'passed']]);
});

test('the same seed presses the same things in the same order', { skip, timeout: 180_000 }, async () => {
  // The first presses are told as errors: that is the one thing a test hands back in order.
  const code = game(`for (const k of 'FGRT') world.hud.button('Key' + k, k); world.controller.emotes = false; this.n = 0;`,
    `for (const k of 'FGRT') if (world.input.pressed('Key' + k) && this.n < 6) console.error('press ' + this.n++ + ' ' + k);`);
  const presses = async (seed: number) => (await testGame(code, { ...PHONE, bot: 8, seed })).errors.map((e) => /press \d \w/.exec(e)?.[0]);
  const first = await presses(7);
  assert.equal(first.length, 6, String(first));
  assert.deepEqual(await presses(7), first);
});

test('the starter games pass on a phone', { skip, timeout: 180_000 }, async () => {
  for (const name of ['blank', 'field', 'colossus']) {
    const code = await readFile(new URL(`../games-templates/${name}/game.js`, import.meta.url), 'utf8');
    const result = await testGame(code, PHONE);
    assert.deepEqual(result.errors, [], name);
    assert.ok(phoneLine(result), name);
    console.log(name, phoneLine(result)!.status, phoneLine(result)!.detail);
  }
});
