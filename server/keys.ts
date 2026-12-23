// Keys for outside tools and agents. A key acts as its owner, but only for what it was given; everything not listed
// here is refused, so a new route is closed to keys until someone decides otherwise.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import type { User } from './auth.ts';
import { shown as dollars, units } from './chain.ts';
import { HttpError } from './errors.ts';
import { dataDir, isId, newId, readJson, withLock, writeAtomic } from './files.ts';
import type { Spender } from './ledger.ts';
import { cleanText } from './store.ts';

export const SCOPES = ['read', 'edit', 'wish', 'publish'] as const;
export type Scope = (typeof SCOPES)[number];
export type Key = { id: string; name: string; scopes: Scope[]; at: number; ends: number; used?: number; dayLimit: string };
type Stored = Omit<Key, 'dayLimit'> & { user: User; hash: string; day?: number };

const MAX_KEYS = 10;
const DAY = 2_000_000; // two dollars a day, also for keys made before keys had a limit
const MOST = 1_000_000_000;
const YEAR = 365 * 24 * 3600_000;
const TOKEN = /^gk_([a-z0-9]{10})_([\w-]{43})$/;
const file = () => path.join(dataDir(), 'keys.json');
const all = () => readJson<Record<string, Stored>>(file(), {});
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
const shown = ({ id, name, scopes, at, ends, used, day }: Stored): Key => ({ id, name, scopes, at, ends, used, dayLimit: dollars(BigInt(day ?? DAY), 6) });

// Deleting games, sign-in, keys, saves, friends, earnings and paid making are left out on purpose. So is everything that
// makes a transaction: a key can look at a game's token, a person launches and trades it.
const ALLOWED: Record<Scope, string[]> = {
  read: ['GET config', 'GET docs', 'GET templates', 'GET games', 'GET games/:', 'GET games/:/code', 'GET games/:/versions', 'GET games/:/layout',
    'GET games/:/wishes', 'GET games/:/shares', 'GET games/:/launch', 'GET assets', 'GET addons', 'GET packs', 'GET packs/:'],
  edit: ['POST games', 'POST games/:/remix', 'PUT games/:/code', 'PUT games/:/settings', 'PUT games/:/layout', 'POST games/:/undo', 'POST games/:/playtest',
    'POST assets', 'POST addons', 'POST packs/:/get'],
  wish: ['POST games/:/wish', 'POST games/:/plan'],
  publish: ['POST games/:/publish', 'POST games/:/unpublish', 'PATCH games/:', 'POST packs', 'PUT packs/:', 'DELETE packs/:'],
};

/** Which permission a request needs, or null when no key may make it. */
export function needs(method: string, parts: string[]): Scope | null {
  const fits = (rule: string) => {
    const [m, pattern] = rule.split(' ') as [string, string];
    const want = pattern.split('/');
    return m === method && want.length === parts.length && want.every((w, i) => w === ':' || w === parts[i]);
  };
  return SCOPES.find((s) => ALLOWED[s].some(fits)) ?? null;
}

export async function listKeys(userId: string): Promise<Key[]> {
  return Object.values(await all()).filter((k) => k.user.id === userId).map(shown);
}

/** `limit` is the most dollars of game budgets it may use in a day. */
export function makeKey(user: User, name: unknown, scopes: unknown, limit?: unknown): Promise<{ key: string } & Key> {
  const day = limit === undefined ? DAY : Number(units(limit, 6));
  if (day > MOST) throw new HttpError(400, 'A key can use at most 1000 a day');
  const wanted = SCOPES.filter((s) => s === 'read' || (Array.isArray(scopes) && scopes.includes(s)));
  return withLock('keys', async () => {
    const keys = await all();
    if (Object.values(keys).filter((k) => k.user.id === user.id).length >= MAX_KEYS) throw new HttpError(429, `You can have ${MAX_KEYS} keys. Remove one first.`);
    const id = newId();
    const secret = randomBytes(32).toString('base64url');
    const at = Date.now();
    const stored: Stored = { id, name: cleanText(name, 40) || 'My key', scopes: wanted, at, ends: at + YEAR, day, user: { id: user.id, name: user.name }, hash: hash(secret) };
    await writeAtomic(file(), JSON.stringify({ ...keys, [id]: stored }));
    return { ...shown(stored), key: `gk_${id}_${secret}` }; // the only time it is ever shown
  });
}

export function removeKey(userId: string, id: string): Promise<void> {
  return withLock('keys', async () => {
    const keys = await all();
    if (!isId(id) || keys[id]?.user.id !== userId) throw new HttpError(404, 'No such key');
    delete keys[id];
    await writeAtomic(file(), JSON.stringify(keys));
  });
}

export const isKey = (token: string) => token.startsWith('gk_');

/** Who a key speaks for, once it is known to be allowed this request. */
export async function useKey(token: string, method: string, parts: string[]): Promise<{ user: User; spender: Spender }> {
  const [, id, secret] = TOKEN.exec(token) ?? [];
  const k = id ? (await all())[id] : undefined;
  if (!k || !timingSafeEqual(Buffer.from(hash(secret!)), Buffer.from(k.hash)) || k.ends < Date.now()) throw new HttpError(401, 'That key does not work. Make a new one.');
  const scope = needs(method, parts);
  if (!scope) throw new HttpError(403, 'Keys cannot do that');
  if (!k.scopes.includes(scope)) throw new HttpError(403, `This key is not allowed to ${scope}`);
  if (Date.now() - (k.used ?? 0) > 3600_000) {
    await withLock('keys', async () => {
      const keys = await all();
      if (!keys[k.id]) return;
      keys[k.id]!.used = Date.now();
      await writeAtomic(file(), JSON.stringify(keys));
    });
  }
  return { user: k.user, spender: { id: `key:${k.id}`, name: `the key "${k.name}"`, day: k.day ?? DAY } };
}
