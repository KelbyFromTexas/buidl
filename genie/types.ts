import type { testGame } from './test-game.ts';

export type GenieEvent =
  | { type: 'status'; text: string }
  | { type: 'say'; text: string }
  | { type: 'test'; ok: boolean; errors: string[] }
  | { type: 'done'; version?: number; summary: string; tweaks?: Record<string, unknown> }
  | { type: 'error'; message: string };

export type WishInput = {
  gameId: string;
  code: string;
  wish: string;
  history: { wish: string; summary: string }[];
  /** Lasting facts noted on earlier wishes. */
  memory?: string[];
  /** Files in the owner's library that a game may use. */
  assets?: { id: string; name: string; kind: string; clips?: string[] }[];
  /** Who is wishing: their add-on library is theirs alone. */
  owner?: string;
  onEvent: (e: GenieEvent) => void;
  signal?: AbortSignal;
};

/** `tweaks` is set when only settings changed: a running game can apply them without restarting. */
export type WishResult = { code: string; summary: string; tweaks?: Record<string, unknown>; remember?: string[] };

/** The game tester. Providers take it as a dependency so they can be tested without Chrome. */
export type Tester = typeof testGame;

/** An error whose message is safe and useful to show to the player. */
export class GenieError extends Error {}
