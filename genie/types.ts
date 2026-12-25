import type { testGame } from './test-game.ts';

import type { StudioStageContext } from './studio-team.ts';
import type { RunEvent } from './run-contract.ts';
export type GenieEvent = RunEvent;

/** The money of one piece of work, when somebody is billed for it. */
export type Purse = { id?: string; spend(dollars: number): void; empty(): boolean; left?(): number };
export const SPENT = 'This used up the budget for one job. Nothing was changed. Raise the limit under Budget, or ask for less at once.';

export type WishInput = {
  purse?: Purse;
  /** Server-provided untrusted public search excerpts, only after explicit creator request. */
  /** Original creator text, before the server appends private context. */
  researchWish?: string;
  webResearch?: import('./web-research.ts').WebResearch;
  /** Trusted server-only roadmap stage metadata. Descriptive text remains untrusted. */
  studioStage?: StudioStageContext;
  /** Bounded descriptive project/mentor context, separate from the wish routing text. */
  studioContext?: string;
  /** Saved-draft static source references (untrusted descriptive data, not live state). */
  projectReferences?: Pick<import('../sdk/game-references.ts').ReferenceIndex,'version'|'digest'|'references'|'truncated'>;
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
  /** The unchanged starting world of a brand new game; set only for a new-game request. */
  starterCode?: string;
  wish: string;
  history: { wish: string; summary: string }[];
  /** Lasting facts noted on earlier wishes. */
  memory?: string[];
  /** Structured owner settings and an editor summary. Neither is a short model-authored memory. */
  tokenSettings?: string;
  layoutDescription?: string;
  /** Files in the owner's library that a game may use. */
  assets?: { id: string; name: string; kind: string; clips?: string[]; metres?: number[]; triangles?: number; skeleton?: string; turn?: number; lies?: true; notes?: string[] }[];
  /** Who is wishing: their add-on library is theirs alone. */
  owner?: string;
  onEvent: (e: GenieEvent) => void;
  signal?: AbortSignal;
};

/** `tweaks` is set when only settings changed: a running game can apply them without restarting. */
export type WishResult = { /** Authoring research only: no new draft or review candidate. */ researchOnly?: true; code: string; summary: string; tweaks?: Record<string, unknown>; remember?: string[]; /** A tested intermediate candidate returned on budget/time exhaustion, not a fully completed wish. */ partial?: true };

/** The game tester. Providers take it as a dependency so they can be tested without Chrome. */
export type Tester = typeof testGame;

/** An error whose message is safe and useful to show to the player. */
export class GenieError extends Error {}

export class BudgetError extends GenieError {}

const REFUSED: Record<string, string> = {
  cyber: 'it looked like a request for hacking or harmful software',
  bio: 'it looked like a request about dangerous biology or chemistry',
  general_harms: 'it looked like something that could hurt people',
  cryptanalysis: 'it looked like a request to break real encryption',
  reasoning_extraction: 'it asked the Genie to show its private thinking',
  frontier_llm: 'it looked like a request to build advanced AI systems',
};
/** The model's own safety check stopped the wish, so the model wrote no reason itself. */
export function refusal(details?: { category?: string | null } | null): GenieError {
  const why = Object.hasOwn(REFUSED, details?.category ?? '') && REFUSED[details!.category!];
  return new GenieError(why
    ? `The Genie will not grant that wish, because ${why}. Your game was not changed. If you meant something harmless, say it in other words.`
    : 'The Genie will not grant that wish: a safety check stopped it and did not say which part was the problem. Your game was not changed. Try saying it in other words, or leave out anything violent, sexual or dangerous.');
}
