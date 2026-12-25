/** Owner-curated public-listed games, backed by a private ordered shelf. */
import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from '../errors.ts';
import { isId, withLock } from '../files.ts';
import { cleanText, getGame, listGames, type Game } from '../store.ts';
import type { OwnedProjectCard, ProfileShowcasePayload, ShowcaseCard } from '../../sdk/profile-showcase.ts';

const MAX_PINS = 6;
const MAX_CARDS = 100;
const listed = (g: Game | null | undefined, owner: string): g is Game => !!g && g.ownerId === owner && Number.isSafeInteger(g.live) && Number(g.live) > 0 && !g.unlisted;
const count = (n: unknown): number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;
const byRecent = (a: Game, b: Game) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);
function publicCard(g: Game): ShowcaseCard {
  const image = g.picture || (Number.isSafeInteger(g.cover) && Number(g.cover) > 0 ? g.cover : undefined);
  return {
    id: g.id, title: cleanText(g.title, 80) || 'Untitled game',
    ...(g.blurb ? { blurb: cleanText(g.blurb, 200) } : {}),
    href: `/p/${g.id}`,
    ...(image ? { image: `/api/games/${g.id}/cover?v=${encodeURIComponent(String(image))}` } : {}),
    likes: count(g.likes), plays: count(g.plays),
  };
}
function privateCard(g: Game): OwnedProjectCard {
  return { id: g.id, title: cleanText(g.title, 80) || 'Untitled game', href: `/g/${g.id}`, state: g.live === null ? 'draft' : 'unlisted' };
}
function validPins(raw: unknown): raw is string[] {
  return Array.isArray(raw) && raw.length <= MAX_PINS && raw.every(isId) && new Set(raw).size === raw.length;
}
/** Lock game keys in stable order. Ownership/listing cannot change midway
 * through a pin mutation or the snapshot which projects its public cards. */
function withGameLocks<T>(ids: string[], fn: () => Promise<T>): Promise<T> {
  const keys = [...new Set(ids)].sort();
  const next = (i: number): Promise<T> => i === keys.length ? fn() : withLock(`game:${keys[i]}`, () => next(i + 1));
  return next(0);
}

export function createProfileShowcase(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS social_profile_showcase (
    owner TEXT PRIMARY KEY, pins TEXT NOT NULL
  )`);
  function pinsFor(id: string): string[] {
    const row = db.prepare('SELECT pins FROM social_profile_showcase WHERE owner=?').get(id);
    if (!row) return [];
    try { const pins: unknown = JSON.parse(String(row.pins)); return validPins(pins) ? pins : []; }
    catch { return []; }
  }
  // Callers authenticate the owner for publicOnly=false and check public profile
  // settings/blocks before and after get(...,true). The projection itself never
  // reads another creator's drafts or grants access to any game.
  async function get(id: string, publicOnly: boolean): Promise<ProfileShowcasePayload> {
    return withLock(`profile-showcase:${id}`, async () => {
      const pins = pinsFor(id);
      const indexed = (await listGames({ ownerId: id, ...(publicOnly ? { published: true } : {}) })).filter(g => isId(g.id));
      const candidates = indexed.filter(g => listed(g, id)).sort(byRecent).slice(0, MAX_CARDS);
      const privateCandidates = publicOnly ? [] : indexed.filter(g => g.ownerId === id && !listed(g, id)).sort(byRecent).slice(0, MAX_CARDS);
      const ids = [...new Set([...pins, ...candidates.map(g => g.id), ...privateCandidates.map(g => g.id)])];
      return withGameLocks(ids, async () => {
        const fresh = await Promise.all(ids.map(getGame));
        const owned = fresh.filter((g): g is Game => !!g && g.ownerId === id).sort(byRecent);
        const entries = owned.filter(g => listed(g, id));
        const byId = new Map(entries.map(g => [g.id, publicCard(g)]));
        const pinned = pins.flatMap(gameId => { const card = byId.get(gameId); return card ? [card] : []; });
        // Pinned cards remain selectable even if the creator owns more than our
        // bounded ordinary shelf. Every card originates from the fresh record.
        const rest = entries.filter(g => !pins.includes(g.id)).slice(0, Math.max(0, MAX_CARDS - pinned.length)).map(publicCard);
        return {
          pinned, games: [...pinned, ...rest], maxPins: MAX_PINS,
          ...(!publicOnly ? { otherProjects: owned.filter(g => !listed(g, id)).slice(0, MAX_CARDS).map(privateCard) } : {}),
        };
      });
    });
  }
  async function set(id: string, raw: unknown): Promise<ProfileShowcasePayload> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length !== 1 || !Object.hasOwn(raw, 'pins') || !validPins((raw as { pins: unknown }).pins))
      throw new HttpError(400, 'Choose up to six distinct published games');
    const pins = [...(raw as { pins: string[] }).pins];
    await withLock(`profile-showcase:${id}`, () => withGameLocks(pins, async () => {
      // Recheck all submitted IDs under the same lock as store.publish,
      // unpublish, change visibility and deletion. Never reveal why an
      // unowned, missing, draft or unlisted ID is invalid.
      for (const gameId of pins) if (!listed(await getGame(gameId), id)) throw new HttpError(404, 'Choose only your own publicly listed games');
      db.prepare(`INSERT INTO social_profile_showcase(owner,pins) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET pins=excluded.pins`).run(id, JSON.stringify(pins));
    }));
    return get(id, false);
  }
  return { get, set };
}
