// Finished wishes, reused when another game asks for exactly the same thing from exactly the same place.
// Reuse within the same owner's context, including their private add-on library.
// A game is served each entry once: wishing again after an undo means "try something else".
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Addon } from '../engine/addons.js';
import type { WishInput, WishResult } from './types.ts';
import { GAMEPLAY_TEST_POLICY_VERSION } from './gameplay-playtest.ts';
import { STUDIO_TEAM_POLICY_VERSION, configuredAdvisors } from './studio-team.ts';
import { loadSkillCatalog } from './professional-skills.ts';
import {techniqueFingerprint} from './technique-library.ts';

const MAX_ENTRIES = 300;
const dir = () => path.join(process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data'), 'genie-cache');
type Entry = { result: WishResult; games: string[] };

export async function cacheKey(o: WishInput, addons: Addon[] = []): Promise<string> {
  const [engine, { fingerprint }] = await Promise.all([readFile(path.join(import.meta.dirname, '..', 'engine', 'API.md'), 'utf8'), loadSkillCatalog()]);
  // Capitalization, spaces and punctuation can be requested game text or case-sensitive identifiers.
  // Version 7 invalidates entries granted before premium verification, and new games granted while the starter had to be kept.
  const context = [8, techniqueFingerprint(), GAMEPLAY_TEST_POLICY_VERSION, STUDIO_TEAM_POLICY_VERSION, configuredAdvisors(), engine, fingerprint, o.owner, addons, o.code, o.wish, o.requiredGameplay === true, o.requiredPremium === true, !!o.starterCode, o.history, o.memory ?? [], o.assets ?? [], o.tokenSettings, o.layoutDescription, o.studioStage, o.studioContext?.slice(0,6000)];
  return createHash('sha256').update(JSON.stringify(context)).digest('hex');
}

// A single server owns DATA_DIR. Serialize read/mark/write and eviction so two
// simultaneous wishes cannot see an unmarked entry or clobber each other's marks.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const job = queue.then(work);
  queue = job.catch(() => {});
  return job;
}

async function readEntry(file: string): Promise<Entry | null> {
  try {
    const entry = JSON.parse(await readFile(file, 'utf8')) as Entry;
    return Array.isArray(entry?.games) && typeof entry.result?.code === 'string' && typeof entry.result.summary === 'string' ? entry : null;
  } catch {
    return null;
  }
}

async function writeEntry(file: string, entry: Entry): Promise<void> {
  const temp = `${file}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(entry));
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

export function recall(key: string, gameId: string): Promise<WishResult | null> {
  const file = path.join(dir(), `${key}.json`);
  return serial(async () => {
    try {
      const entry = await readEntry(file);
      if (!entry || entry.games.includes(gameId) || entry.games.length >= 500) return null;
      await writeEntry(file, { ...entry, games: [...entry.games, gameId] });
      return entry.result;
    } catch {
      return null;
    }
  });
}

export function remember(key: string, gameId: string, result: WishResult): Promise<void> {
  const folder = dir();
  const file = path.join(folder, `${key}.json`);
  return serial(async () => {
    await mkdir(folder, { recursive: true });
    const old = await readEntry(file);
    // Keep previous marks even when concurrent misses produced new versions.
    const games = [...new Set([...(old?.games ?? []), gameId])];
    if (games.length > 500) return; // stop reuse rather than forget it was served
    await writeEntry(file, { result, games });
    const names = (await readdir(folder)).filter((name) => /^[a-f0-9]{64}\.json$/.test(name));
    if (names.length <= MAX_ENTRIES) return;
    const aged = await Promise.all(names.map(async (n) => ({ n, at: (await stat(path.join(folder, n))).mtimeMs })));
    for (const { n } of aged.sort((a, b) => a.at - b.at).slice(0, names.length - MAX_ENTRIES)) await rm(path.join(folder, n), { force: true });
  });
}
