// Unsaved code: kept over a reload for the same account only, and carried over to a newer version when
// only the arrangement changed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readLayout, writeLayout } from '../engine/layout.js';
import { readTweaks, writeTweaks } from '../engine/tweaks.js';
import { draftBook, draftKeeper, draftKey, parseDraft, rebase, shift, type CodeEdit } from '../web/src/code-draft.ts';

const memory = () => {
  const map = new Map<string, string>();
  let writes = 0, full = false;
  return {
    map,
    get writes() { return writes; },
    set full(v: boolean) { full = v; },
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error('full'); writes++; map.set(k, v); },
    removeItem: (k: string) => void map.delete(k),
  };
};
const GAME = "export default function setup(world) {\n  world.kit.sky();\n  // export const layout = {\"nope\":1};\n  const hint = 'export const tweaks = {\"speed\":3};';\n}\n";
const at = (x: number) => ({ added: [{ id: 'a1', what: 'tree', x, z: 2 }] });
const typed = (saved: string, text = saved.replace('sky()', 'sky(); // mine')): CodeEdit => ({ version: 3, saved, text });

test('a draft is stored for its account and game, and broken data is ignored', () => {
  const store = memory();
  const keeper = draftKeeper(() => store);
  const edit = typed(GAME);
  keeper.now(draftKey('ann', 'g1'), edit);
  assert.deepEqual(keeper.read(draftKey('ann', 'g1')), edit);
  assert.equal(keeper.read(draftKey('bob', 'g1')), null);
  assert.equal(keeper.read(draftKey('ann', 'g2')), null);
  assert.notEqual(draftKey('a:b', 'c'), draftKey('a', 'b:c'));
  keeper.now(draftKey('ann', 'g1'), { ...edit, text: edit.saved }); // saved or discarded
  assert.equal(store.map.size, 0);
  for (const bad of [null, '', '{', 'null', '[]', '{"version":"3","saved":"a","text":"b"}', '{"version":3,"saved":"a"}', '{"version":3,"saved":"a","text":"a"}']) assert.equal(parseDraft(bad), null, String(bad));
});

test('typing is written once per pause, and a full storage is noticed', async () => {
  const store = memory();
  const waiting: boolean[] = [];
  const keeper = draftKeeper(() => store, 10, (w) => waiting.push(w));
  for (const text of ['a', 'ab', 'abc']) keeper.later('k', { version: 1, saved: '', text });
  assert.equal(store.writes, 0);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(store.writes, 1);
  assert.equal(keeper.read('k')?.text, 'abc');
  assert.equal(waiting.at(-1), false);
  store.full = true;
  keeper.later('k', { version: 1, saved: '', text: 'abcd' });
  assert.equal(keeper.atRisk(), true);
  assert.equal(waiting.at(-1), true);
  keeper.now('k', { version: 2, saved: 'abcd', text: 'abcd' });
  assert.equal(keeper.atRisk(), false);
  const blocked = draftKeeper(() => { throw new Error('blocked'); });
  assert.equal(blocked.read('k'), null);
  blocked.now('k', { version: 1, saved: '', text: 'x' });
  assert.equal(blocked.atRisk(), true);
});

/** The rebased text is mine with the newer blocks, and nothing else is different. */
function carried(saved: string, newer: string, mine = typed(saved)) {
  const done = rebase(mine, { version: 4, code: newer });
  assert.ok(done);
  assert.equal(done.edit.version, 4);
  assert.equal(done.edit.saved, newer);
  assert.deepEqual(readLayout(done.edit.text), readLayout(newer));
  assert.deepEqual(readTweaks(done.edit.text), readTweaks(newer));
  const unblocked = (code: string) => writeTweaks(writeLayout(code, {}), {}).replace(/^export const (layout|tweaks) = \{\};$/gm, '').replace(/\n{2,}/g, '\n').trim();
  assert.equal(unblocked(done.edit.text), unblocked(mine.text));
  return done;
}

test('only the layout or only the tweaks changed: my text gets the new blocks', () => {
  const saved = writeTweaks(writeLayout(GAME, at(1)), { speed: 9 });
  const moved = carried(saved, writeLayout(saved, at(50)));
  assert.equal(moved.edit.text, typed(saved).text.replace('"x":1', '"x":50'));
  const set = carried(saved, writeTweaks(saved, { speed: 12 }));
  assert.equal(set.edit.text, typed(saved).text.replace('{"speed":9}', '{"speed":12}'));
  carried(saved, writeLayout(saved, {})); // the arrangement was cleared
});

test('code without any block yet gets the blocks added', () => {
  carried(GAME, writeLayout(GAME, at(1)));
  const both = writeTweaks(writeLayout(GAME, at(1)), { sky: 'night' });
  assert.equal(carried(GAME, both, typed(GAME, GAME)).edit.text, both);
  const done = carried(GAME, both, typed(GAME, GAME + 'function more() {}\n'));
  assert.ok(done.edit.text.startsWith(GAME + 'function more() {}\n'));
});

test('nothing is merged when the code changed, or when I changed a block myself', () => {
  const saved = writeLayout(GAME, at(1));
  const newer = { version: 4, code: writeLayout(saved, at(50)) };
  assert.equal(rebase(typed(saved), { version: 4, code: newer.code.replace('sky()', 'sky(1)') }), null);
  assert.equal(rebase(typed(saved), { version: 4, code: newer.code.replace('"speed":3', '"speed":4') }), null, 'text in a string is code');
  assert.equal(rebase(typed(saved, saved.replace('"x":1', '"x":7')), newer), null);
  assert.equal(rebase(typed(GAME, writeLayout(GAME, at(9))), newer), null, 'a block I wrote where there was none');
  assert.equal(rebase(typed(saved, saved.replace('layout = {"added"', 'layout = {oops "added"')), newer), null);
  assert.equal(rebase(typed(GAME, GAME + 'const s = `not closed'), newer), null, 'the open string would swallow the block');
  // somebody else saved exactly what I have: nothing is left to save
  const same = typed(saved);
  assert.deepEqual(rebase(same, { version: 5, code: same.text })?.edit, { version: 5, saved: same.text, text: same.text });
});

test('the cursor stays on the same text when lines before it come or go', () => {
  const block = (x: number) => `export const layout = ${JSON.stringify(at(x))};`;
  const saved = `${block(1)}\nconst a = 1;\nconst b = 2;\n`;
  const mine = typed(saved, saved.replace('b = 2', 'b = 3'));
  for (const code of [saved.replace(block(1), block(1234)), saved.replace(`${block(1)}\n`, '')]) {
    const done = rebase(mine, { version: 4, code });
    assert.ok(done);
    const pos = shift(mine.text.indexOf('b = 3'), done.changes);
    assert.equal(done.edit.text.slice(pos, pos + 5), 'b = 3');
  }
  assert.equal(shift(2, [{ from: 5, to: 9, length: 0 }]), 2);
  assert.equal(shift(7, [{ from: 5, to: 9, length: 1 }]), 6);
  assert.equal(shift(12, [{ from: 5, to: 9, length: 10 }]), 18);
});

test('the studio is told when code is not saved: typing, saving, typing back, discard, reload, other account', () => {
  const store = memory();
  let reads = 0;
  const tab = () => draftBook(draftKeeper(() => ({ ...store, getItem: (k: string) => (reads++, store.getItem(k)) })));
  const book = tab(), ann = draftKey('ann', 'g1');
  let told = 0;
  const stop = book.subscribe(() => told++);
  assert.equal(book.unsaved(ann), false);
  assert.equal(book.unsaved(ann), false);
  assert.equal(reads, 1, 'storage is read once, not on every render');
  const set = (text: string, version = 3, saved = GAME, typing = false) => book.set(ann, { version, saved, text }, typing);
  set(GAME + '1', 3, GAME, true);
  assert.equal(book.unsaved(ann), true, 'at the first character, before anything is written');
  assert.equal(told, 1);
  set(GAME, 3, GAME, true);
  assert.equal(book.unsaved(ann), false, 'typed back');
  set(GAME + '1');
  set(GAME + '1', 4, GAME + '1');
  assert.equal(book.unsaved(ann), false, 'saved, or made equal by a newer version');
  set(GAME + '2');
  set(GAME);
  assert.equal(book.unsaved(ann), false, 'discarded');
  set(GAME + '3');
  assert.equal(book.unsaved(draftKey('bob', 'g1')), false, 'another account');
  assert.equal(book.unsaved(draftKey('ann', 'g2')), false);
  const reloaded = tab();
  assert.equal(reloaded.unsaved(ann), true, 'still there after a reload');
  assert.equal(reloaded.open(ann).restored, true, 'and the editor says so, although the studio looked first');
  assert.equal(reloaded.open(ann).restored, false);
  stop();
  const was = told;
  set(GAME);
  assert.equal(told, was);
  const blocked = draftBook(draftKeeper(() => { throw new Error('blocked'); }));
  blocked.set(ann, { version: 1, saved: '', text: 'x' });
  assert.equal(blocked.unsaved(ann), true);
});

test('a save outlasts the editor that started it, and keeps what another editor types meanwhile', async () => {
  const book = draftBook(draftKeeper(() => memory()));
  const from = { version: 3, saved: 'a', text: 'ab' };
  for (const [typedOn, unsaved] of [['abc', true], ['a', true], ['ab', false]] as const) {
    book.set('k', from);
    let answer = () => {};
    const done = book.save('k', from, async (typed) => {
      await new Promise<void>((r) => { answer = r; });
      book.set('k', { version: 4, saved: from.text, text: typed().text });
      return '';
    });
    const reopened = book.open('k');
    assert.equal(reopened.saving, done);
    book.set('k', { ...reopened.edit!, text: typedOn });
    assert.equal(book.open('k').edit!.text, typedOn, 'also when that is what was saved before');
    answer();
    assert.deepEqual(await done, { edit: { version: 4, saved: 'ab', text: typedOn }, error: '' });
    assert.equal(book.unsaved('k'), unsaved);
    assert.equal(book.open('k').saving, undefined);
  }
  book.set('k', from);
  assert.deepEqual(await book.save('k', from, async () => 'No room'), { edit: from, error: 'No room' });
  assert.deepEqual(await book.save('k', from, async () => { throw new Error('Offline'); }), { edit: from, error: 'Offline' });
  assert.equal(book.unsaved('k'), true);
});
