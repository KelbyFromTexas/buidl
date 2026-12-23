// Profiles, saves and kept worlds, as plain files. Saves and achievements are reported by the player's own
// browser, so they are progress to show, never proof of anything.
//   <data>/players/<hash>.json  <data>/saves/<game>/<hash>.json  <data>/worlds/<game>/<hash>.json
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { dataDir, isId, readJson, withLock, writeAtomic } from './files.ts';

export type Avatar = { color?: number; skin?: number; hair?: number; pants?: number; hat?: string };
type Achievement = { title: string; at: number };
export type Profile = {
  id: string; name: string; avatar: Avatar; friends: string[];
  achievements: Record<string, Record<string, Achievement>>;
};

export const MAX_SAVE_BYTES = 16 * 1024;
const MAX_FRIENDS = 200;
const MAX_PER_GAME = 100;
const MAX_GAMES = 200;
const MAX_WORLDS = 200; // per game
const HATS = ['straw', 'cap', 'bow', 'none'];

export function cleanAvatar(raw: unknown): Avatar {
  const out: Avatar = {};
  if (typeof raw !== 'object' || raw === null) return out;
  const r = raw as Record<string, unknown>;
  for (const key of ['color', 'skin', 'hair', 'pants'] as const) {
    const n = r[key];
    if (Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 0xffffff) out[key] = n as number;
  }
  if (typeof r.hat === 'string' && HATS.includes(r.hat)) out.hat = r.hat;
  return out;
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
const profileFile = (id: string) => path.join(dataDir(), 'players', `${hash(id)}.json`);
function inGame(kind: 'saves' | 'worlds', gameId: string, name: string): string {
  if (!isId(gameId)) throw new HttpError(404, 'No such game');
  return path.join(dataDir(), kind, gameId, `${hash(name)}.json`);
}

export const findProfile = (id: string) => readJson<Profile | null>(profileFile(id), null);

function edit(user: { id: string; name: string }, change: (p: Profile) => void): Promise<Profile> {
  return withLock(`player:${user.id}`, async () => {
    const p = (await findProfile(user.id)) ?? { id: user.id, name: user.name, avatar: {}, friends: [], achievements: {} };
    p.name = user.name;
    change(p);
    await writeAtomic(profileFile(user.id), JSON.stringify(p));
    return p;
  });
}

/** Signing in once is enough to be found by others. */
export const myProfile = (user: { id: string; name: string }) => edit(user, () => {});
export const setAvatar = (user: { id: string; name: string }, avatar: unknown) =>
  edit(user, (p) => { p.avatar = cleanAvatar(avatar); });

export async function setFriend(user: { id: string; name: string }, friendId: string, on: boolean): Promise<Profile> {
  if (on && (friendId === user.id || !(await findProfile(friendId)))) throw new HttpError(404, 'No player with that code');
  return edit(user, (p) => {
    p.friends = p.friends.filter((f) => f !== friendId);
    if (on) {
      if (p.friends.length >= MAX_FRIENDS) throw new HttpError(429, 'Friend list is full');
      p.friends.push(friendId);
    }
  });
}

export function award(user: { id: string; name: string }, gameId: string, id: string, title: string): Promise<Profile> {
  if (!/^[a-z0-9_-]{1,40}$/i.test(id) || !title) throw new HttpError(400, 'Not an achievement');
  return edit(user, (p) => {
    if (!Object.hasOwn(p.achievements, gameId) && Object.keys(p.achievements).length >= MAX_GAMES) return;
    const mine = (p.achievements[gameId] ??= {});
    if (!Object.hasOwn(mine, id) && Object.keys(mine).length < MAX_PER_GAME) mine[id] = { title, at: Date.now() };
  });
}

export const getSave = (gameId: string, userId: string) => readJson<unknown>(inGame('saves', gameId, userId), null);
export async function setSave(gameId: string, userId: string, data: unknown): Promise<void> {
  const text = JSON.stringify(data ?? null);
  if (Buffer.byteLength(text) > MAX_SAVE_BYTES) throw new HttpError(413, 'Save is too large');
  const file = inGame('saves', gameId, userId);
  await withLock(file, () => writeAtomic(file, text));
}

export function loadWorld(gameId: string, key: string): Promise<unknown> {
  const file = inGame('worlds', gameId, key);
  return withLock(file, () => readJson<unknown>(file, null));
}
export async function storeWorld(gameId: string, key: string, data: unknown): Promise<void> {
  const file = inGame('worlds', gameId, key);
  await withLock(file, async () => {
    const names = await readdir(path.dirname(file)).catch(() => [] as string[]);
    if (names.length >= MAX_WORLDS && !names.includes(path.basename(file))) return;
    await writeAtomic(file, JSON.stringify(data));
  });
}
