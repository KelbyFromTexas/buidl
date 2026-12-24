import Anthropic from '@anthropic-ai/sdk';
import { runApiWish, DEFAULT_MODEL } from './api.ts';
import { askCli, FAST_MODEL, runCliWish, SMALL_MODEL } from './cli.ts';
import { cacheKey, recall, remember } from './cache.ts';
import { estimate } from './budget.ts';
import { gameSource } from './code.ts';
import { createCandidateQualityGate, gameplayStatus, requiresVisualReview, requiresGameplayContract } from './candidate-quality.ts';
import { describeVisualReview } from './visual-review.ts';
import { describeGameplay } from './gameplay-playtest.ts';
import { FALLBACK_MODEL, isDown } from './cost.ts';
import { learn, library } from './library.ts';
import { meter } from './metrics.ts';
import { planSteps } from './plan.ts';
import { professionalContext } from './professional-skills.ts';
import { planWish } from './route.ts';
import type { Classify, Plan } from './route.ts';
import { writeTweaks } from '../engine/tweaks.js';
import { testDuo } from './duo.ts';
import { testGame, warmBrowser } from './test-game.ts';
import { BudgetError, GenieError } from './types.ts';
import type { Purse, Tester, WishInput, WishResult } from './types.ts';

export type { GenieEvent, WishInput, WishResult } from './types.ts';
export { testGame } from './test-game.ts';
export { drawPicture, makeEffect, photograph } from './make.ts';

const WISH_TIMEOUT_MS = 20 * 60_000;

function isLoopback(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127(\.\d{1,3}){3}$/.test(h);
}

/** The local CLI spends the developer's own account on their own machine: never on a server others can reach, unless
 *  that one person is the only one who may wish there (GENIE_WISHERS, which server/api.ts enforces). */
function localOnly(): boolean {
  const { HOST, APP_ORIGIN } = process.env;
  if (HOST && !isLoopback(HOST)) return false;
  if (!APP_ORIGIN) return true;
  if ((process.env.GENIE_WISHERS ?? '').split(',').filter((s) => s.trim()).length === 1) return true;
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
export async function grantWish(o: WishInput, deps: { test?: Tester; client?: Pick<Anthropic, 'messages'> } = {}): Promise<WishResult> {
  const mode = genieMode();
  if (mode === 'off') throw new GenieError('The Genie is asleep: no model is configured on this server.');
  const deadline = AbortSignal.timeout(WISH_TIMEOUT_MS);
  const signal = o.signal ? AbortSignal.any([o.signal, deadline]) : deadline;
  const run = meter(o.purse, deps.test ? undefined : warmBrowser);
  const tester = deps.test ?? testGame;
  let ok = false;
  try {
    signal.throwIfAborted();
    o.onEvent({ type: 'status', text: 'Preparing the update…' });
    const addons = o.owner ? await library(o.owner) : [];
    signal.throwIfAborted();
    // errors come from one particular run, so wishes about them are never reused
    const key = o.wish.includes('<error_output>') ? null : await run.time('context', () => cacheKey(o, addons));
    const known = key && await recall(key, o.gameId);
    let candidateDiagnostics = '';
    const quality = createCandidateQualityGate(o.code);
    // The incoming flag is set by Studio's tracked new-game creation flow.
    // The derived gameplay flag below also covers objective-only edits, which must not get the full-game gate.
    const premium = o.requiredPremium === true || o.requiredGameplay === true || requiresVisualReview(o.wish);
    if (premium) { quality.requireVisualReview(); quality.requireVerticalSlice(); }
    const requiredGameplay = premium || requiresGameplayContract(o.wish);
    if (requiredGameplay) quality.requireContract();
    // Cached and reusable code still has to work with the current runtime and assets.
    // Run the same local gameplay gate; it never calls or charges a model.
    async function verifyReuse(candidate: string) {
      o.onEvent({ type: 'status', text: 'Checking the reusable game code before applying...' });
      signal.throwIfAborted();
      const checked = quality.check(candidate, await run.time('test', () => tester(candidate, { signal, quick: false, gameplay: true, visual: premium })));
      signal.throwIfAborted();
      o.onEvent({ type: 'test', ok: checked.ok, errors: checked.errors });
      if (checked.gameplay) o.onEvent({ type: 'status', text: gameplayStatus(checked.gameplay) });
      if (!checked.ok) {
        candidateDiagnostics = ['A reusable candidate failed testing; work from the original game instead.', ...checked.errors, describeGameplay(checked.gameplay), describeVisualReview(checked.visual)].join('\n').slice(0, 4000);
        o.onEvent({ type: 'status', text: 'Reusable candidate did not pass validation. Building from the previous version.' });
      }
      return checked.ok;
    }
    signal.throwIfAborted();
    if (known && await verifyReuse(known.code)) {
      run.m.route = 'cached';
      o.onEvent({ type: 'route', route: 'cached' });
      ok = true;
      return known;
    }
    const { code, layoutDescription, assemble } = gameSource(o.code);
    const input = { ...o, code, layoutDescription, signal, candidateDiagnostics, requiredPremium: premium };
    const client = mode === 'api' ? deps.client ?? new Anthropic({ maxRetries: 0 }) : null;
    const router = SMALL_MODEL();
    // Rule matches and saved add-ons are free. Only a real classification needs a reservation.
    const classify: Classify = (system, text, sig) => run.time('classify', async () => {
      o.onEvent({ type: 'route', route: 'classify', model: router });
      if (!client) return askCli(system, text, sig, { model: router, usage: (u) => run.use(u, router) });
      const m = await client.messages.create({ model: router, max_tokens: 300, system, messages: [{ role: 'user', content: text }] }, { signal: sig });
      run.use({ input: m.usage.input_tokens, output: m.usage.output_tokens, cacheRead: m.usage.cache_read_input_tokens ?? 0 }, router);
      return m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    }, estimate(router, Buffer.byteLength(system) + Buffer.byteLength(text), 300));
    // An explicit game build may not be reduced to a cosmetic hot tweak or a saved add-on
    // by the cheap classifier. Go directly to the bounded builder in this case.
    let plan: Plan = requiredGameplay ? { route: 'deep' } : await planWish(o.wish, code, classify, signal, addons);
    signal.throwIfAborted();
    run.m.route = plan.route;
    o.onEvent({ type: 'route', route: plan.route });
    if (plan.route === 'instant') {
      ok = true;
      return { code: assemble(writeTweaks(code, plan.tweaks)), summary: plan.summary!, tweaks: plan.tweaks };
    }
    if (plan.route === 'addon') {
      const candidate = assemble(plan.code!);
      if (await verifyReuse(candidate)) {
        ok = true;
        return { code: candidate, summary: plan.summary! };
      }
      // Only the original source reaches the model. A bad cached/add-on attempt never replaces it.
      plan = { route: 'deep' };
      run.m.route = 'addon>deep';
      input.candidateDiagnostics = candidateDiagnostics;
      o.onEvent({ type: 'route', route: run.m.route });
    }
    input.requiredGameplay = requiredGameplay;
    input.requiredPremium = premium;
    if (plan.steps) o.onEvent({ type: 'say', text: `My plan: ${plan.steps.join(' → ')}` });
    const craft = await professionalContext(o.wish);
    o.onEvent({ type: 'status', text: craft.included.length ? `Applying professional playbooks: ${craft.included.map(s=>s.title).join('; ')}` : 'Applying professional game design and quality guidance…' });
    const model = plan.route === 'fast' ? FAST_MODEL() : undefined;
    // Test and apply the same fully assembled source, including editor layout and settings.
    const testedSources = new Set<string>();
    function build(m?: string) {
      o.onEvent({ type: 'route', route: run.m.route, model: m ?? (process.env.GENIE_MODEL || DEFAULT_MODEL) });
      const test: Tester = async (candidate, opts) => {
        let assembled: string;
        try { assembled = assemble(candidate); }
        catch (error) { return { ok: false, errors: [`Unable to preserve editor layout/settings: ${(error as Error).message}`] }; }
        const checked = await tester(assembled, { ...opts, quick: false, gameplay: true, visual: premium });
        if (checked.ok) testedSources.add(assembled);
        return checked;
      };
      if (client) return runApiWish(input, { client, test, model: m, meter: run, quality });
      return runCliWish(input, {
        test, meter: run, model: m, quality,
        // Complete-game builds get one bounded visual review; other wishes require opt-in.
        review: premium || (!m && process.env.GENIE_REVIEW === '1'),
      });
    }
    let result;
    try {
      result = await build(model);
    } catch (err) {
      if (signal.aborted || err instanceof BudgetError || o.purse?.empty()) throw err;
      if (model && (err instanceof GenieError || isDown(err))) {
        run.m.route = 'fast>deep'; // the small model could not: hand it to the large one
        o.onEvent({ type: 'status', text: 'Escalating to a more capable builder…' });
        result = await build(undefined);
      } else if (!model && isDown(err)) {
        run.m.route = 'deep>fallback';
        o.onEvent({ type: 'status', text: 'Primary model unavailable; switching to the configured backup model…' });
        result = await build(FALLBACK_MODEL());
      } else throw err;
    }
    signal.throwIfAborted();
    result.code = assemble(result.code);
    if (!testedSources.has(result.code)) {
      const checked = quality.check(result.code, await run.time('test', () => tester(result.code, { signal, quick: false, gameplay: true, visual: premium })));
      signal.throwIfAborted();
      o.onEvent({ type: 'test', ok: checked.ok, errors: checked.errors });
      if (checked.gameplay) o.onEvent({ type: 'status', text: gameplayStatus(checked.gameplay) });
      if (!checked.ok) throw new GenieError('The final assembled game did not pass verification. Your game was not changed.');
    }
    ok = true;
    // kept for next time, after the player already has their game
    if (o.owner && !result.partial) learn(o.owner, result.code, o.code, testGame).catch((e) => console.error('genie add-ons:', e));
    if (key && !result.partial) await remember(key, o.gameId, result).catch(() => {});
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
    const model = SMALL_MODEL();
    const steps = await planSteps(goal, (system, text) => run.time('model', async () => {
      if (mode !== 'api') return askCli(system, text, signal, { model, usage: (u) => run.use(u, model) });
      const m = await new Anthropic({ maxRetries: 0 }).messages.create({ model, max_tokens: 1500, system, messages: [{ role: 'user', content: text }] }, { signal });
      run.use({ input: m.usage.input_tokens, output: m.usage.output_tokens, cacheRead: m.usage.cache_read_input_tokens ?? 0 }, model);
      return m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    }, estimate(model, Buffer.byteLength(system) + Buffer.byteLength(text), 1500)));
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
export async function playtest(code: string, signal?: AbortSignal, spec?: { mode: 'solo' | 'duo' | 'mobile'; seed: number }) {
  if (spec?.mode === 'duo') return { ...(await testDuo(code, 8, signal)), screenshot: undefined, stats: undefined };
  const solo = await testGame(code, { gameplay: true, bot: 20, seed: spec?.seed ?? Date.now() % 100000 + 1, signal, ...(spec?.mode === 'mobile' ? { viewport: { width: 390, height: 844 } } : {}) });
  if (spec) return solo;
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
