// What the profile page works out from what it is told. No imports, so it can be tested.

/** A game an achievement came from, when the server says this person may see it. */
export type ShownGame = { title: string; slug?: string; live: boolean };
type Earned = Record<string, Record<string, { title: string; at: number }>>;
export type Award = { key: string; title: string; at: number };
/** One game's achievements. Without a game it holds those of all the games that cannot be named. */
export type AwardGroup = { id: string; game?: ShownGame & { id: string }; awards: Award[] };

const newestFirst = (a: Award, b: Award) => b.at - a.at;

/** The game with the newest achievement comes first, and games that cannot be named come last. */
export function groupAwards(achievements: Earned, games: Record<string, ShownGame> = {}): AwardGroup[] {
  const named: AwardGroup[] = [], gone: Award[] = [];
  for (const [id, list] of Object.entries(achievements)) {
    const awards = Object.entries(list).map(([a, { title, at }]) => ({ key: `${id}/${a}`, title, at }));
    if (!awards.length) continue;
    if (Object.hasOwn(games, id)) named.push({ id, game: { ...games[id]!, id }, awards: awards.sort(newestFirst) });
    else gone.push(...awards);
  }
  named.sort((a, b) => newestFirst(a.awards[0]!, b.awards[0]!));
  return gone.length ? [...named, { id: 'gone', awards: gone.sort(newestFirst) }] : named;
}

/** A day in words, as '24 December 2026'. Empty for a time that is not one. */
export function dayWords(at: number): string {
  const day = new Date(at);
  return Number.isNaN(day.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(day);
}
