// A visitor who is not signed in keeps one name per tab, and a new id on every page load.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const storage = () => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
  };
};
const tab = storage();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage() });
const useTab = (value: unknown) => Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => value });
useTab(tab);

// a new copy of the module is what a reload gives the page
let loads = 0;
const load = (): Promise<typeof import('../web/src/auth.ts')> => import(`${'../web/src/auth.ts'}?load=${loads++}`);
const SHAPE = /^[A-Z][a-z]+ [A-Z][a-z]+ [1-9][0-9]$/;

test('the same name after a reload, with a new id each load', async () => {
  const first = (await load()).playerFor(null);
  const again = (await load()).playerFor(null);
  assert.match(first.name, SHAPE);
  assert.equal(again.name, first.name);
  assert.notEqual(again.id, first.id);
});

test('the name suggested when signing in leaves the tab name alone', async () => {
  const auth = await load();
  const name = auth.playerFor(null).name;
  for (let i = 0; i < 5; i++) auth.randomName();
  assert.equal((await load()).playerFor(null).name, name);
});

test('damaged or foreign stored text is ignored', async () => {
  (await load()).playerFor(null);
  const [key] = [...tab.map.keys()];
  for (const bad of ['', 'Admin', 'Brass Fox 7', 'Brass Fox 05', 'Brass Fox 123', ' Brass Fox 42', 'Brass Fox 42\n', 'Brass Cat 42', '{"name":"x"}', '<b>Brass Fox 42</b>']) {
    tab.setItem(key!, bad);
    const name = (await load()).playerFor(null).name;
    assert.match(name, SHAPE);
    assert.notEqual(name, bad);
    assert.equal(tab.getItem(key!), name);
  }
  tab.setItem(key!, 'Brass Fox 42');
  assert.equal((await load()).playerFor(null).name, 'Brass Fox 42');
});

test('a signed-in name wins, and signing out returns to the tab name', async () => {
  const auth = await load();
  const before = auth.playerFor(auth.auth.get().user);
  auth.adoptSession('token', { id: 'u1', name: 'Ada' });
  assert.deepEqual(auth.playerFor(auth.auth.get().user), { id: 'u1', name: 'Ada' });
  await auth.signOut();
  assert.deepEqual(auth.playerFor(auth.auth.get().user), before);
});

test('blocked storage still gives a name', async () => {
  for (const blocked of [undefined, { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } }]) {
    useTab(blocked);
    const auth = await load();
    const player = auth.playerFor(null);
    assert.match(player.name, SHAPE);
    assert.equal(auth.playerFor(null), player);
  }
  useTab(tab);
});
