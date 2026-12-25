// What broke in players' browsers, kept for the people who build the game. The words come from strangers,
// so they are cleaned, few and short. Kept outside the game's own folder, which is mirrored to git.
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { dataDir, withLock, writeAtomic } from './files.ts';

export type Problem = { message: string; count: number; first: number; last: number };
/** One published version's list. `others` counts reports of further messages once the list is full. */
export type Problems = { version: number; problems: Problem[]; others: number };

export const MOST_MESSAGES = 5;
export const MESSAGE_MAX = 300;
const GROUP_MS = 2000; // repeats are written together, so a flood does not write on every request

const folder = () => path.join(dataDir(), 'player-problems');
const fileOf = (gameId: string) => path.join(folder(), `${gameId}.json`);
const pending = new Map<string, Problems>(); // by file, newer than what is on disk
const locked = <T>(file: string, fn: () => Promise<T>) => withLock(`problems:${file}`, fn);
const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** One plain line, or '' when nothing is left of it. */
export function cleanMessage(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu, ' ').replace(/\s+/g, ' ').trim()
    .slice(0, MESSAGE_MAX).replace(/[\ud800-\udbff]$/, '').trim(); // never half a character
}

/** A missing or broken file reads as nothing. */
async function load(file: string): Promise<Problems | null> {
  const held = pending.get(file);
  if (held) return held;
  try {
    const data = JSON.parse(await readFile(file, 'utf8')) as Problems;
    if (!count(data.version) || !count(data.others)) return null;
    const problems = data.problems.filter((p) => cleanMessage(p.message) === p.message && p.message && count(p.count) && count(p.first) && count(p.last));
    return { version: data.version, problems: problems.slice(0, MOST_MESSAGES), others: data.others };
  } catch {
    return null;
  }
}

/** The list for this version of the game; another version's is not shown. */
export async function read(gameId: string, version: number): Promise<Problems> {
  const data = await load(fileOf(gameId));
  return data?.version === version ? structuredClone(data) : { version, problems: [], others: 0 };
}

async function save(file: string): Promise<void> {
  const data = pending.get(file);
  if (!data) return;
  try {
    await writeAtomic(file, JSON.stringify(data));
  } finally {
    pending.delete(file);
  }
}
const saveSoon = (file: string) => locked(file, () => save(file)).catch((err) => console.error('Could not keep player problems:', err));

/** One report. A message not seen before is written at once; a repeat waits for the others. */
export function note(gameId: string, version: number, message: string): Promise<void> {
  const file = fileOf(gameId);
  return locked(file, async () => {
    let data = await load(file);
    if (data?.version !== version) data = { version, problems: [], others: 0 };
    const now = Date.now(), same = data.problems.find((p) => p.message === message);
    const added = !same && data.problems.length < MOST_MESSAGES;
    if (same) { same.count++; same.last = now; }
    else if (added) data.problems.push({ message, count: 1, first: now, last: now });
    else data.others++;
    const waiting = pending.has(file);
    pending.set(file, data);
    if (added) await save(file);
    else if (!waiting) setTimeout(() => void saveSoon(file), GROUP_MS).unref();
  });
}

async function drop(file: string): Promise<void> {
  pending.delete(file);
  await rm(file, { force: true });
}

export function clear(gameId: string): Promise<void> {
  const file = fileOf(gameId);
  return locked(file, () => drop(file));
}

/** Publishing another version drops the old one's list, so going back to it later does not bring it up again. */
export function keepOnly(gameId: string, version: number): Promise<void> {
  const file = fileOf(gameId);
  return locked(file, async () => { // looked at and dropped in one go, so a report for the new version is not lost
    const data = await load(file);
    if (data && data.version !== version) await drop(file);
  });
}

/** Adds `problems`, the number of different messages, to the games that have some for their published version. */
export async function mark<T extends { id: string; live: number | null }>(games: T[]): Promise<(T & { problems?: number })[]> {
  const there = new Set(await readdir(folder()).catch(() => [] as string[])); // one look, then only the files that exist
  return Promise.all(games.map(async (game) => {
    if (game.live === null || !(there.has(`${game.id}.json`) || pending.has(fileOf(game.id)))) return game;
    const n = (await read(game.id, game.live)).problems.length;
    return n ? { ...game, problems: n } : game;
  }));
}

/** Writes what is still waiting, when the server closes. */
export const flush = () => Promise.all([...pending.keys()].map(saveSoon));
