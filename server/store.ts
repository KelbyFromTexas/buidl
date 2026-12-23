// Games and their versions, as plain files:
//   <data>/games/<id>/game.json, versions.json, v/<n>.js
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { findSecret } from './secrets.ts';
import { dataDir, isId, newId, readJson, ROOT, withLock, writeAtomic } from './files.ts';

export type Game = {
  id: string; title: string; ownerId: string; remixOf?: string;
  createdAt: number; draft: number; live: number | null;
};
export type Version = { n: number; note: string; at: number };
export type Template = { name: string; title: string; blurb: string };
type Stored = Version & { parent?: number; wish?: string; summary?: string; remember?: string[] };

export const MAX_CODE_BYTES = 512 * 1024;
const MAX_VERSIONS = 500;

const templatesDir = () => path.resolve(process.env.TEMPLATES_DIR || path.join(ROOT, 'games-templates'));
const isTemplateName = (s: string) => /^[a-z0-9_-]{1,40}$/.test(s);
const gamesDir = () => path.join(dataDir(), 'games');

function gameDir(id: string): string {
  if (!isId(id)) throw new HttpError(404, 'No such game');
  return path.join(gamesDir(), id);
}
const gameFile = (id: string) => path.join(gameDir(id), 'game.json');
const versionsFile = (id: string) => path.join(gameDir(id), 'versions.json');
const codeFile = (id: string, n: number) => path.join(gameDir(id), 'v', `${n}.js`);
// Every game.json of a data folder, read once and kept current by saveGame (one process owns the folder).
const indexes = new Map<string, Promise<Map<string, Game>>>();
async function saveGame(g: Game): Promise<void> {
  await writeAtomic(gameFile(g.id), JSON.stringify(g));
  (await indexes.get(gamesDir()))?.set(g.id, { ...g });
}
async function loadIndex(dir: string): Promise<Map<string, Game>> {
  const out = new Map<string, Game>();
  let ids: string[];
  try {
    ids = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return out;
    throw err;
  }
  for (const id of ids) {
    const g = await getGame(id).catch(() => null);
    if (g) out.set(id, g);
  }
  return out;
}
function gameIndex(): Promise<Map<string, Game>> {
  const dir = gamesDir();
  let index = indexes.get(dir);
  if (!index) {
    indexes.set(dir, (index = loadIndex(dir)));
    index.catch(() => indexes.delete(dir));
  }
  return index;
}
const readVersions = (id: string) => readJson<Stored[]>(versionsFile(id), []);
const isVersionNumber = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;

export function cleanText(s: unknown, max: number): string {
  if (typeof s !== 'string') return '';
  return s.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim().slice(0, max).trim();
}

/** What a new game starts as, and the first one offered. */
export const DEFAULT_TEMPLATE = 'field';

export async function listTemplates(): Promise<Template[]> {
  let names: string[];
  try {
    names = await readdir(templatesDir());
  } catch {
    return [];
  }
  const out: Template[] = [];
  names.sort((a, b) => Number(b === DEFAULT_TEMPLATE) - Number(a === DEFAULT_TEMPLATE) || a.localeCompare(b));
  for (const name of names) {
    if (!isTemplateName(name)) continue;
    try {
      await readFile(path.join(templatesDir(), name, 'game.js'));
      const meta = await readJson<{ title?: unknown; blurb?: unknown }>(path.join(templatesDir(), name, 'meta.json'), {});
      out.push({ name, title: cleanText(meta.title, 80) || name, blurb: cleanText(meta.blurb, 300) });
    } catch {
      // A folder without a readable game is not a template.
    }
  }
  return out;
}

export async function createGame(o: { ownerId: string; title: string; template?: string; remixOf?: string }): Promise<Game> {
  let code: string;
  let note: string;
  if (o.remixOf !== undefined) {
    const source = await getGame(o.remixOf);
    if (!source) throw new HttpError(404, 'No such game');
    const own = source.ownerId === o.ownerId;
    if (!own && source.live === null) throw new HttpError(403, 'That game is not published');
    code = await readCode(source.id, own ? 'draft' : 'live');
    note = `Remixed from ${source.id}`;
  } else {
    const template = o.template ?? DEFAULT_TEMPLATE;
    if (!isTemplateName(template)) throw new HttpError(400, 'Unknown template');
    try {
      code = await readFile(path.join(templatesDir(), template, 'game.js'), 'utf8');
    } catch {
      throw new HttpError(400, 'Unknown template');
    }
    note = `Started from ${template}`;
  }
  const id = newId();
  const at = Date.now();
  const game: Game = {
    id,
    title: cleanText(o.title, 80) || 'Untitled game',
    ownerId: o.ownerId,
    ...(o.remixOf !== undefined ? { remixOf: o.remixOf } : {}),
    createdAt: at,
    draft: 1,
    live: null,
  };
  await writeAtomic(codeFile(id, 1), code);
  await writeAtomic(versionsFile(id), JSON.stringify([{ n: 1, note, at }]));
  await saveGame(game); // last: a game exists once game.json does
  return game;
}

export async function getGame(id: string): Promise<Game | null> {
  if (!isId(id)) return null;
  return readJson<Game | null>(gameFile(id), null);
}

async function mustGet(id: string): Promise<Game> {
  const game = await getGame(id);
  if (!game) throw new HttpError(404, 'No such game');
  return game;
}

export async function listGames(f: { ownerId?: string; published?: boolean } = {}): Promise<Game[]> {
  const games: Game[] = [];
  for (const g of (await gameIndex()).values()) {
    if (f.ownerId !== undefined && g.ownerId !== f.ownerId) continue;
    if (f.published !== undefined && (g.live !== null) !== f.published) continue;
    games.push({ ...g });
  }
  return games.sort((a, b) => b.createdAt - a.createdAt);
}

/** The version number that 'draft', 'live' or a number stands for, or null if there is none. */
export async function resolveVersion(game: Game, v: 'draft' | 'live' | number): Promise<number | null> {
  if (v === 'draft') return game.draft;
  if (v === 'live') return game.live;
  if (!isVersionNumber(v)) return null;
  return (await readVersions(game.id)).some((x) => x.n === v) ? v : null;
}

export async function readCode(id: string, v: 'draft' | 'live' | number): Promise<string> {
  const game = await mustGet(id);
  const n = await resolveVersion(game, v);
  if (n === null) throw new HttpError(404, 'No such version');
  return readFile(codeFile(id, n), 'utf8');
}

export function saveVersion(id: string, code: string, note: string, meta?: { wish: string; summary: string; remember?: string[] }): Promise<number> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    if (typeof code !== 'string' || Buffer.byteLength(code) > MAX_CODE_BYTES) throw new HttpError(400, 'Game code is too large');
    const versions = await readVersions(id);
    const n = versions.reduce((m, v) => Math.max(m, v.n), 0) + 1;
    versions.push({ n, note: cleanText(note, 200), at: Date.now(), parent: game.draft, ...meta });
    // Drop the oldest code once the history is long, never the draft or the live one.
    while (versions.length > MAX_VERSIONS) {
      const i = versions.findIndex((v) => v.n !== n && v.n !== game.live);
      const [old] = versions.splice(i, 1);
      await rm(codeFile(id, old!.n), { force: true });
    }
    await writeAtomic(codeFile(id, n), code);
    await writeAtomic(versionsFile(id), JSON.stringify(versions));
    game.draft = n;
    await saveGame(game);
    return n;
  });
}

export async function listVersions(id: string): Promise<Version[]> {
  await mustGet(id);
  return (await readVersions(id)).map(({ n, note, at }) => ({ n, note, at }));
}

/** The wishes that led to the current draft, oldest first. Undone branches are left out. */
export async function wishHistory(id: string, limit = 12): Promise<{ wish: string; summary: string }[]> {
  const game = await mustGet(id);
  const byN = new Map((await readVersions(id)).map((v) => [v.n, v]));
  const out: { wish: string; summary: string }[] = [];
  for (let v = byN.get(game.draft); v && out.length < limit; v = byN.get(v.parent ?? 0)) {
    if (v.wish !== undefined) out.unshift({ wish: v.wish, summary: v.summary ?? '' });
  }
  return out;
}

/** Lasting facts the genie noted along the way to the current draft, oldest first. */
export async function projectMemory(id: string, limit = 30): Promise<string[]> {
  const game = await mustGet(id);
  const byN = new Map((await readVersions(id)).map((v) => [v.n, v]));
  const out: string[] = [];
  for (let v = byN.get(game.draft); v; v = byN.get(v.parent ?? 0)) out.unshift(...(v.remember ?? []));
  return [...new Set(out)].slice(-limit);
}

export function setDraft(id: string, n: number): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    if (!isVersionNumber(n) || (await resolveVersion(game, n)) === null) throw new HttpError(404, 'No such version');
    game.draft = n;
    await saveGame(game);
  });
}

export function publish(id: string): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    const secret = findSecret(await readCode(id, 'draft'));
    if (secret) throw new HttpError(400, `Not published: the game contains what looks like ${secret}. Anyone could read it. Ask the genie to remove it.`);
    game.live = game.draft;
    await saveGame(game);
  });
}
