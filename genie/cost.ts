// What a call costs, the daily spend cap, and which failures are worth trying on another model.
import Anthropic from '@anthropic-ai/sdk';
import type { Usage } from './metrics.ts';

// US dollars per million tokens at list price: input, output, cache read. On the local CLI this is
// what the same work would cost on the API, not what a subscription is charged.
const PRICES: [RegExp, number, number, number][] = [
  [/haiku/, 0.1, 0.5, 0.01],
  [/sonnet/, 2, 10, 0.1],
  [/opus/, 4, 20, 0.2],
  [/.*/, 8, 40, 0.4], // unknown: assume dear, so the cap errs on the safe side
];

export function price(model: string, u: Usage): number {
  const [, input, output, read] = PRICES.find(([name]) => name.test(model))!;
  return (u.input * input + u.output * output + u.cacheRead * read) / 1e6;
}

export const FALLBACK_MODEL = () => process.env.GENIE_FALLBACK_MODEL || 'claude-sonnet-5-6';
export function dailyBudget(): number {
  const raw = process.env.GENIE_DAILY_BUDGET_USD?.trim();
  if (!raw) return Infinity;
  const limit = Number(raw);
  return Number.isFinite(limit) && limit >= 0 ? limit : 0;
}

/** The model or the road to it failed, as opposed to the model saying no. */
export function isDown(err: unknown): boolean {
  if (err instanceof Anthropic.APIConnectionError) return true;
  if (err instanceof Anthropic.APIError) return err.status === 404 || err.status === 429 || (err.status ?? 0) >= 500;
  return /claude CLI (failed|reported an error)/.test((err as Error)?.message ?? '');
}
