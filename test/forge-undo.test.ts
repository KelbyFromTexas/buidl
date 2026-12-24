// Undo takes back one change, and the model waits while you are on another page.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editNode, emptyDoc, fromRecipe, Store, type Doc } from '../web/src/forge/doc.ts';
import { holder, unsaved } from '../web/src/forge/held.ts';
import { SWORD } from './forge-models.ts';

const sword = fromRecipe(SWORD), mat = sword.mats[0]!.id;
const paint = (d: Doc, change: { color?: string; rough?: number }): Doc => ({ ...d, mats: d.mats.map((m) => (m.id === mat ? { ...m, ...change } : m)) });
/** A store with a model open in it and a clock that only moves when told to. */
function opened() {
  let time = 1000;
  const s = new Store(emptyDoc(), () => time);
  s.set(sword);
  return { s, wait: (ms: number) => { time += ms; }, color: (c: string) => s.set(paint(s.doc, { color: c }), `mat:${mat}:color`), rough: (r: number) => s.set(paint(s.doc, { rough: r }), `mat:${mat}:rough`) };
}
const colorOf = (d: Doc) => d.mats.find((m) => m.id === mat)!.color;

test('undo after a colour change brings back the old colour and keeps the model', () => {
  const { s, color } = opened();
  color('#aa0000');
  s.undo();
  assert.equal(s.doc, sword);
  s.redo();
  assert.equal(colorOf(s.doc), '#aa0000');
});

test('twenty slider moves are one step, a pause or another field makes a second', () => {
  const { s, wait, color, rough } = opened();
  for (let i = 1; i <= 20; i++) { wait(700); rough(i / 100); }
  assert.equal(s.past.length, 2);
  wait(801); rough(0.5);
  assert.equal(s.past.length, 3);
  wait(10); color('#112233');
  assert.equal(s.past.length, 4);
  wait(10); rough(0.6);
  assert.equal(s.past.length, 5);
  s.undo(); s.undo(); s.undo();
  assert.equal(s.doc.mats.find((m) => m.id === mat)!.rough, 0.2);
  s.undo();
  assert.equal(s.doc, sword);
});

test('the parts of a drag are one step', () => {
  const { s } = opened(), id = sword.nodes[0]!.id;
  for (let i = 0; i < 5; i++) s.set(editNode(s.doc, id, { pivot: [i, 0, 0] }), i > 0);
  assert.equal(s.past.length, 2);
  s.undo();
  assert.equal(s.doc, sword);
});

test('keeping a version, undo and any other change end a joined change', () => {
  const { s, color } = opened();
  color('#000001'); s.keep('one'); color('#000002');
  assert.equal(s.past.length, 3);
  s.undo(); color('#000003');
  assert.equal(s.past.length, 3);
  assert.equal(s.future.length, 0);
  s.set({ ...s.doc, name: 'Blade' }); color('#000004');
  assert.equal(s.past.length, 5);
});

test('the same values again are no step, and there are at most 80 steps', () => {
  const { s, color } = opened();
  s.set(paint(s.doc, { color: colorOf(s.doc) }));
  s.set({ ...s.doc, nodes: s.doc.nodes.map((n) => ({ ...n, mesh: { ...n.mesh, position: n.mesh.position.slice() } })) });
  color(colorOf(s.doc));
  assert.equal(s.past.length, 1);
  assert.equal(s.doc, sword);
  for (let i = 0; i < 100; i++) s.set({ ...s.doc, name: `n${i}` });
  assert.equal(s.past.length, 80);
});

test('the model is held for one account, goes along when a guest signs in, and nobody else gets it', () => {
  const listening: ((e: Event) => void)[] = [];
  const tab = { addEventListener: (_: string, f: any) => { listening.push(f); }, removeEventListener: (_: string, f: any) => { listening.splice(listening.indexOf(f), 1); } };
  const asks = () => listening.some((f) => { const e = new Event('beforeunload', { cancelable: true }); f(e); return e.defaultPrevented; });
  const kept = holder(tab as any), first = kept.take(null);
  assert.equal(asks(), false);
  first.store.set(sword);
  assert.ok(unsaved(first.store));
  assert.equal(asks(), true);
  kept.account('ann');
  assert.equal(kept.take('ann').store, first.store);
  assert.equal(kept.take('ann').store.past.length, 1);
  assert.equal(listening.length, 1);
  first.store.saved = first.store.doc;
  assert.equal(asks(), false);
  first.store.set({ ...first.store.doc, name: 'Mine' });
  kept.account(null); // signed out
  assert.equal(listening.length, 0);
  const other = kept.take('bob');
  assert.notEqual(other.store, first.store);
  assert.notEqual(other.key, first.key);
  assert.equal(other.store.doc.nodes.length, 0);
  assert.notEqual(kept.take('cat').store, other.store);
  assert.equal(listening.length, 1);
});
