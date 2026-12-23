import Anthropic from '@anthropic-ai/sdk';
import { runApiWish } from './api.ts';
import { askCli, FAST_MODEL, runCliWish, SMALL_MODEL } from './cli.ts';
import { cacheKey, recall, remember } from './cache.ts';
import { dailyBudget, FALLBACK_MODEL, isDown } from './cost.ts';
import { learn, library } from './library.ts';
import { meter, spentToday } from './metrics.ts';
import { planSteps } from './plan.ts';
import { planWish } from './route.ts';
import type { Classify } from './route.ts';
import { describeLayout, readLayout, writeLayout } from '../engine/layout.js';
import { readTweaks, writeTweaks } from '../engine/tweaks.js';
import { testDuo } from './duo.ts';
import { testGame, warmBrowser } from './test-game.ts';
import { GenieError } from './types.ts';
import type { Purse, WishInput, WishResult } from './types.ts';

export type { GenieEvent, WishInput, WishResult } from './types.ts';
export { testGame } from './test-game.ts';
export { drawPicture, makeEffect, photograph } from './make.ts';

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
  // What was arranged by hand is not the genie's to rewrite, and can be long: it reads a summary, and the line is put back.
  const layout = readLayout(o.code);
  if (!Object.keys(layout).length) return grant(o);
  const result = await grant({ ...o, code: writeLayout(o.code, {}), memory: [...(o.memory ?? []), describeLayout(layout)] });
  return { ...result, code: writeLayout(result.code, layout) };
}

async function grant(o: WishInput): Promise<WishResult> {
  const mode = genieMode();
  if (mode === 'off') throw new GenieError('The Genie is asleep: no model is configured on this server.');
  const deadline = AbortSignal.timeout(WISH_TIMEOUT_MS);
  const signal = o.signal ? AbortSignal.any([o.signal, deadline]) : deadline;
  const input = { ...o, signal };
  const run = meter(o.purse);
  let ok = false;
  try {
    o.onEvent({ type: 'status', text: 'The Genie is listening...' });
    // errors come from one particular run, so wishes about them are never reused
    const key = o.wish.includes('<error_output>') ? null : await run.time('context', () => cacheKey(o));
    const known = key && await recall(key, o.gameId);
    if (known) {
      run.m.route = 'cached';
      ok = true;
      return known;
    }
    const client = mode === 'api' ? new Anthropic() : null;
    const classify: Classify = client
      ? async (system, text, sig) => {
        const m = await client.messages.create({ model: SMALL_MODEL(), max_tokens: 300, system, messages: [{ role: 'user', content: text }] }, { signal: sig });
        run.use({ input: m.usage.input_tokens, output: m.usage.output_tokens, cacheRead: m.usage.cache_read_input_tokens ?? 0 }, SMALL_MODEL());
        return m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      }
      : (system, text, sig) => askCli(system, text, sig, { model: SMALL_MODEL(), usage: (u) => run.use(u, SMALL_MODEL()) });
    const plan = await run.time('classify', async () => planWish(o.wish, o.code, classify, signal, o.owner ? await library(o.owner) : []));
    run.m.route = plan.route;
    if (plan.route === 'instant') {
      ok = true;
      return { code: writeTweaks(o.code, plan.tweaks), summary: plan.summary!, tweaks: plan.tweaks };
    }
    if (plan.route === 'addon') {
      ok = true;
      return { code: plan.code!, summary: plan.summary! };
    }
    if (await spentToday() >= dailyBudget()) throw new GenieError('The Genie has spent today\'s budget. Settings still work; new building opens again tomorrow.');
    if (plan.steps) o.onEvent({ type: 'say', text: `My plan: ${plan.steps.join(' → ')}` });
    warmBrowser(); // ready by the time the code is written
    const model = plan.route === 'fast' ? FAST_MODEL() : undefined;
    const test: typeof testGame = model ? (code, opts) => testGame(code, { ...opts, quick: true }) : testGame;
    const build = (m?: string) => client
      ? run.time('model', () => runApiWish(input, { client, test, model: m, use: run.use }))
      : runCliWish(input, {
        test: m ? test : testGame, meter: run, model: m,
        // a second look costs time, so only for big builds, and only when asked for
        review: !m && process.env.GENIE_REVIEW === '1',
      });
    let result;
    try {
      result = await build(model);
    } catch (err) {
      if (signal.aborted || o.purse?.empty()) throw err;
      if (model && (err instanceof GenieError || isDown(err))) {
        run.m.route = 'fast>deep'; // the small model could not: hand it to the large one
        o.onEvent({ type: 'status', text: 'This needs stronger magic...' });
        result = await build(undefined);
      } else if (!model && isDown(err)) {
        run.m.route = 'deep>fallback';
        o.onEvent({ type: 'status', text: 'My first lamp is dark, trying another...' });
        result = await build(FALLBACK_MODEL());
      } else throw err;
    }
    // settings made earlier survive a rewrite that dropped their line
    const tweaks = readTweaks(o.code);
    if (Object.keys(tweaks).length && !Object.keys(readTweaks(result.code)).length) result.code = writeTweaks(result.code, tweaks);
    ok = true;
    // kept for next time, after the player already has their game
    if (o.owner) learn(o.owner, result.code, o.code, testGame).catch((e) => console.error('genie add-ons:', e));
    if (key) await remember(key, o.gameId, result).catch(() => {});
    return result;
  } catch (err) {
    if (o.signal?.aborted) throw new GenieError('The wish was cancelled.');
    if (deadline.aborted) throw new GenieError('The Genie took too long. Please try again.');
    throw friendly(err);
  } finally {
    await run.save(ok).catch(() => {});
  }
}

/** Steps for a big goal. Writes no code. */
export async function plan(goal: string, signal?: AbortSignal, purse?: Purse): Promise<string[]> {
  const mode = genieMode();
  if (mode === 'off') throw new GenieError('The Genie is asleep: no model is configured on this server.');
  const run = meter(purse);
  run.m.route = 'plan';
  let ok = false;
  try {
    if (await spentToday() >= dailyBudget()) throw new GenieError('The Genie has spent today\'s budget.');
    const model = SMALL_MODEL();
    const steps = await run.time('model', () => planSteps(goal, async (system, text) => {
      if (mode !== 'api') return askCli(system, text, signal, { model, usage: (u) => run.use(u, model) });
      const m = await new Anthropic().messages.create({ model, max_tokens: 1500, system, messages: [{ role: 'user', content: text }] }, { signal });
      run.use({ input: m.usage.input_tokens, output: m.usage.output_tokens, cacheRead: m.usage.cache_read_input_tokens ?? 0 }, model);
      return m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    }));
    if (!steps.length) throw new GenieError('The Genie could not plan that. Try saying it another way.');
    ok = true;
    return steps;
  } catch (err) {
    throw friendly(err);
  } finally {
    await run.save(ok).catch(() => {});
  }
}

/** A picture of the game being played, for its card. */
export const cover = async (code: string) => (await testGame(code, { quick: true })).screenshot;

/** A bot plays the game for a while. No model is used. */
export async function playtest(code: string, signal?: AbortSignal) {
  const solo = await testGame(code, { bot: 20, seed: Date.now() % 100000 + 1, signal });
  if (!solo.ok) return solo;
  // only a game that works alone is worth trying with company
  const duo = await testDuo(code, 8, signal);
  return { ...solo, ok: duo.ok, errors: duo.errors.map((e) => `With two players: ${e}`) };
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
