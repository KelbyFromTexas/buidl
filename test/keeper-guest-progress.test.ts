// What was played before signing in moves to an account that has no save, and only there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keeper } from '../web/src/keeper.ts';
import { auth } from '../web/src/auth.ts';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
const saves = new Map<string, unknown>(); // "account game" -> save, as the server has it
const puts: string[] = [];
let failPuts = false;
globalThis.fetch = (async (path: string, init: RequestInit = {}) => {
  const account = auth.get().user!.id;
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const game = /games\/([^/]+)\/save/.exec(path)?.[1];
  if (!game) return reply({ avatar: {} });
  const key = `${account} ${game}`;
  if (init.method !== 'PUT') return reply({ data: saves.get(key) ?? null });
  puts.push(key);
  if (failPuts) return reply({ error: 'no' }, 500);
  saves.set(key, JSON.parse(String(init.body)).data);
  return reply({});
}) as typeof fetch;

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const signIn = (id: string) => auth.set({ user: { id, name: id }, mode: 'guest' });
const signOut = () => auth.set({ user: null, mode: null });
async function playAsGuest(game: string, data: unknown) {
  signOut();
  const guest = keeper(game, 'anon-1');
  await guest.load();
  guest.save(data);
}

test('a guest save is written at once and adopted by the account signed in mid-game', async () => {
  await playAsGuest('g1', { level: 4 });
  assert.equal(store.get('genie.save.g1'), '{"level":4}', 'written before any new keeper can load');
  signIn('ann');
  const mine = keeper('g1', 'ann');
  assert.deepEqual((await mine.load()).save, { level: 4 });
  await settle();
  assert.deepEqual(saves.get('ann g1'), { level: 4 });
  assert.equal(store.has('genie.save.g1'), false);
  signIn('ben');
  assert.equal((await keeper('g1', 'ben').load()).save, null, 'the next account gets nothing');
});

test('an existing account save is never replaced and the guest save is left alone', async () => {
  await playAsGuest('g2', { level: 9 });
  saves.set('ann g2', { level: 1 });
  signIn('ann');
  assert.deepEqual((await keeper('g2', 'ann').load()).save, { level: 1 });
  await settle();
  assert.deepEqual(saves.get('ann g2'), { level: 1 });
  assert.equal(store.get('genie.save.g2'), '{"level":9}');
});

test('when sending fails the progress is still played, kept, not given away, and sent with the next save', async () => {
  await playAsGuest('g3', { coins: 5 });
  signIn('ann');
  failPuts = true;
  const mine = keeper('g3', 'ann');
  assert.deepEqual((await mine.load()).save, { coins: 5 });
  await settle();
  assert.equal(store.get('genie.save.g3'), '{"coins":5}');
  signIn('ben');
  assert.equal((await keeper('g3', 'ben').load()).save, null);
  signIn('ann');
  failPuts = false;
  mine.save({ coins: 6 });
  mine.flush();
  await settle();
  assert.deepEqual(saves.get('ann g3'), { coins: 6 });
  assert.equal(store.has('genie.save.g3'), false);
});

test('empty, broken and oversized guest data is not sent', async () => {
  signIn('cat');
  const before = puts.length;
  for (const [game, raw] of [['n1', 'null'], ['n2', '{oops'], ['n3', JSON.stringify({ big: 'é'.repeat(9000) })]] as const) {
    store.set(`genie.save.${game}`, raw);
    assert.equal((await keeper(game, 'cat').load()).save, null);
    await settle();
    assert.equal(store.get(`genie.save.${game}`), raw);
  }
  assert.equal(puts.length, before);
});
