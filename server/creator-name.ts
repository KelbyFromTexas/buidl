// The public name of whoever made a published game. A name is shown only when somebody chose it: never an address,
// never one the site made up.
import * as players from './players.ts';
import type { Game } from './store.ts';

const MAX_NAME = 32;
const KEEP_MS = 60_000; // a changed name may take this long to show
const MAX_KEPT = 10_000; // more owners than this are read each time rather than pushing each other out
const AT_ONCE = 8;

// Direction marks and overrides, and characters that take no room. The zero width joiner stays: emoji are made with it.
const HIDDEN = /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\p{Cs}]+/gu;
const ADDRESS = /(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])|0x[0-9a-f]{40}/i;
// What an account is called before anybody names it: see server/auth.ts and server/wallets.ts.
const AUTOMATIC = /^(?:player-\S{1,4}|guest|\S{4}…\S{4})$/i;

/** The name as it may be shown to anybody, or undefined when it should not be shown. */
export function publicName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const name = raw.replace(HIDDEN, '').replace(/[\p{Cc}\s]+/gu, ' ').trim();
  // Checked without the characters that draw nothing, so one of them cannot break an address or '@' apart.
  const bare = name.replace(/\p{Default_Ignorable_Code_Point}/gu, ''), plain = bare.normalize('NFKC');
  if (!plain.trim() || plain.includes('@') || ADDRESS.test(plain) || AUTOMATIC.test(bare)) return undefined;
  return [...name].slice(0, MAX_NAME).join('').trim();
}

export function creatorNames(read: (id: string) => Promise<{ name?: unknown } | null> = players.findProfile, now = Date.now) {
  const kept = new Map<string, { until: number; name: Promise<string | undefined> }>();

  /** Never fails, and never makes a profile. */
  function of(ownerId: string): Promise<string | undefined> {
    const known = kept.get(ownerId);
    if (known && known.until > now()) return known.name;
    kept.delete(ownerId);
    // Kept in the order they were read, so the first is the first to run out.
    const oldest = kept.entries().next().value;
    if (kept.size >= MAX_KEPT && oldest && oldest[1].until <= now()) kept.delete(oldest[0]);
    const name = (async () => publicName((await read(ownerId))?.name))().catch(() => undefined);
    if (kept.size < MAX_KEPT) kept.set(ownerId, { until: now() + KEEP_MS, name });
    return name;
  }

  /** The public names of these owners, a few read at a time. Those without one are left out. */
  async function names(ownerIds: Iterable<string>): Promise<Map<string, string>> {
    const owners = [...new Set(ownerIds)];
    const found = new Map<string, string>();
    for (let i = 0; i < owners.length; i += AT_ONCE) {
      await Promise.all(owners.slice(i, i + AT_ONCE).map(async (id) => {
        const name = await of(id);
        if (name) found.set(id, name);
      }));
    }
    return found;
  }

  /** The games as anybody may see them: published ones say who made them. */
  async function credit<G extends Game>(games: G[]): Promise<(G & { by?: string })[]> {
    const found = await names(games.filter((g) => g.live !== null).map((g) => g.ownerId));
    return games.map((g) => {
      const by = g.live === null ? undefined : found.get(g.ownerId);
      return by ? { ...g, by } : g;
    });
  }

  return { of, names, credit };
}
