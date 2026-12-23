// Each wish has one global id. The database enforces one vote per person.
import type { DatabaseSync } from 'node:sqlite';
import type { User } from './auth.ts';
import { HttpError } from './errors.ts';
import { isId, newId } from './files.ts';
import { gameData, transaction } from './game-data.ts';

export type Wish = {
  id: string; gameId: string; userId: string; name: string; text: string;
  at: number; voters: string[]; grantedVersion?: number;
};
const MAX_PER_GAME = 200;
const MAX_OPEN_PER_USER = 20;

/** A viewer may see a count and their own vote. */
export function publicWish(w: Wish, viewer?: User | null) {
  const { voters, ...rest } = w;
  return { ...rest, votes: voters.length, voted: viewer ? voters.includes(viewer.id) : false };
}

const selectWish = `SELECT w.*, (SELECT json_group_array(userId) FROM votes WHERE wish=w.id) voters FROM wishes w`;
function decode(row: Record<string, unknown>): Wish {
  const { grantedVersion, voters, ...w } = row;
  return { ...w, voters: JSON.parse(String(voters)), ...(grantedVersion === null ? {} : { grantedVersion }) } as Wish;
}
function get(db: DatabaseSync, id: string): Wish | null {
  const row = db.prepare(`${selectWish} WHERE w.id=?`).get(id);
  return row ? decode(row) : null;
}

export async function listWishes(gameId: string): Promise<Wish[]> {
  if (!isId(gameId)) throw new HttpError(404, 'No such game');
  return gameData().prepare(`${selectWish} WHERE w.gameId=?`).all(gameId).map(decode)
    .sort((a, b) => b.voters.length - a.voters.length || a.at - b.at);
}

export async function findWish(wid: string): Promise<Wish | null> {
  return isId(wid) ? get(gameData(), wid) : null;
}

export async function addWish(gameId: string, user: User, text: string): Promise<Wish> {
  if (!isId(gameId)) throw new HttpError(404, 'No such game');
  const db = gameData();
  return transaction(db, () => {
    const count = db.prepare('SELECT COUNT(*) n FROM wishes WHERE gameId=? AND userId=? AND grantedVersion IS NULL');
    if (Number(count.get(gameId, user.id)!.n) >= MAX_OPEN_PER_USER) throw new HttpError(429, 'You have enough open wishes on this game');
    if (Number(db.prepare('SELECT COUNT(*) n FROM wishes WHERE gameId=?').get(gameId)!.n) >= MAX_PER_GAME) {
      db.prepare(`DELETE FROM wishes WHERE id=(SELECT id FROM wishes WHERE gameId=?
        ORDER BY grantedVersion IS NOT NULL DESC, (SELECT COUNT(*) FROM votes WHERE wish=wishes.id), at, rowid LIMIT 1)`).run(gameId);
    }
    const wish: Wish = { id: newId(), gameId, userId: user.id, name: user.name, text, at: Date.now(), voters: [] };
    db.prepare('INSERT INTO wishes (id,gameId,userId,name,text,at) VALUES (?,?,?,?,?,?)')
      .run(wish.id, gameId, user.id, wish.name, text, wish.at);
    return wish;
  });
}

function update(w: Wish, change: (db: DatabaseSync) => void): Wish {
  const db = gameData();
  return transaction(db, () => {
    if (!db.prepare('SELECT 1 FROM wishes WHERE id=? AND gameId=?').get(w.id, w.gameId)) throw new HttpError(404, 'No such wish');
    change(db);
    return get(db, w.id)!;
  });
}

export async function vote(w: Wish, user: User): Promise<Wish> {
  return update(w, (db) => db.prepare('INSERT INTO votes VALUES (?,?) ON CONFLICT DO NOTHING').run(w.id, user.id));
}
export async function markGranted(w: Wish, version: number): Promise<Wish> {
  return update(w, (db) => db.prepare('UPDATE wishes SET grantedVersion=? WHERE id=?').run(version, w.id));
}
