import { buildReferenceIndex } from './reference-index.ts';
import type { ReferenceIndex } from '../sdk/game-references.ts';
import { OPEN_WORLD_TEMPLATE } from '../sdk/starting-world.ts';
// Games and their versions, as plain files:
//   <data>/games/<id>/game.json, versions.json, v/<n>.js
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { HttpError } from './errors.ts';
import { findSecret } from './secrets.ts';
import { digestCode } from './quality.ts';
import { readQA } from '../genie/autonomous-qa.ts';
import { lostQAChecks } from '../genie/release-rules.ts';
import { genres, matchesDiscovery, modes, noDiscoveryFilters, readDiscovery, styles, validateDiscovery, type DiscoveryFilters, type DiscoveryMetadata } from '../sdk/discovery.ts';
import { dataDir, isId, newId, readJson, ROOT, withLock, writeAtomic } from './files.ts';

export type Game = {
  hosting?: { maxPlayers: number; access: 'open' | 'invite' };
  id: string; title: string; ownerId: string; remixOf?: string;
  createdAt: number; draft: number; live: number | null;
  publishedAt?: number; // the first time it was published; older games do not have it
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
type PackRelease = { version: number; uses: Use[]; terms: Use[]; qaRequired?: true };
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

/** What a starter is called, or its folder name when it does not say. */
async function templateTitle(name: string): Promise<string> {
  const meta = await readJson<{ title?: unknown }>(path.join(templatesDir(), name, 'meta.json'), {}).catch(() => ({ title: undefined }));
  return cleanText(meta.title, 80) || name;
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
      // Builders of the new game read this, so a title nobody else may see is not written into it.
      note = source.live === null ? 'Remixed from another game of yours' : `Remixed from ${cleanText(source.title, 80) || 'another game'}`;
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
    note = `Started from ${await templateTitle(template)}`;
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
  const game = await readJson<Trashed | null>(gameFile(id), null);
  if (game) delete game.deletedAt; // left behind only if a restore stopped half way
  return game;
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

// Version files and the game pointer remain the source of truth. An optional
// index failure must not turn an already durable save into a failed/surprising retry.
async function refreshReferenceFile(id:string, version:number, code:string) {
  try { await writeAtomic(path.join(gameDir(id),'references.json'),JSON.stringify(buildReferenceIndex(id,version,code))); }
  catch { /* repaired from authoritative source on the next access */ }
}

/** Private, derivative snapshot. The same game lock covers save, rollback and trash. */
export function gameReferences(id: string, expected?: number): Promise<ReferenceIndex> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    if (expected !== undefined && expected !== game.draft) throw new HttpError(409, 'The draft changed. Refresh its references.');
    const code = await readFile(codeFile(id, game.draft), 'utf8');
    const index = buildReferenceIndex(id, game.draft, code);
    const file = path.join(gameDir(id), 'references.json');
    // The derivative file is deliberately rebuilt from saved source rather than trusted
    // as input (including after a corrupt or outdated file). Avoid needless writes.
    const old = await readJson<ReferenceIndex | null>(file, null).catch(() => null);
    if (old?.schema !== index.schema || old.version !== index.version || old.digest !== index.digest || JSON.stringify(old) !== JSON.stringify(index))
      await writeAtomic(file, JSON.stringify(index));
    return index;
  });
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
    await refreshReferenceFile(id,n,code);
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
    const code = await readFile(codeFile(id,n),'utf8').catch(() => null);
    if(code!==null)await refreshReferenceFile(id,n,code);
  });
}

const SLUG = /^(?=.{3,40}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_STEM = 36; // of the 40, the rest is for -2 to -999
const FILLER = new Set('a an the of on in and or to with for at by'.split(' '));
/** A title as a link: whole words only (unless one word is too long by itself), not ending on a filler word. */
function slugFrom(title: string): string {
  let slug = title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug.length > SLUG_STEM) {
    const end = slug.lastIndexOf('-', SLUG_STEM);
    slug = slug.slice(0, end > 0 ? end : SLUG_STEM);
  }
  const words = slug.split('-');
  while (words.length > 1 && FILLER.has(words.at(-1)!)) words.pop();
  return words.join('-');
}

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

/** QA retention survives unpublishing and pruning the last released source.
 * Old release records lack this marker: consult their immutable source when
 * available, but do not block a legacy game's publication for a pruned record. */
export async function releaseQAFaults(game: Game, code: string, n: number): Promise<string[]> {
  if (game.live !== null) return lostQAChecks(code,game.live === n ? null : await readCode(game.id,game.live));
  const last = await readPackRelease(game.id);
  if (!last || last.version === n) return [];
  if (last.qaRequired) return lostQAChecks(code,null,true);
  const previous = await readCode(game.id,last.version).catch((err: NodeJS.ErrnoException) => {
    if ((err instanceof HttpError && err.status === 404) || err.code === 'ENOENT') return null;
    throw err;
  });
  return lostQAChecks(code,previous);
}

/** Makes a version the one everybody plays: the draft, or an older one to take a bad release back. */
export function publish(id: string, version?: number, verified?: { digest: string; base: number }, qaVerifiedDigest?: string): Promise<void> {
  return withLock(`game:${id}`, async () => {
    const game = await mustGet(id);
    const n = version ?? game.draft;
    const code = await readCode(id, n);
    // Recheck while holding the release lock, including the last release kept
    // after unpublishing. A concurrent release cannot erase its QA contract.
    const lostQA = await releaseQAFaults(game,code,n);
    if (lostQA.length) throw new HttpError(409, 'Not published. ' + lostQA[0]);
    let requiresQA = false;
    try { requiresQA = !!readQA(code)?.length; }
    catch (err) { if(n !== game.live) throw new HttpError(409, 'Not published. ' + (err as Error).message.slice(0,600)); }
    if(n !== game.live && requiresQA && qaVerifiedDigest !== digestCode(code))
      throw new HttpError(409, 'Not published. Declared autonomous QA requires a passing solo test for every probe on this exact revision.');
    if (verified && (game.draft !== verified.base || n !== game.draft || digestCode(code) !== verified.digest))
      throw new HttpError(409, 'The tested draft changed; review and test again');
    const secret = findSecret(code);
    if (secret) throw new HttpError(400, `Not published: the game contains what looks like ${secret}. Anyone could read it. Ask the genie to remove it.`);
    // Only the first release counts for Newest, so publishing again cannot move a game up. A game from before
    // this was noted stays at the day it was made; a cover, plays or likes say it was out once, though offline now.
    if (game.live === null) game.publishedAt ??= game.cover === undefined && !game.plays && !game.likes ? Date.now() : game.createdAt;
    // Commit attribution and the live revision together. A concurrent remix
    // must never copy a release with another release's terms.
    const { uses, terms } = await (await import('./packs.ts')).releasePackUses(game, code);
    await writeAtomic(packReleaseFile(id), JSON.stringify({ version: n, uses, terms, ...(requiresQA ? { qaRequired: true as const } : {}) } satisfies PackRelease));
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
      game.slug = SLUG.test(slug) ? slug : `game-${id}`; // a number past 999 would make it too long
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
    if (game.live !== null) game.publishedAt ??= game.createdAt; // an older game keeps its place when it comes back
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

/** Without case and accents, for search. Curly apostrophes and the other hyphen count as the typed ones. */
const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[\u2018\u2019]/g, "'").replace(/\u2010/g, '-');
/** What a search word may find for each category: its id and its readable label. */
const kindText = new Map([genres, modes, styles].flatMap((kinds) => Object.entries(kinds).map(([id, label]) => [id, fold(`${id} ${label}`)] as const)));
/** Words that say nothing about which game is meant. Not FILLER, which is for links. */
const NOISE = new Set('a an the of to in on for with by and my me some game games play online'.split(' '));
/** Everyday words, and the category or common title word each also stands for. */
const ALIKE = new Map<string, string[]>(Object.entries({
  race: ['racing'], racer: ['racing', 'race'], racing: ['race'], driving: ['racing'],
  shooting: ['shoot'], fps: ['shooter'],
  obby: ['platformer', 'obstacle'], parkour: ['platformer', 'obstacle'],
  pvp: ['versus'], cooperative: ['coop'], rts: ['strategy'],
}));
/** The words of folded text, without the quotes or dashes around them. */
const wordsIn = (s: string) => s.split(/[^\p{L}\p{N}'-]+/u).map((w) => w.replace(/^['-]+|['-]+$/g, '')).filter(Boolean);
const unhyphened = (s: string) => s.replaceAll('-', '');
/** Folded text with its hyphens both kept and removed. */
const bothWays = (s: string) => `${s}\n${unhyphened(s)}`;
/** For asking whether a word of the text begins with something: look for it after a space. */
const starts = (s: string) => { const w = wordsIn(s).join(' '); return ` ${w} ${unhyphened(w)}`; };
/** For asking whether the text has something as a whole word: look for it between spaces.
 *  A hyphenated word also counts as its parts, and a word with 's also without it. */
const wholeWords = (s: string) => {
  const w = wordsIn(s);
  const bare = (x: string) => x.replace(/'s$/, '');
  return [w, w.map(bare), w.flatMap((x) => x.split('-').map(bare))].map((list) => ` ${list.join(' ')} `).join('\n');
};
/** The ways one typed word may be written. `typed`, the word with and without hyphens, may be found anywhere in a text.
 *  `singular`, what a simple English plural leaves, only as a whole word: "cars" is not about a card. */
function formsOf(word: string): { typed: string[]; singular: string[] } {
  const typed = [word];
  const singular: string[] = [];
  if (word.includes('-')) typed.push(unhyphened(word), word.replaceAll('-', ' '));
  if (word.length >= 4 && /^[a-z'-]+s$/.test(word) && !word.endsWith('ss') && !word.endsWith('us')) {
    singular.push(word.slice(0, -1));
    if (word.endsWith('ies')) singular.push(`${word.slice(0, -3)}y`);
  }
  return { typed, singular };
}
/** Whether the text starts with what was typed and stops inside a longer word, as "car" does in "card".
 *  Only asked of Latin letters and digits: other writing may have no spaces. */
const cutShort = (s: string, p: string) => /[a-z0-9]$/.test(p) && /^[a-z0-9]/.test(s.slice(p.length));

/** What was typed, ready to compare with games; null when nothing was. */
function readSearch(q: string) {
  const raw = fold(q.slice(0, 100)).replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const bare = raw.replace(/^["'“”«»「」]+|["'“”«»「」]+$/g, '').trim() || raw;
  const all = wordsIn(bare);
  const telling = all.filter((w) => !NOISE.has(w));
  const words = (telling.length ? telling : all).slice(0, 8).map((w) => {
    const { typed, singular } = formsOf(w);
    return { typed, singular, alike: [...typed, ...singular].flatMap((f) => ALIKE.get(f) ?? []) };
  });
  const phrases = [raw, bare, unhyphened(bare)].filter(Boolean);
  return { phrases, words, byMaker: bare.startsWith('by ') };
}

/** How well a game answers a search, lower is better, or null when it does not.
 *  1 the title is what was typed, 2 starts with it, 3 has every word as a whole word, 3.5 has every word at the start of a word,
 *  4 has every word, 4.5 is by the maker asked for with "by", 5 has every word somewhere in what is known about it.
 *  A title that starts with what was typed only partway through a word, as "Card" does with "car", is 3.2. */
function matchRank({ phrases, words, byMaker }: NonNullable<ReturnType<typeof readSearch>>, g: Game, maker: string): number | null {
  const title = fold(g.title).replace(/\s+/g, ' ').trim();
  const name = bothWays(title);
  const titled = () => {
    const ways = [title, unhyphened(title)];
    if (phrases.some((p) => ways.includes(p))) return 1;
    const begins = phrases.flatMap((p) => ways.filter((t) => t.startsWith(p)).map((t) => cutShort(t, p)));
    return !begins.length ? null : begins.includes(false) ? 2 : 3.2;
  };
  // only punctuation or pictures were typed: the title has to hold them as they are
  if (!words.length) return titled() ?? (phrases.some((p) => title.includes(p)) ? 4 : null);

  const d = readDiscovery(g.discovery);
  const kinds = [d.genre, ...(d.modes ?? []), d.style].map((k) => (k && kindText.get(k)) || '');
  const who = bothWays(fold(maker));
  const rest = [fold(g.blurb ?? ''), ...kinds].join('\n');
  const text = [name, who, bothWays(rest)].join('\n');
  // the word lists are only made when a search needs them
  let begun: string | undefined; // for a word with another meaning
  let whole: string | undefined; // for a plural that was cut
  let headed: string | undefined; // the title's whole words
  const inTitle = (f: string) => (headed ??= wholeWords(name)).includes(` ${f} `);
  const found = words.every(({ typed, singular, alike }) => typed.some((f) => text.includes(f))
    || singular.some((f) => (whole ??= wholeWords(text)).includes(` ${f} `))
    || alike.some((a) => (begun ??= starts(text)).includes(` ${a}`)));
  if (!found) return null;

  const exact = titled();
  if (exact !== null && exact < 3) return exact;
  if (words.every(({ typed, singular }) => [...typed, ...singular].some(inTitle))) return 3;
  if (exact !== null) return exact;
  const heads = starts(title);
  if (words.every(({ typed, singular }) => typed.some((f) => heads.includes(` ${f}`)) || singular.some(inTitle))) return 3.5;
  if (words.every(({ typed, singular }) => typed.some((f) => name.includes(f)) || singular.some(inTitle))) return 4;
  let theirWords: string | undefined;
  const theirs = ({ typed, singular }: (typeof words)[number]) => typed.some((f) => who.includes(f))
    || singular.some((f) => (theirWords ??= wholeWords(who)).includes(` ${f} `));
  return byMaker && words.every(theirs) ? 4.5 : 5;
}

const publishedAt = (g: Game) => g.publishedAt ?? g.createdAt;

/** Published and listed games, the latest first release first. `top` is by likes, then plays. `playing` puts the most players first, then as `top`.
 *  A search puts the best match first, and keeps that order among equally good ones.
 *  `makers` holds the public names of owners, so that a search finds them too. */
export async function discover(q = '', sort = 'new', filters:DiscoveryFilters=noDiscoveryFilters, playing: ReadonlyMap<string, number> = new Map(), makers: ReadonlyMap<string, string> = new Map()): Promise<Game[]> {
  const search = readSearch(q);
  const ranks = new Map<string, number>();
  const hits = (await listGames({ published: true })).filter((g) => {
    if (!matchesDiscovery(g, filters)) return false;
    if (!search) return true;
    const rank = matchRank(search, g, makers.get(g.ownerId) ?? '');
    if (rank !== null) ranks.set(g.id, rank);
    return rank !== null;
  });
  hits.sort((x, y) => publishedAt(y) - publishedAt(x) || y.createdAt - x.createdAt || x.id.localeCompare(y.id));
  const now = (g: Game) => (sort === 'playing' ? (playing.get(g.id) ?? 0) : 0);
  if (sort === 'top' || sort === 'playing') hits.sort((x, y) => now(y) - now(x) || (y.likes ?? 0) - (x.likes ?? 0) || (y.plays ?? 0) - (x.plays ?? 0));
  if (search) hits.sort((x, y) => ranks.get(x.id)! - ranks.get(y.id)!); // a stable sort: the order above stays within a rank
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

const trashRoot = () => path.join(dataDir(), 'trash');
const trashDir = (id: string) => path.join(trashRoot(), id);
type Trashed = Game & { deletedAt?: number }; // the field is only ever in the trash
/** A game in the trash, as its owner is told about it. */
export type DeletedGame = { id: string; title: string; deletedAt: number; published: boolean };
type Binned = DeletedGame & { ownerId: string };
// Like the index of games: each data folder's trash is read once, then kept current by deleteGame and restoreGame.
const trashIndexes = new Map<string, Promise<Map<string, Binned>>>();
async function readBinned(id: string): Promise<Binned | null> {
  const g = await readJson<Trashed | null>(path.join(trashDir(id), 'game.json'), null);
  if (!g || typeof g.ownerId !== 'string' || typeof g.title !== 'string') return null;
  // games deleted before the time was noted: when their folder last changed
  const deletedAt = Number.isFinite(g.deletedAt) ? g.deletedAt! : Math.round((await stat(trashDir(id))).mtimeMs);
  return { id, ownerId: g.ownerId, title: g.title, deletedAt, published: typeof g.live === 'number' };
}
async function loadTrash(dir: string): Promise<Map<string, Binned>> {
  const out = new Map<string, Binned>();
  let ids: string[];
  try {
    ids = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return out;
    throw err;
  }
  for (const id of ids) {
    const g = isId(id) ? await readBinned(id).catch(() => null) : null;
    if (g) out.set(id, g);
  }
  return out;
}
function trashIndex(): Promise<Map<string, Binned>> {
  const dir = trashRoot();
  let index = trashIndexes.get(dir);
  if (!index) {
    trashIndexes.set(dir, (index = loadTrash(dir)));
    index.catch(() => trashIndexes.delete(dir));
  }
  return index;
}
/** The owner's deleted games, the latest first. */
export async function listDeleted(ownerId: string): Promise<DeletedGame[]> {
  return [...(await trashIndex()).values()]
    .filter((g) => g.ownerId === ownerId)
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, 20)
    .map(({ id, title, deletedAt, published }) => ({ id, title, deletedAt, published }));
}
/** Moved aside, not erased, so it can be brought back. */
export function deleteGame(id: string): Promise<void> {
  return withLock(`game:${id}`, async () => {
    await mustGet(id);
    await mkdir(path.dirname(trashDir(id)), { recursive: true });
    await rename(gameDir(id), trashDir(id));
    // Only now that the game is safely there: without the time, the folder's own is used.
    try {
      const file = path.join(trashDir(id), 'game.json');
      await writeAtomic(file, JSON.stringify({ ...await readJson<Trashed | null>(file, null), deletedAt: Date.now() }));
    } catch {
      // The game is deleted and can still be brought back.
    }
    // an index not read yet will find it on disk; the delete has happened whatever this does
    const trash = await trashIndexes.get(trashRoot())?.catch(() => null);
    const binned = trash && await readBinned(id).catch(() => null);
    if (binned) trash.set(id, binned);
    (await gameIndex()).delete(id);
    changed(id);
  });
}
export function restoreGame(id: string, ownerId: string): Promise<Game> {
  return withLock(`game:${id}`, () => withLock('slugs', async () => {
    const dir = gameDir(id); // checks the id before it is used in a path
    const game = await readJson<Trashed | null>(path.join(trashDir(id), 'game.json'), null);
    if (!game || game.ownerId !== ownerId) throw new HttpError(404, 'No such game');
    await rename(trashDir(id), dir);
    (await trashIndexes.get(trashRoot())?.catch(() => null))?.delete(id);
    delete game.deletedAt;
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
