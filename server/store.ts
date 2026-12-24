import { OPEN_WORLD_TEMPLATE } from '../sdk/starting-world.ts';
// Games and their versions, as plain files:
//   <data>/games/<id>/game.json, versions.json, v/<n>.js
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { findSecret } from './secrets.ts';
import { digestCode } from './quality.ts';
import { matchesDiscovery, noDiscoveryFilters, validateDiscovery, type DiscoveryFilters, type DiscoveryMetadata } from '../sdk/discovery.ts';
import { dataDir, isId, newId, readJson, ROOT, withLock, writeAtomic } from './files.ts';

export type Game = {
  hosting?: { maxPlayers: number; access: 'open' | 'invite' };
  id: string; title: string; ownerId: string; remixOf?: string;
  createdAt: number; draft: number; live: number | null;
  slug?: string; // the readable link, /play/<slug>
  blurb?: string;
  discovery?: DiscoveryMetadata; // explicitly set by owner, optional for legacy games
  unlisted?: boolean; // published, but only for people with the link
  remixAllowed?: boolean; // legacy missing = yes; new projects opt in
  releaseHistory?: { version: number; at?: number }[]; // only versions actually listed publicly, never draft notes
  cover?: number; // the version its cover picture shows
  picture?: string; // the owner's own picture, shown instead of the cover: <hash>.<ext>
  likes?: number; plays?: number;
  uses?: Use[]; // packs in it, worked out when it is published
};
/** A pack in a game, on the terms it was got under. */
export type Use = { pack: string; title: string; by: string; license: string; share: number; items: string[] }; // items: asset ids and add-on names
export type Version = { n: number; note: string; at: number; parent?: number; by?: string }; // by: a builder, when it was not the owner
export type Template = { name: string; title: string; blurb: string };
type Stored = Version & { wish?: string; summary?: string; remember?: string[]; restoredFrom?: number };
const contentParent = (v: Stored) => v.restoredFrom ?? v.parent ?? 0;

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
// Inherited terms are stored outside game.json. Public game responses include
// only current-release credits, not older/private source or draft provenance.
// The sidecar follows a game to and from trash.
const packHistoryFile = (dir: string) => path.join(dir, 'pack-history.json');
export const readPackHistory = (id: string): Promise<Use[] | null> => readJson<Use[] | null>(packHistoryFile(gameDir(id)), null);
export const writePackHistory = (id: string, uses: Use[]): Promise<void> => writeAtomic(packHistoryFile(gameDir(id)), JSON.stringify(uses));
type PackRelease = { version: number; uses: Use[]; terms: Use[] };
// The public aggregate may combine different terms for different items of one
// pack. Keep its exact private item terms so a subsequent remix can carry them.
const packReleaseFile = (id: string) => path.join(gameDir(id), 'pack-release.json');
export const readPackRelease = (id: string): Promise<PackRelease | null> => readJson<PackRelease | null>(packReleaseFile(id), null);
/** Private migration input; a removed ancestor may still have its original records. */
export async function packAncestor(id: string): Promise<{game: Game; history: Use[] | null; seed: string | null} | null> {
  if (!isId(id)) return null;
  let dir = gameDir(id);
  let game = await getGame(id);
  if (!game) {
    dir = trashDir(id);
    game = await readJson<Game | null>(path.join(dir, 'game.json'), null);
  }
  if (!game) return null;
  const history = await readJson<Use[] | null>(packHistoryFile(dir), null);
  const seed = await readFile(path.join(dir, 'v', '1.js'), 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null; // the oldest version may have been pruned
    throw err;
  });
  return { game, history, seed };
}
// Every game.json of a data folder, read once and kept current by saveGame (one process owns the folder).
const indexes = new Map<string, Promise<Map<string, Game>>>();
const watchers = new Set<(id: string) => void>();
/** Called after a game is saved, deleted or restored. Returns the way to stop. */
export function watchGames(fn: (id: string) => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}
const changed = (id: string) => { for (const fn of watchers) fn(id); };
async function saveGame(g: Game): Promise<void> {
  await writeAtomic(gameFile(g.id), JSON.stringify(g));
  (await indexes.get(gamesDir()))?.set(g.id, { ...g });
  changed(g.id);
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
export const DEFAULT_TEMPLATE = OPEN_WORLD_TEMPLATE;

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
  let code!: string;
  let note!: string;
  let inherited: Use[] | undefined;
  if (o.remixOf !== undefined) {
    // The source code and the permission governing it must be read together.
    // Disabling remix, publishing, deleting and changing visibility all take this lock.
    const sourceId = o.remixOf;
    await withLock(`game:${sourceId}`, async () => {
      const source = await getGame(sourceId);
      if (!source) throw new HttpError(404, 'No such game');
      const own = source.ownerId === o.ownerId;
      if (!own && source.live === null) throw new HttpError(403, 'That game is not published');
      if (!own && source.remixAllowed === false) throw new HttpError(403, 'The creator has disabled remixing');
      code = await readCode(source.id, own ? 'draft' : 'live');
      note = `Remixed from ${source.id}`;
      inherited = await (await import('./packs.ts')).remixPackHistory(source, code, own);
    });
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
    remixAllowed: false,
  };
  // Even an empty snapshot records that this copy's terms are known. It must
  // not silently inherit new terms acquired by its source in the future.
  if (inherited !== undefined) await writePackHistory(id, inherited);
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

export function saveVersion(id: string, code: string, note: string, meta?: { wish: string; summary: string; remember?: string[] }, base?: number, by?: string, restoredFrom?: number): Promise<number> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    if (base !== undefined && base !== game.draft) throw new HttpError(409, 'The game changed while you were editing');
    if (typeof code !== 'string' || Buffer.byteLength(code) > MAX_CODE_BYTES) throw new HttpError(400, 'Game code is too large');
    const versions = await readVersions(id);
    if (restoredFrom !== undefined && (!versions.some(v => v.n === restoredFrom) || code !== await readFile(codeFile(id, restoredFrom), 'utf8')))
      throw new HttpError(409, 'The source revision changed or is no longer available');
    const n = versions.reduce((m, v) => Math.max(m, v.n), 0) + 1;
    versions.push({ n, note: cleanText(note, 200), at: Date.now(), parent: game.draft, ...meta, ...(by ? { by } : {}), ...(restoredFrom !== undefined ? { restoredFrom } : {}) });
    // Preserve the previous draft until the new one is durable, as well as the live
    // version. In particular an undo may have made the oldest version the draft.
    const pruned: number[] = [];
    while (versions.length > MAX_VERSIONS) {
      const i = versions.findIndex((v) => v.n !== n && v.n !== game.draft && v.n !== game.live);
      const [old] = versions.splice(i, 1);
      pruned.push(old!.n);
    }
    await writeAtomic(codeFile(id, n), code);
    await writeAtomic(versionsFile(id), JSON.stringify(versions));
    game.draft = n;
    await saveGame(game);
    // Metadata no longer refers to these files. Cleanup failure must not turn
    // an already committed version into a reported failed save.
    await Promise.allSettled(pruned.map((old) => rm(codeFile(id, old), { force: true })));
    return n;
  });
}

export async function listVersions(id: string): Promise<Version[]> {
  await mustGet(id);
  return (await readVersions(id)).map(({ n, note, at, parent, by }) => ({ n, note, at, parent, ...(by ? { by } : {}) }));
}

/** The live version and every version it was built from. Undone branches are left out. */
export async function liveLineage(game: Game): Promise<Set<number>> {
  const out = new Set<number>();
  if (game.live === null) return out;
  const byN = new Map((await readVersions(game.id)).map((v) => [v.n, v]));
  for (let v = byN.get(game.live); v && !out.has(v.n); v = byN.get(contentParent(v))) out.add(v.n);
  return out;
}

/** The wishes that led to the current draft, oldest first. Undone branches are left out. */
export async function wishHistory(id: string, limit = 12): Promise<{ wish: string; summary: string }[]> {
  const game = await mustGet(id);
  const byN = new Map((await readVersions(id)).map((v) => [v.n, v]));
  const out: { wish: string; summary: string }[] = [];
  for (let v = byN.get(game.draft); v && out.length < limit; v = byN.get(contentParent(v))) {
    if (v.wish !== undefined) out.unshift({ wish: v.wish, summary: v.summary ?? '' });
  }
  return out;
}

/** Lasting facts the genie noted along the way to the current draft, oldest first. */
export async function projectMemory(id: string, limit = 30): Promise<string[]> {
  const game = await mustGet(id);
  const byN = new Map((await readVersions(id)).map((v) => [v.n, v]));
  const out: string[] = [];
  for (let v = byN.get(game.draft); v; v = byN.get(contentParent(v))) out.unshift(...(v.remember ?? []));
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

const SLUG = /^(?=.{3,40}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const slugFrom = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').slice(0, 32).replace(/^-+|-+$/g, '');

export async function findSlug(slug: string): Promise<Game | null> {
  for (const g of (await gameIndex()).values()) if (g.slug === slug) return { ...g };
  return null;
}

/** Current listed legacy version is known to have been public, but its release time is not. */
export function publicReleases(game: Game): NonNullable<Game['releaseHistory']> {
  if (game.live === null || game.unlisted) return [];
  if (game.releaseHistory?.some(r => r.version === game.live)) return [...game.releaseHistory];
  return [{ version: game.live }, ...(game.releaseHistory ?? [])].slice(0, 30);
}
function recordListedRelease(game: Game, previousLive: number | null, wasListed: boolean) {
  if (game.live === null || game.unlisted) return;
  const history = game.releaseHistory ?? (wasListed && previousLive !== null ? [{ version: previousLive }] : []);
  // Record actual transitions, including rollbacks, not repeated publish clicks.
  if (!wasListed || previousLive !== game.live) {
    game.releaseHistory = [{ version: game.live, at: Date.now() }, ...history].slice(0, 30);
  } else if (!game.releaseHistory) game.releaseHistory = history.slice(0, 30);
}
export function setRemixAllowed(id: string, ownerId: string, allowed: boolean): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    if (game.ownerId !== ownerId) throw new HttpError(404, 'No such game');
    if (typeof allowed !== 'boolean') throw new HttpError(400, 'Remix permission must be true or false');
    game.remixAllowed = allowed;
    await saveGame(game);
  });
}

/** Makes a version the one everybody plays: the draft, or an older one to take a bad release back. */
export function publish(id: string, version?: number, verified?: { digest: string; base: number }): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    const n = version ?? game.draft;
    const code = await readCode(id, n);
    if (verified && (game.draft !== verified.base || n !== game.draft || digestCode(code) !== verified.digest))
      throw new HttpError(409, 'The tested draft changed; review and test again');
    const secret = findSecret(code);
    if (secret) throw new HttpError(400, `Not published: the game contains what looks like ${secret}. Anyone could read it. Ask the genie to remove it.`);
    // Commit attribution and the live revision together. A concurrent remix
    // must never copy a release with another release's terms.
    const { uses, terms } = await (await import('./packs.ts')).releasePackUses(game, code);
    await writeAtomic(packReleaseFile(id), JSON.stringify({ version: n, uses, terms } satisfies PackRelease));
    if (uses.length || game.uses !== undefined) game.uses = uses;
    const previousLive = game.live, wasListed = game.live !== null && !game.unlisted;
    game.live = n;
    recordListedRelease(game, previousLive, wasListed);
    if (game.slug) return saveGame(game);
    // one at a time, so two games cannot take the same link
    await withLock('slugs', async () => {
      const base = slugFrom(game.title);
      const stem = SLUG.test(base) ? base : `game-${id}`;
      let slug = stem;
      for (let i = 2; await findSlug(slug); i++) slug = `${stem}-${i}`;
      game.slug = slug;
      await saveGame(game);
    });
  });
}

export function setHosting(id: string, hosting: NonNullable<Game['hosting']>): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    game.hosting = hosting;
    await saveGame(game);
  });
}

export function unpublish(id: string): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    game.live = null;
    await saveGame(game);
  });
}

export function setDetails(id: string, d: Record<string, unknown>): Promise<void> {
  return withLock(`game:${id}`, () => withLock('slugs', async () => {
    const game = await mustGet(id);
    if (d.title !== undefined) game.title = cleanText(d.title, 80) || game.title;
    if (d.blurb !== undefined) game.blurb = cleanText(d.blurb, 200);
    if (Object.hasOwn(d, 'discovery')) {
      try { const metadata=validateDiscovery(d.discovery); if(metadata)game.discovery=metadata;else delete game.discovery; }
      catch (e) { throw new HttpError(400,e instanceof Error?e.message:'Invalid discovery metadata'); }
    }
    if (d.unlisted !== undefined) {
      const wasListed = game.live !== null && !game.unlisted;
      game.unlisted = d.unlisted === true;
      recordListedRelease(game, game.live, wasListed);
    }
    if (d.slug !== undefined && d.slug !== game.slug) {
      if (typeof d.slug !== 'string' || !SLUG.test(d.slug)) throw new HttpError(400, 'A link name is 3 to 40 small letters, digits and single dashes');
      if (await findSlug(d.slug)) throw new HttpError(409, 'That link name is taken');
      game.slug = d.slug;
    }
    await saveGame(game);
  }));
}

/** Published and listed games. `top` is by likes, then plays. */
export async function discover(q = '', sort = 'new', filters:DiscoveryFilters=noDiscoveryFilters): Promise<Game[]> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const hits = (await listGames({ published: true })).filter((g) => {
    const text = `${g.title} ${g.blurb ?? ''}`.toLowerCase();
    return matchesDiscovery(g,filters) && words.every((w) => text.includes(w));
  });
  if (sort === 'top') hits.sort((x, y) => (y.likes ?? 0) - (x.likes ?? 0) || (y.plays ?? 0) - (x.plays ?? 0));
  return hits.slice(0, 100);
}

const likersFile = (id: string) => path.join(gameDir(id), 'likers.json');
export const hasLiked = async (id: string, userId: string) => (await readJson<string[]>(likersFile(id), [])).includes(userId);
export function like(id: string, userId: string, on: boolean): Promise<number> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    const likers = new Set(await readJson<string[]>(likersFile(id), []));
    if (on) likers.add(userId);
    else likers.delete(userId);
    await writeAtomic(likersFile(id), JSON.stringify([...likers]));
    game.likes = likers.size;
    await saveGame(game);
    return likers.size;
  });
}
export function countPlay(id: string): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    game.plays = (game.plays ?? 0) + 1;
    await saveGame(game);
  });
}

const trashDir = (id: string) => path.join(dataDir(), 'trash', id);
/** Moved aside, not erased, so it can be brought back. */
export function deleteGame(id: string): Promise<void> {
  return withLock(`game:${id}`, async () => {
    await mustGet(id);
    await mkdir(path.dirname(trashDir(id)), { recursive: true });
    await rename(gameDir(id), trashDir(id));
    (await gameIndex()).delete(id);
    changed(id);
  });
}
export function restoreGame(id: string, ownerId: string): Promise<Game> {
  return withLock(`game:${id}`, () => withLock('slugs', async () => {
    const dir = gameDir(id); // checks the id before it is used in a path
    const game = await readJson<Game | null>(path.join(trashDir(id), 'game.json'), null);
    if (!game || game.ownerId !== ownerId) throw new HttpError(404, 'No such game');
    await rename(trashDir(id), dir);
    if (game.slug && await findSlug(game.slug)) delete game.slug; // taken meanwhile
    await saveGame(game);
    return game;
  }));
}

export const coverFile = (id: string) => path.join(gameDir(id), 'cover.png');
export const pictureFile = (id: string, picture: string) => path.join(gameDir(id), `picture-${picture}`);
/** The owner's own picture, or null to go back to the automatic one. Publishing never replaces it. The caller has checked the bytes. */
export function setPicture(id: string, picture: { bytes: Buffer; ext: string } | null): Promise<Game> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    const before = game.picture;
    if (picture) {
      game.picture = `${createHash('sha256').update(picture.bytes).digest('hex').slice(0, 16)}.${picture.ext}`;
      await writeAtomic(pictureFile(id, game.picture), picture.bytes);
    } else delete game.picture;
    await saveGame(game);
    if (before && before !== game.picture) await rm(pictureFile(id, before), { force: true }).catch(() => {});
    return game;
  });
}
/** Kept only if that version is still the live one: a slow picture must not cover a newer release. */
export function setCover(id: string, n: number, png: Buffer): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    if (game.live !== n) return;
    await writeAtomic(coverFile(id), png);
    game.cover = n;
    await saveGame(game);
  });
}
