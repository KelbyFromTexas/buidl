import Anthropic from '@anthropic-ai/sdk';
import { runApiWish } from './api.ts';
import { runCliWish } from './cli.ts';
import { testGame } from './test-game.ts';
import { GenieError } from './types.ts';
import type { WishInput, WishResult } from './types.ts';

export type { GenieEvent, WishInput, WishResult } from './types.ts';
export { testGame } from './test-game.ts';

const WISH_TIMEOUT_MS = 20 * 60_000;

function isLoopback(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
}

/** The local CLI spends the developer's own account on their own machine: never on a reachable server. */
function localOnly(): boolean {
  const { HOST, APP_ORIGIN } = process.env;
  if (HOST && !isLoopback(HOST)) return false;
  if (!APP_ORIGIN) return true;
  try {
    return isLoopback(new URL(APP_ORIGIN).hostname);
  } catch {
    return false;
  }
}

export function genieMode(): 'api' | 'claude-cli' | 'off' {
  const env = process.env;
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE) return 'api';
  if (env.GENIE_LOCAL_CLI === '1' && localOnly()) return 'claude-cli';
  return 'off';
}

/** Turns a wish into a tested game.js. Throws an Error with a player-readable message on failure. */
export async function grantWish(o: WishInput): Promise<WishResult> {
  const mode = genieMode();
  if (mode === 'off') throw new GenieError('The Genie is asleep: no model is configured on this server.');
  const deadline = AbortSignal.timeout(WISH_TIMEOUT_MS);
  const signal = o.signal ? AbortSignal.any([o.signal, deadline]) : deadline;
  const input = { ...o, signal };
  try {
    return mode === 'api'
      ? await runApiWish(input, { client: new Anthropic(), test: testGame })
      : await runCliWish(input, { test: testGame });
  } catch (err) {
    if (o.signal?.aborted) throw new GenieError('The wish was cancelled.');
    if (deadline.aborted) throw new GenieError('The Genie took too long. Please try again.');
    throw friendly(err);
  }
}

/** Keeps internal details (paths, request ids, account messages) out of what players see. */
function friendly(err: unknown): Error {
  if (err instanceof GenieError) return err;
  console.error('genie:', err);
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new GenieError('The Genie cannot sign in to its model. Tell the person running this server.');
  }
  if (err instanceof Anthropic.RateLimitError) return new GenieError('The Genie is very busy. Try again in a minute.');
  if (err instanceof Anthropic.APIError) return new GenieError('The Genie could not reach its model. Please try again.');
  return new GenieError('Something went wrong while granting the wish. Please try again.');
}
