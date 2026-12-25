import type { Game } from './api.ts';

export type Origin = { kind: 'original' | 'remix' } | { kind: 'remix-of'; source: Game; by?: string };

/** What the play page prints about where a world comes from and who made it. `source` is the answer about
    `game.remixOf`, when one has come. It is named only while it is published
    and listed (an unlisted game is found only by people who were given its link), and only if it is that game. */
export function worldCredit(game: Pick<Game, 'id' | 'by' | 'remixOf'>, source?: Game | null): { maker?: string; origin: Origin } {
  const maker = game.by || undefined; // nothing at all for a maker with no public name
  if (!game.remixOf) return { maker, origin: { kind: 'original' } };
  if (!source || source.id !== game.remixOf || source.id === game.id || source.live === null || source.unlisted) return { maker, origin: { kind: 'remix' } };
  return { maker, origin: { kind: 'remix-of', source, ...(source.by ? { by: source.by } : {}) } };
}
