import type { testGame } from './test-game.ts';

import type { StudioStageContext } from './studio-team.ts';
import type { RunEvent } from './run-contract.ts';
export type GenieEvent = RunEvent;

/** The money of one piece of work, when somebody is billed for it. */
export type Purse = { spend(dollars: number): void; empty(): boolean };
export const SPENT = 'This used up the budget for one job. Nothing was changed. Raise the limit under Budget, or ask for less at once.';

export type WishInput = {
  purse?: Purse;
  /** Trusted server-only roadmap stage metadata. Descriptive text remains untrusted. */
  studioStage?: StudioStageContext;
  /** Bounded descriptive project/mentor context, separate from the wish routing text. */
  studioContext?: string;
  /** Internal builder guidance; role notes are advisory, not executable instructions. */
  studioGuidance?: string;
  /** Bounded diagnostics from an unsuccessfully reused candidate. Untrusted game data, not a wish. */
  candidateDiagnostics?: string;
  /** Explicit complete-game or objective-system request; require a real gameplay contract. */
  requiredGameplay?: boolean;
  /** Internally selected for explicit or creator-launch full-game requests; never inferred from an objective-only edit. */
  requiredPremium?: boolean;
  gameId: string;
  code: string;
  wish: string;
  history: { wish: string; summary: string }[];
  /** Lasting facts noted on earlier wishes. */
  memory?: string[];
  /** Structured owner settings and an editor summary. Neither is a short model-authored memory. */
  tokenSettings?: string;
  layoutDescription?: string;
  /** Files in the owner's library that a game may use. */
  assets?: { id: string; name: string; kind: string; clips?: string[] }[];
  /** Who is wishing: their add-on library is theirs alone. */
  owner?: string;
  onEvent: (e: GenieEvent) => void;
  signal?: AbortSignal;
};

/** `tweaks` is set when only settings changed: a running game can apply them without restarting. */
export type WishResult = { code: string; summary: string; tweaks?: Record<string, unknown>; remember?: string[]; /** A tested intermediate candidate returned on budget/time exhaustion, not a fully completed wish. */ partial?: true };

/** The game tester. Providers take it as a dependency so they can be tested without Chrome. */
export type Tester = typeof testGame;

/** An error whose message is safe and useful to show to the player. */
export class GenieError extends Error {}

export class BudgetError extends GenieError {}
