// The community wish board: anyone signed in pitches and votes, the owner grants.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import { dataDir, isId, newId, readJson, withLock, writeAtomic } from './files.ts';

export type Wish = {
  id: string; gameId: string; userId: string; name: string; text: string;
  at: number; voters: string[]; grantedVersion?: number;
};
const MAX_PER_GAME = 200;
const MAX_OPEN_PER_USER = 20;

const boardDir = () => path.join(dataDir(), 'wishes');
const boardFile = (gameId: string) => {
  if (!isId(gameId)) throw new HttpError(404, 'No such game');
  return path.join(boardDir(), `${gameId}.json`);
};
const load = (gameId: string) => readJson<Wish[]>(boardFile(gameId), []);

/** What a client may see: a vote count, not who voted. */
export function publicWish(w: Wish, viewer?: User | null) {
  const { voters, ...rest } = w;
  return { ...rest, votes: voters.length, voted: viewer ? voters.includes(viewer.id) : false };
}

export async function listWishes(gameId: string): Promise<Wish[]> {
  return (await load(gameId)).sort((a, b) => b.voters.length - a.voters.length || a.at - b.at);
}

export async function findWish(wid: string): Promise<Wish | null> {
  if (!isId(wid)) return null;
  let files: string[];
  try {
    files = await readdir(boardDir());
  } catch {
    return null;
  }
  for (const f of files) {
    const gameId = f.replace(/\.json$/, '');
    if (!f.endsWith('.json') || !isId(gameId)) continue;
    const hit = (await load(gameId)).find((w) => w.id === wid);
    if (hit) return hit;
  }
  return null;
}

export function addWish(gameId: string, user: User, text: string): Promise<Wish> {
  return withLock(`board:${gameId}`, async () => {
    const all = await load(gameId);
    if (all.filter((w) => w.userId === user.id && w.grantedVersion === undefined).length >= MAX_OPEN_PER_USER) {
      throw new HttpError(429, 'You have enough open wishes on this game');
    }
    if (all.length >= MAX_PER_GAME) {
      // Make room by dropping the oldest granted or least wanted wish.
      const victim = [...all].sort((a, b) =>
        Number(b.grantedVersion !== undefined) - Number(a.grantedVersion !== undefined) ||
        a.voters.length - b.voters.length || a.at - b.at)[0]!;
      all.splice(all.indexOf(victim), 1);
    }
    const wish: Wish = { id: newId(), gameId, userId: user.id, name: user.name, text, at: Date.now(), voters: [] };
    all.push(wish);
    await writeAtomic(boardFile(gameId), JSON.stringify(all));
    return wish;
  });
}

function update(gameId: string, wid: string, change: (w: Wish) => void): Promise<Wish> {
  return withLock(`board:${gameId}`, async () => {
    const all = await load(gameId);
    const wish = all.find((w) => w.id === wid);
    if (!wish) throw new HttpError(404, 'No such wish');
    change(wish);
    await writeAtomic(boardFile(gameId), JSON.stringify(all));
    return wish;
  });
}

export const vote = (w: Wish, user: User) =>
  update(w.gameId, w.id, (x) => { if (!x.voters.includes(user.id)) x.voters.push(user.id); });
export const markGranted = (w: Wish, version: number) =>
  update(w.gameId, w.id, (x) => { x.grantedVersion = version; });
