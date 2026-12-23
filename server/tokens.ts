// A game's token: what the owner set up (treasury, items, doors, rewards), and who bought or earned what.
// The chain moves the money. This file remembers the exact transaction it asked for, and hands over an item only when
// that very transaction has landed.
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as k from '@solana/kit';
import type { User } from './auth.ts';
import { units } from './chain.ts';
import type { Chain, Prepared } from './chain.ts';
import { HttpError } from './errors.ts';
import { dataDir, isId, newId, readJson, withLock, writeAtomic } from './files.ts';
import { cleanText } from './store.ts';
import type { Game } from './store.ts';
import { walletsOf } from './wallets.ts';

export type Item = { id: string; title: string; price: string; burn: boolean; needs: string[]; once: boolean };
export type Gate = { id: string; title: string; mint: string; min: string };
export type Reward = { id: string; title: string; amount: string; perDay: number };
export type Settings = {
  network: string; mint: string; name: string; symbol: string; decimals: number; treasury: string | null;
  door: string | null; rewardsPerDay: number; items: Item[]; gates: Gate[]; rewards: Reward[];
};
type Order = {
  id: string; kind: 'buy' | 'claim'; user: string; wallet: string; what: string; amount: string; network: string;
  hash: string; lastValid: string; signature?: string; status: 'open' | 'sent' | 'done' | 'failed' | 'expired'; at: number;
  took: string[]; // items used up by it, given back when it falls through
};
type Book = { orders: Record<string, Order>; owned: Record<string, Record<string, number>> };

const MAX = 40;
const DAY = 86_400_000;
const file = (id: string, what = '') => { if (!isId(id)) throw new HttpError(404, 'No such game'); return path.join(dataDir(), 'tokens', `${id}${what}.json`); };
export const settings = (gameId: string) => readJson<Settings | null>(file(gameId), null);
const book = (gameId: string) => readJson<Book>(file(gameId, '.book'), { orders: {}, owned: {} });
/** Changes the book under a lock, so two requests can never count on the same thing. */
const inBook = <T>(gameId: string, fn: (b: Book) => T | Promise<T>): Promise<T> => withLock(`book:${gameId}`, async () => {
  const b = await book(gameId);
  const now = Date.now();
  for (const o of Object.values(b.orders)) if ((o.status === 'open' && now - o.at > 10 * 60_000) || (/failed|expired/.test(o.status) && now - o.at > 7 * DAY)) delete b.orders[o.id];
  const r = await fn(b);
  await writeAtomic(file(gameId, '.book'), JSON.stringify(b));
  return r;
});
const messageHash = (wire: string) => {
  try {
    const { messageBytes } = k.getTransactionDecoder().decode(Buffer.from(wire, 'base64'));
    return createHash('sha256').update(messageBytes as unknown as Uint8Array).digest('hex');
  } catch { throw new HttpError(400, 'That is not a transaction'); }
};

/** Each game has a small key of its own that can only spend what the owner allowed it. */
const rewardKeys = new Map<string, Promise<k.KeyPairSigner>>();
export function rewardKey(gameId: string): Promise<k.KeyPairSigner> {
  const f = file(gameId, '.key');
  let key = rewardKeys.get(f);
  if (!key) rewardKeys.set(f, key = (async () => {
    const saved = await readFile(f, 'utf8').catch(() => null);
    if (saved) return k.createKeyPairSignerFromBytes(new Uint8Array(JSON.parse(saved)));
    const pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) as CryptoKeyPair;
    const bytes = [...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).slice(-32), ...new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))];
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, JSON.stringify(bytes), { flag: 'wx', mode: 0o600 });
    await chmod(f, 0o600);
    return k.createKeyPairSignerFromBytes(new Uint8Array(bytes));
  })());
  return key;
}

export async function saveSettings(chain: Chain, owner: User, gameId: string, raw: Record<string, unknown>): Promise<Settings> {
  const t = await chain.token(raw.network, raw.mint);
  const list = (v: unknown, what: string): Record<string, unknown>[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > MAX || v.some((x) => typeof x !== 'object' || !x)) throw new HttpError(400, `At most ${MAX} ${what}`);
    const ids = v.map((x) => x.id);
    if (ids.some((id) => typeof id !== 'string' || !/^[a-z0-9-]{1,30}$/.test(id))) throw new HttpError(400, 'An id is small letters, digits and dashes');
    if (new Set(ids).size !== ids.length) throw new HttpError(400, `Two ${what} have the same id`);
    return v;
  };
  const amount = (v: unknown, decimals = t.decimals) => { units(v, decimals); return String(v); };
  const count = (v: unknown, max: number) => Math.min(max, Math.max(1, Math.round(Number(v)) || 1));
  const title = (x: Record<string, unknown>) => cleanText(x.title, 60) || String(x.id);
  const items: Item[] = list(raw.items, 'items').map((x) => ({
    id: String(x.id), title: title(x), price: Number(x.price) === 0 ? '0' : amount(x.price), burn: x.burn === true, once: x.once === true,
    needs: (Array.isArray(x.needs) ? x.needs : []).map(String).slice(0, 10),
  }));
  for (const i of items) {
    if (i.needs.some((n) => n === i.id || !items.some((o) => o.id === n))) throw new HttpError(400, `${i.title} needs something that is not in the list`);
    if (i.price === '0' && !i.needs.length) throw new HttpError(400, `${i.title} needs a price, or things it is made from`);
  }
  const gates: Gate[] = await Promise.all(list(raw.gates, 'doors').map(async (x) => {
    const other = x.mint && x.mint !== t.mint ? await chain.token(raw.network, x.mint) : t;
    return { id: String(x.id), title: title(x), mint: other.mint, min: amount(x.min, other.decimals) };
  }));
  const rewards: Reward[] = list(raw.rewards, 'rewards').map((x) => ({ id: String(x.id), title: title(x), amount: amount(x.amount), perDay: count(x.perDay, 100) }));
  const door = raw.door ? String(raw.door) : null;
  if (door && !gates.some((g) => g.id === door)) throw new HttpError(400, 'The way in must be one of the doors');
  const treasury = raw.treasury ? String(raw.treasury) : null;
  // proved, so a slip of the pen cannot send every player's payment to nobody
  if (treasury && !(await walletsOf(owner.id)).some((w) => w.address === treasury)) throw new HttpError(400, 'The treasury must be a wallet added to your account');
  if (!treasury && (rewards.length || items.some((i) => i.price !== '0' && !i.burn))) throw new HttpError(400, 'Choose a treasury first');
  const s: Settings = { network: String(raw.network), ...t, treasury, door, rewardsPerDay: count(raw.rewardsPerDay ?? 100, 100_000), items, gates, rewards };
  await withLock(`token:${gameId}`, () => writeAtomic(file(gameId), JSON.stringify(s)));
  passes.clear();
  return s;
}
export const removeSettings = (gameId: string) => withLock(`token:${gameId}`, async () => { await writeAtomic(file(gameId), 'null'); passes.clear(); });

// ---- doors ----
const passes = new Map<string, { at: number; open: Record<string, boolean> }>();
/** Which doors are open to somebody, by what their proved wallets hold together. Looked up again after 20 seconds. */
export async function openDoors(chain: Chain, gameId: string, user: User | null): Promise<Record<string, boolean>> {
  const s = await settings(gameId);
  if (!s?.gates.length) return {};
  const none = Object.fromEntries(s.gates.map((g) => [g.id, false]));
  if (!user) return none;
  const wallets = await walletsOf(user.id);
  if (!wallets.length) return none;
  const key = `${gameId} ${user.id} ${wallets.map((w) => w.address).join()}`;
  const known = passes.get(key);
  if (known && Date.now() - known.at < 20_000) return known.open;
  const held = await Promise.all(wallets.map((w) => chain.holdings(s.network, w.address)));
  const open = Object.fromEntries(s.gates.map((g) => {
    const mine = held.flatMap((h) => h.tokens).filter((t) => t.mint === g.mint);
    const decimals = mine[0]?.decimals ?? 0;
    return [g.id, mine.length > 0 && mine.reduce((n, t) => n + units(t.amount, decimals), 0n) >= units(g.min, decimals)];
  }));
  if (passes.size > 5000) passes.clear();
  passes.set(key, { at: Date.now(), open });
  return open;
}
/** Null when anybody may play, or the reason why not. */
export async function closedTo(chain: Chain, game: Game, user: User | null): Promise<string | null> {
  if (game.ownerId === user?.id) return null;
  const s = await settings(game.id);
  const door = s?.gates.find((g) => g.id === s.door);
  if (!s || !door || (await openDoors(chain, game.id, user))[door.id]) return null;
  const what = door.mint === s.mint && s.symbol ? s.symbol : 'of its token';
  return `This game is for wallets holding at least ${door.min} ${what}`;
}

/** What a game is told: the shop, and what this player owns and may enter. */
export async function view(chain: Chain, game: Game, user: User | null) {
  const s = await settings(game.id);
  if (!s) return null;
  if (user) await finishOld(chain, game.id, user.id);
  const owned = user ? (await book(game.id)).owned[user.id] ?? {} : {};
  const { network, mint, name, symbol, decimals, treasury, items, gates, rewards } = s;
  return { network, mint, name, symbol, decimals, treasury, items, gates, rewards, owned, open: await openDoors(chain, game.id, user) };
}

// ---- buying and making ----
const take = (b: Book, user: string, list: string[]) => {
  const mine = (b.owned[user] ??= {});
  const want = new Map<string, number>();
  for (const id of list) want.set(id, (want.get(id) ?? 0) + 1);
  for (const [id, n] of want) if ((mine[id] ?? 0) < n) throw new HttpError(400, 'You do not have everything it is made from');
  for (const [id, n] of want) { mine[id]! -= n; if (!mine[id]) delete mine[id]; }
};
const give = (b: Book, user: string, list: string[]) => { const mine = (b.owned[user] ??= {}); for (const id of list) mine[id] = (mine[id] ?? 0) + 1; };
function mayHave(b: Book, user: string, item: Item, except?: string): void {
  const coming = Object.values(b.orders).some((o) => o.kind === 'buy' && o.id !== except && o.user === user && o.what === item.id && o.status === 'sent');
  if (item.once && ((b.owned[user]?.[item.id] ?? 0) > 0 || coming)) throw new HttpError(409, `You already have ${item.title}`);
}

export async function order(chain: Chain, gameId: string, user: User, itemId: unknown, from: unknown): Promise<{ order: string; item: Item; prepared: Prepared | null }> {
  const s = await settings(gameId);
  const item = s?.items.find((i) => i.id === itemId);
  if (!s || !item) throw new HttpError(404, 'That is not for sale here');
  const id = newId();
  if (item.price === '0') { // only made from other things: no money, no chain
    await inBook(gameId, (b) => { mayHave(b, user.id, item); take(b, user.id, item.needs); give(b, user.id, [item.id]); });
    return { order: id, item, prepared: null };
  }
  mayHave(await book(gameId), user.id, item);
  const pay = { from: String(from), amount: item.price, mint: s.mint };
  const prepared = await chain.prepare(s.network, user.id, item.burn ? { do: 'burn', ...pay } : { do: 'send', to: s.treasury!, ...pay }, id);
  await inBook(gameId, (b) => {
    if (Object.values(b.orders).filter((o) => o.user === user.id && o.status === 'open').length >= 10) throw new HttpError(429, 'Slow down');
    b.orders[id] = { id, kind: 'buy', user: user.id, wallet: pay.from, what: item.id, amount: item.price, network: s.network, hash: messageHash(prepared.tx), lastValid: prepared.lastValid, status: 'open', at: Date.now(), took: [] };
  });
  return { order: id, item, prepared };
}

/** Takes the signed transaction of an order: exactly the one that was asked for. */
export async function pay(chain: Chain, gameId: string, user: User, orderId: string, wire: unknown): Promise<{ signature: string; lastValid: string }> {
  const hash = messageHash(String(wire));
  const s = await settings(gameId);
  const o = await inBook(gameId, (b) => {
    const found = Object.hasOwn(b.orders, orderId) ? b.orders[orderId]! : null;
    if (!found || found.user !== user.id || found.kind !== 'buy') throw new HttpError(404, 'That order is gone. Start again.');
    if (found.hash !== hash) throw new HttpError(400, 'That is not the transaction of this order');
    if (found.status === 'sent') return found; // asked twice: the network takes it once
    if (found.status !== 'open') throw new HttpError(409, 'That order is finished');
    const item = s?.items.find((i) => i.id === found.what);
    if (!item || item.price !== found.amount) throw new HttpError(409, 'The price has changed. Start again.');
    mayHave(b, user.id, item, found.id);
    const signature = chain.signatureOf(wire);
    take(b, user.id, item.needs);
    Object.assign(found, { status: 'sent', took: item.needs, signature });
    return found;
  });
  // written down before it leaves, so a crash here is found again by its signature
  await chain.send(o.network, wire).catch((err: Error) => console.error('order:', err.message));
  return { signature: o.signature!, lastValid: o.lastValid };
}

/** Looks an order up on the chain and closes it, once. */
export async function finish(chain: Chain, gameId: string, userId: string, orderId: string): Promise<{ status: Order['status'] }> {
  const all = (await book(gameId)).orders;
  const o = Object.hasOwn(all, orderId) ? all[orderId]! : null;
  if (!o || o.user !== userId) throw new HttpError(404, 'No such order');
  if (o.status !== 'sent') return { status: o.status };
  const { status } = await chain.status(o.network, o.signature, o.lastValid);
  if (status === 'waiting') return { status: 'sent' };
  await inBook(gameId, (b) => {
    const now = b.orders[orderId];
    if (now?.status !== 'sent') return; // somebody else closed it a moment ago
    now.status = status;
    if (now.kind === 'buy') give(b, now.user, status === 'done' ? [now.what] : now.took);
  });
  passes.clear();
  return { status };
}
/** Orders whose page was closed before the end. */
async function finishOld(chain: Chain, gameId: string, userId: string): Promise<void> {
  const left = Object.values((await book(gameId)).orders).filter((o) => o.user === userId && o.status === 'sent').slice(0, 5);
  await Promise.all(left.map((o) => finish(chain, gameId, userId, o.id).catch(() => {})));
}
export const use = (gameId: string, user: User, itemId: unknown): Promise<void> => inBook(gameId, (b) => {
  if (typeof itemId !== 'string' || !((b.owned[user.id]?.[itemId] ?? 0) > 0)) throw new HttpError(400, 'You do not have that');
  take(b, user.id, [itemId]);
});

// ---- rewards ----
/** Pays a reward out of the treasury. The game's word is all there is, so the daily limits are what keeps it small. */
export async function claim(chain: Chain, game: Game, user: User, rewardId: unknown, to: unknown): Promise<{ order: string; amount: string }> {
  const s = await settings(game.id);
  const reward = s?.rewards.find((r) => r.id === rewardId);
  if (!s?.treasury || !reward) throw new HttpError(404, 'There is no such reward');
  if (game.live === null) throw new HttpError(400, 'Rewards start when the game is published');
  if (!(await walletsOf(user.id)).some((w) => w.address === to)) throw new HttpError(400, 'Add this wallet to your account first, on your profile page');
  const wallet = String(to), id = newId(), day = new Date().toISOString().slice(0, 10);
  // the place in today's limits is taken before anything is signed
  await inBook(game.id, (b) => {
    const today = Object.values(b.orders).filter((o) => o.kind === 'claim' && /open|sent|done/.test(o.status) && new Date(o.at).toISOString().slice(0, 10) === day);
    if (today.length >= s.rewardsPerDay) throw new HttpError(429, 'This game has given all of today\'s rewards');
    if (today.filter((o) => o.what === reward.id && (o.user === user.id || o.wallet === wallet)).length >= reward.perDay) throw new HttpError(429, `That is all of ${reward.title} for today`);
    b.orders[id] = { id, kind: 'claim', user: user.id, wallet, what: reward.id, amount: reward.amount, network: s.network, hash: '', lastValid: '0', status: 'open', at: Date.now(), took: [] };
  });
  let paid: Prepared;
  try {
    paid = await chain.payout(s.network, user.id, await rewardKey(game.id), { from: s.treasury, to: wallet, amount: reward.amount, mint: s.mint }, id);
  } catch (err) {
    await inBook(game.id, (b) => { delete b.orders[id]; });
    throw err instanceof HttpError && err.status === 400 ? new HttpError(400, 'The reward pot is empty. Its owner has to fill it.') : err;
  }
  await inBook(game.id, (b) => { Object.assign(b.orders[id]!, { status: 'sent', hash: messageHash(paid.tx), lastValid: paid.lastValid, signature: chain.signatureOf(paid.tx) }); });
  await chain.send(s.network, paid.tx).catch((err: Error) => console.error('reward:', err.message));
  return { order: id, amount: reward.amount };
}

/** For the owner: totals of what was sold, burned and given. */
export async function totals(gameId: string) {
  const s = await settings(gameId);
  const done = Object.values((await book(gameId)).orders).filter((o) => o.status === 'done');
  const burns = new Set(s?.items.filter((i) => i.burn).map((i) => i.id));
  return { sold: done.filter((o) => o.kind === 'buy' && !burns.has(o.what)).length, burned: done.filter((o) => o.kind === 'buy' && burns.has(o.what)).length, rewards: done.filter((o) => o.kind === 'claim').length };
}
