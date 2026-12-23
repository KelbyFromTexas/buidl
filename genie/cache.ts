// Finished wishes, reused when another game asks for exactly the same thing from exactly the same place.
// The key covers everything the model would have seen, so nothing leaks between games that differ at all.
// A game is served each entry once: wishing again after an undo means "try something else".
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WishInput, WishResult } from './types.ts';

const MAX_ENTRIES = 300;
const dir = () => path.join(process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data'), 'genie-cache');
type Entry = { result: WishResult; games: string[] };

export async function cacheKey(o: WishInput): Promise<string> {
  const engine = await readFile(path.join(import.meta.dirname, '..', 'engine', 'API.md'), 'utf8');
  // Capitalization, spaces and punctuation can be requested game text or case-sensitive identifiers.
  const context = [engine, o.code, o.wish, o.history, o.memory ?? [], o.assets ?? [], o.tokenSettings, o.layoutDescription];
  return createHash('sha256').update(JSON.stringify(context)).digest('hex');
}

export async function recall(key: string, gameId: string): Promise<WishResult | null> {
  const file = path.join(dir(), `${key}.json`);
  try {
    const entry = JSON.parse(await readFile(file, 'utf8')) as Entry;
    if (entry.games.includes(gameId)) return null;
    await writeFile(file, JSON.stringify({ ...entry, games: [...entry.games, gameId].slice(-500) }));
    return entry.result;
  } catch {
    return null;
  }
}

export async function remember(key: string, gameId: string, result: WishResult): Promise<void> {
  await mkdir(dir(), { recursive: true });
  await writeFile(path.join(dir(), `${key}.json`), JSON.stringify({ result, games: [gameId] } satisfies Entry));
  const names = await readdir(dir());
  if (names.length <= MAX_ENTRIES) return;
  const aged = await Promise.all(names.map(async (n) => ({ n, at: (await stat(path.join(dir(), n))).mtimeMs })));
  for (const { n } of aged.sort((a, b) => a.at - b.at).slice(0, names.length - MAX_ENTRIES)) await rm(path.join(dir(), n), { force: true });
}
