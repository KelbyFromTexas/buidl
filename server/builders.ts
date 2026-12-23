// Who may build a game besides its owner. The owner hands out a link; whoever opens it signed in joins.
// Builders arrange, code, undo and test, and make wishes up to a daily limit if the owner sets one.
// Other money, tokens, publishing and this list stay the owner's.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { User } from './auth.ts';
import { units } from './chain.ts';
import { HttpError } from './errors.ts';
import { dataDir, newId, withLock, writeAtomic } from './files.ts';
import { cleanText } from './store.ts';
import type { Game } from './store.ts';

export const MAX_BUILDERS = 10;
const INVITE_MS = 7 * 24 * 3600_000;

/** `id` names the membership, not the person: joining again gives a new one, so old keys stay dead. */
type Member = { id: string; user: string; name: string; at: number };
/** `room` is the secret name of the live room; `rev` changes whenever the list or what builders may do does.
 *  `wish` is what each builder may use of the game's budget in a day, in millionths of a dollar. */
type Team = { room: string; rev: number; owner: string; members: Member[]; wish?: number; invite?: { hash: string; ends: number } };
type Teams = Record<string, Team>;

const file = () => path.join(dataDir(), 'builders.json');
const cache = new Map<string, Teams>(); // by file; one process owns the folder
function all(): Teams {
  const f = file();
  let teams = cache.get(f);
  if (!teams) {
    try {
      teams = JSON.parse(readFileSync(f, 'utf8')) as Teams;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      teams = {};
    }
    cache.set(f, teams);
  }
  return teams;
}
const teamOf = (gameId: string): Team | undefined => (Object.hasOwn(all(), gameId) ? all()[gameId] : undefined);

/** Changes a copy, and only believes it once it is on disk. */
function change<T>(gameId: string, fn: (team: Team) => T): Promise<T> {
  return withLock('builders', async () => {
    const f = file();
    const team = structuredClone(teamOf(gameId) ?? { room: newRoom(), rev: 0, owner: '', members: [] });
    const out = fn(team);
    team.rev++;
    const next = { ...all(), [gameId]: team };
    await writeAtomic(f, JSON.stringify(next));
    cache.set(f, next);
    return out;
  });
}
const newRoom = () => `b-${randomBytes(18).toString('base64url')}`;
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

export const memberOf = (gameId: string, userId: string | undefined) => teamOf(gameId)?.members.find((m) => m.user === userId);
export const members = (gameId: string): readonly { id: string; user: string }[] => teamOf(gameId)?.members ?? [];
export const wishLimit = (gameId: string) => teamOf(gameId)?.wish ?? 0;
export const isMember = (gameId: string, memberId: string) => !!teamOf(gameId)?.members.some((m) => m.id === memberId);
export const rev = (gameId: string) => teamOf(gameId)?.rev ?? 0;
export const ownerName = (gameId: string) => teamOf(gameId)?.owner || 'The owner';
export const builds = (userId: string) => Object.entries(all()).filter(([, t]) => t.members.some((m) => m.user === userId)).map(([id]) => id);

/** A new link; the one before it stops working. Shown once: only its hash is kept. */
export function invite(game: Game, owner: User): Promise<{ invite: string; ends: number }> {
  const secret = randomBytes(24).toString('base64url');
  const ends = Date.now() + INVITE_MS;
  return change(game.id, (t) => {
    t.owner = cleanText(owner.name, 24);
    t.invite = { hash: hash(secret), ends };
    return { invite: secret, ends };
  });
}
/** Null closes wishes to builders. */
export async function setWishLimit(gameId: string, limit: unknown): Promise<void> {
  const day = limit === null ? 0 : Number(units(limit, 6));
  if (day > 1000_000_000) throw new HttpError(400, 'A builder can use at most 1000 a day');
  if (day && day < 20_000) throw new HttpError(400, 'Less than 0.02 a day cannot start a wish');
  await change(gameId, (t) => { if (day) t.wish = day; else delete t.wish; });
}
/** Tells open studios to look again. */
export const touch = async (gameId: string) => { if (teamOf(gameId)) await change(gameId, () => {}); };
export const closeInvite = (gameId: string) => change(gameId, (t) => { delete t.invite; });

export async function join(game: Game | null, user: User, secret: unknown): Promise<void> {
  const works = (t: Team | undefined) => typeof secret === 'string' && !!t?.invite && t.invite.ends > Date.now()
    && timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(t.invite.hash));
  // the same answer whether the game, the link or the time is wrong
  const no = new HttpError(404, 'That invite does not work any more. Ask for a new one.');
  if (!game || !works(teamOf(game.id))) throw no;
  if (game.ownerId === user.id || memberOf(game.id, user.id)) return;
  await change(game.id, (t) => {
    if (!works(t)) throw no;
    if (t.members.some((m) => m.user === user.id)) return;
    if (t.members.length >= MAX_BUILDERS) throw new HttpError(429, `A game can have ${MAX_BUILDERS} builders`);
    t.members.push({ id: newId(), user: user.id, name: cleanText(user.name, 24) || 'Builder', at: Date.now() });
  });
}

/** The live room and the invite change too, so whoever left cannot listen in or walk back in. Answers whose account it was. */
export function remove(gameId: string, memberId: string): Promise<string> {
  return change(gameId, (t) => {
    const gone = t.members.find((m) => m.id === memberId);
    if (!gone) throw new HttpError(404, 'No such builder');
    t.members = t.members.filter((m) => m.id !== memberId);
    t.room = newRoom();
    delete t.invite;
    return gone.user;
  });
}

/** What the studio shows. Nobody gets account ids. */
export function view(game: Game, user: User) {
  const t = teamOf(game.id);
  const owner = game.ownerId === user.id;
  return {
    rev: t?.rev ?? 0, me: owner ? 'owner' : memberOf(game.id, user.id)?.id ?? null, most: MAX_BUILDERS,
    people: t ? [{ id: 'owner', name: ownerName(game.id) }, ...t.members.map(({ id, name }) => ({ id, name }))] : [],
    ...(owner ? { inviteEnds: t?.invite && t.invite.ends > Date.now() ? t.invite.ends : null } : {}),
    room: t?.members.length ? t.room : null,
  };
}
