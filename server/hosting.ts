// How a game is hosted: the few choices its owner makes, and the manifest that states them.
import { HttpError } from './errors.ts';
import { ROOM_CAP } from './rooms.ts';
import type { Game } from './store.ts';

export type Hosting = { maxPlayers: number; access: 'open' | 'invite' };

export const hostingOf = (game: Pick<Game, 'hosting'>): Hosting => ({ maxPlayers: ROOM_CAP, access: 'open', ...game.hosting });

export function cleanHosting(input: Record<string, unknown>): Hosting {
  const maxPlayers = Number(input.maxPlayers);
  if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > ROOM_CAP) throw new HttpError(400, `Players per room is 1 to ${ROOM_CAP}`);
  if (input.access !== 'open' && input.access !== 'invite') throw new HttpError(400, 'A game is open to all, or invite only');
  return { maxPlayers, access: input.access };
}

/** genie.config.json. It reports what the platform does; only maxPlayers and access are the owner's to choose. */
export const manifest = (game: Game) => ({
  name: game.title,
  runtime: 'browser',
  entry: 'game.js',
  networking: 'shared-rooms', // the server relays; one player in each room simulates
  ...hostingOf(game),
  persistence: 'world', // a room's kept world is saved, up to 6 KB
  stateRate: 12, // player state messages a second
  idleShutdown: 'when-empty',
  reconnectSeconds: 30,
  releaseIsolation: 'pinned',
});
