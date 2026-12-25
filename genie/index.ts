import Anthropic from '@anthropic-ai/sdk';
import { runApiWish, DEFAULT_MODEL } from './api.ts';
import { askCli, FAST_MODEL, runCliWish, SMALL_MODEL } from './cli.ts';
import { cacheKey, recall, remember } from './cache.ts';
import { compute, modelClient } from './compute.ts';
import { openRouterKey } from './openrouter.ts';
import { onOwnPlan } from './subscription.ts';
import { estimate } from './budget.ts';
import { gameSource } from './code.ts';
import { createCandidateQualityGate, gameplayStatus, autonomousQAStatus } from './candidate-quality.ts';
import { describeVisualReview } from './visual-review.ts';
import { describeRenderers } from './renderer-check.ts';
import { describeCost } from './scene-cost.ts';
import { describePlaythrough } from './visual-playtest.ts';
import { describeGameplay } from './gameplay-playtest.ts';
import { describeAutonomousQA } from './autonomous-qa.ts';
import { FALLBACK_MODEL, isDown } from './cost.ts';
import { learn, library } from './library.ts';
import { meter } from './metrics.ts';
import { planSteps } from './plan.ts';
import { noteInWish } from './prompt.ts';
import { professionalContext } from './professional-skills.ts';
import {techniquePrompt} from './technique-library.ts';
import { planWish } from './route.ts';
import { RESTING } from '../server/tester-words.ts';
import { testerThere, waits } from './remote.ts';
import type { Classify, Plan } from './route.ts';
import { writeTweaks } from '../engine/tweaks.js';
import { testDuo } from './duo.ts';
import { testGame } from './test-game.ts';
import { preflightSource } from './preflight.ts';
import { advisoryRequest, cleanAdvisory, configuredAdvisors, selectStudioTeam, specialistLabel, studioTeamGuidance, STUDIO_STAGE_TIMEOUT_MS, STUDIO_REVIEW_TIMEOUT_MS, STUDIO_REVIEW_TOKENS, MAX_STUDIO_REVIEWS } from './studio-team.ts';
import { researchOnly, researchQuery, searchWeb } from './web-research.ts';
import { BudgetError, GenieError, refusal } from './types.ts';
import type { Purse, Tester, WishInput, WishResult } from './types.ts';

export type { GenieEvent, WishInput, WishResult } from './types.ts';
export { testGame } from './test-game.ts';
export { drawPicture, makeEffect, photograph } from './make.ts';
export { condense, forge } from './forge.ts';

const WISH_TIMEOUT_MS = 20 * 60_000;
const DUO_NEEDS_MS = 3 * 60_000;
const REPAIR_NEEDS_MS = 5 * 60_000;
const REPAIR_TURNS = 6;
const TIME_UP = 'Time ran out, so this is the last version that worked. Wish again to continue.';
const HEADS_UP = ' Heads-up: with two players it showed an error, so test it with a friend before you publish.';
const NOT_STARTED = 'The test robot is resting, so I did not start your wish. No AI work was done and your game was not changed. Try again soon.';
const ROBOT_LEFT = 'The test robot went to rest, so this is the last version that worked. Wish again to continue.';
const isResting = (err: unknown) => err instanceof GenieError && err.message === RESTING;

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

/** `user`: who asks. The owner's own account is answered on their Claude plan, and never falls back to a paid key. */
export function genieMode(user?: string): 'api' | 'claude-cli' | 'subscription' | 'off' {
  const env = process.env;
  if (onOwnPlan(user)) return 'subscription';
  if (openRouterKey()) return 'api';
  // chosen by name, so a mistake in its settings never falls back to somebody's key or account
  if (env.GENIE_X402) return compute() ? 'api' : 'off';
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE) return 'api';
  // A reserved personal subscription can never become the general fallback,
  // even if its operator has explicitly enabled a local CLI.
  if (!env.GENIE_SUBSCRIPTION_USER?.trim() && env.GENIE_LOCAL_CLI === '1' && localOnly()) return 'claude-cli';
  return 'off';
}

/** Turns a wish into a tested game.js. Throws an Error with a player-readable message on failure. */
export async function grantWish(o: WishInput, deps: {
  test?: Tester; client?: Pick<Anthropic, 'messages'>; duo?: typeof testDuo; searchFetch?: typeof fetch;
  /** Stands in for the look for the computer that tests games. */
  there?: typeof testerThere;
  /** Stands in for the time limit: its signal, and the milliseconds left. */
  deadline?: { signal: AbortSignal; left(): number };
} = {}): Promise<WishResult> {
  const mode = genieMode(o.owner), own = mode === 'subscription';
  if (mode === 'off') throw new GenieError('The Genie is asleep: no model is configured on this server.');
  if (own) o = { ...o, purse: undefined };
  const limit = o.studioStage ? STUDIO_STAGE_TIMEOUT_MS : WISH_TIMEOUT_MS;
  const endsAt = Date.now() + limit;
  const deadline = deps.deadline?.signal ?? AbortSignal.timeout(limit);
  const left = deps.deadline?.left ?? (() => endsAt - Date.now());
  const signal = o.signal ? AbortSignal.any([o.signal, deadline]) : deadline;
  const run = meter(o.purse, undefined, own); // defer Chrome launch until a candidate passes source preflight
  const tester = deps.test ?? testGame;
  // a stand-in tester means no browser here, so two players are only tried when a stand-in for that is given too
  const duo = deps.duo ?? (deps.test ? undefined : testDuo);
  const there = deps.there ?? (deps.test ? undefined : testerThere);
  let ok = false;
  let kept: string | null = null; // the assembled version to hand over if time runs out
  try {
    signal.throwIfAborted();
    o.onEvent({ type: 'status', text: own ? 'Preparing the update on your own Claude plan…' : 'Preparing the update…' });
    const originalWish = o.researchWish ?? o.wish;
    const query = researchQuery(originalWish);
    let webResearch;
    if (query !== null) {
      o.onEvent({ type: 'status', text: 'Searching public web sources…' });
      webResearch = await searchWeb(query, signal, deps.searchFetch);
      o.onEvent({ type: 'status', text: `Web research found ${webResearch.sources.length} source excerpts on ${webResearch.retrievedAt.slice(0,10)} (Brave Search). Excerpts are not independently verified.` });
      for (const [i, source] of webResearch.sources.entries()) {
        o.onEvent({ type: 'say', text: `${i + 1}. ${source.title} — ${source.url}\n${source.snippet}`.slice(0, 1800) });
      }
      if (researchOnly(originalWish)) {
        run.m.route = 'research';
        o.onEvent({ type: 'route', route: 'research' });
        ok = true;
        return { code: o.code, summary: `Found ${webResearch.sources.length} public search excerpts. No game changes were requested. To apply the findings, repeat the search and put a game-building instruction on the next line.`, researchOnly: true };
      }
      o.onEvent({ type: 'status', text: 'Building with these references…' });
    }
    const addons = o.owner && !webResearch ? await library(o.owner) : [];
    signal.throwIfAborted();
    const team = selectStudioTeam(o);
    const { full: premium, visual, gameplay: requiredGameplay } = team.verification;
    // Work that cannot be tested is thrown away, so look for the tester before anything is paid for.
    if (there && !(await there(0, signal))) {
      o.onEvent({ type: 'status', text: 'Waiting for the test robot...' });
      if (!(await there(waits.wish, signal))) {
        // Only a settings change needs neither a test nor a model.
        const { code, assemble } = gameSource(o.code);
        const noModel = async (): Promise<never> => { throw new GenieError(RESTING); };
        const plan = requiredGameplay || o.studioStage ? null : await planWish(o.wish, code, noModel, signal, addons)
          .catch((err) => { if (isResting(err)) return null; throw err; });
        signal.throwIfAborted();
        if (plan?.route !== 'instant') throw new GenieError(NOT_STARTED);
        run.m.route = 'instant';
        o.onEvent({ type: 'route', route: 'instant' });
        ok = true;
        return { code: assemble(writeTweaks(code, plan.tweaks)), summary: plan.summary!, tweaks: plan.tweaks };
      }
    }
    signal.throwIfAborted();
    // errors come from one particular run, so wishes about them are never reused
    const key = webResearch || o.wish.includes('<error_output>') ? null : await run.time('context', () => cacheKey(o, addons));
    const known = key && await recall(key, o.gameId);
    let candidateDiagnostics = '';
    const quality = createCandidateQualityGate(o.code);
    if(visual)quality.requireVisualReview();
    if(premium)quality.requireVerticalSlice();
    if(requiredGameplay)quality.requireContract();
    const preflight=(candidate:string)=>{
      const errors=[...new Set([...preflightSource(candidate,true),...quality.sourceDiagnostics(candidate)])].slice(0,12);
      if(!errors.length)return null;
      o.onEvent({type:'status',text:'Static preflight found source issues before browser validation.'});
      return {ok:false as const,errors};
    };
    // Cached and reusable code still has to work with the current runtime and assets.
    // Run the same local gameplay gate; it never calls or charges a model.
    async function verifyReuse(candidate: string) {
      o.onEvent({ type: 'status', text: 'Checking the reusable game code before applying...' });
      signal.throwIfAborted();
      const checked = quality.check(candidate, preflight(candidate)??await run.time('test', () => tester(candidate, { signal, quick: false, gameplay: true, autonomousQA:true, visual })));
      signal.throwIfAborted();
      o.onEvent({ type: 'test', ok: checked.ok, errors: checked.errors });
      if (checked.autonomousQA) o.onEvent({type:'status',text:autonomousQAStatus(checked.autonomousQA)});
      if (checked.gameplay) o.onEvent({ type: 'status', text: gameplayStatus(checked.gameplay) });
      if (!checked.ok) {
        candidateDiagnostics = ['A reusable candidate failed testing; work from the original game instead.', ...checked.errors, describeGameplay(checked.gameplay), describeAutonomousQA(checked.autonomousQA), describeVisualReview(checked.visual), describeRenderers(checked.renderers), describeCost(checked.cost), describePlaythrough(checked.playthrough)].filter(Boolean).join('\n').slice(0, 4000);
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
    const input = { ...o, code, layoutDescription, signal, candidateDiagnostics, webResearch, requiredPremium: premium };
    const client = mode === 'api' ? deps.client ?? modelClient(run) : null;
    const router = SMALL_MODEL();
    // Rule matches and saved add-ons are free. Only a real classification needs a reservation.
    const classify: Classify = (system, text, sig) => run.time('classify', async () => {
      o.onEvent({ type: 'route', route: 'classify', model: router });
      if (!client) return askCli(system, text, sig, { subscription: own, model: router, usage: (u) => run.use(u, router) });
      const m = await client.messages.create({ model: router, max_tokens: 300, system, messages: [{ role: 'user', content: text }] }, { signal: sig });
      run.use({ input: m.usage.input_tokens, output: m.usage.output_tokens, cacheRead: m.usage.cache_read_input_tokens ?? 0 }, router);
      return m.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    }, estimate(router, Buffer.byteLength(system) + Buffer.byteLength(text), 300));
    // Explicit game builds and approved roadmap stages require candidate evidence, not
    // a classifier-selected cosmetic hot tweak or unverified saved add-on. Ordinary wishes retain free rules.
    let plan: Plan = (webResearch||requiredGameplay||o.studioStage) ? { route: 'deep' } : await planWish(o.wish, code, classify, signal, addons);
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
    input.studioGuidance=studioTeamGuidance(team);
    if(o.studioStage)o.onEvent({type:'status',text:`Roadmap stage ${o.studioStage.index+1} / ${o.studioStage.total}: up to 10 minutes, measured validation required.`});
    if (plan.steps) o.onEvent({ type: 'say', text: `My plan: ${plan.steps.join(' → ')}` });
    const craft = await professionalContext(o.wish);
    o.onEvent({ type: 'status', text: craft.included.length ? `Applying professional playbooks: ${craft.included.map(s=>s.title).join('; ')}` : 'Applying professional game design and quality guidance…' });
    const references=techniquePrompt(o.wish);
    if(references.titles.length)o.onEvent({type:'status',text:'Consulting local engineering references: '+references.titles.join('; ')+' (adaptation and testing still required).'});
    // A single source writer, with local specialist guidance by default. Model
    // advisory reviews are explicit opt-in, sequential (meter reservations are
    // not concurrency-safe), read-only, capped and budgeted with the builder.
    o.onEvent({type:'status',text:team.specialists.length?'One builder with local specialist guidance: '+team.specialists.map(specialistLabel).join(', ')+'.':'One builder selected for this change.'});
    if(configuredAdvisors()&&client&&team.specialists.length){
      const model=SMALL_MODEL();
      for(const role of team.specialists.slice(0,MAX_STUDIO_REVIEWS)){
        signal.throwIfAborted();
        const {system,input:reviewInput}=advisoryRequest(role,{...o,code});
        const noteSignal=AbortSignal.any([signal,AbortSignal.timeout(STUDIO_REVIEW_TIMEOUT_MS)]);
        const started=performance.now();
        try{
          const text=await run.time('model',async()=>{
            const m=await client.messages.create({model,max_tokens:STUDIO_REVIEW_TOKENS,system,messages:[{role:'user',content:reviewInput}]},{signal:noteSignal});
            run.use({input:m.usage.input_tokens+(m.usage.cache_creation_input_tokens??0),output:m.usage.output_tokens,cacheRead:m.usage.cache_read_input_tokens??0},model);
            return m.content.map(b=>b.type==='text'?b.text:'').join('');
          },estimate(model,Buffer.byteLength(system)+Buffer.byteLength(reviewInput),STUDIO_REVIEW_TOKENS));
          signal.throwIfAborted();
          const advice=cleanAdvisory(text);
          if(advice){
            input.studioGuidance=(input.studioGuidance+'\nModel advisory observation ('+specialistLabel(role)+', not a verified test): '+advice).slice(0,6000);
            o.onEvent({type:'status',text:`${specialistLabel(role)} model advisory completed in ${Math.round(performance.now()-started)} ms; builder reviewing.`});
          }else o.onEvent({type:'status',text:specialistLabel(role)+' model advisory returned no usable text; local guidance retained.'});
        }catch(error){
          signal.throwIfAborted();
          o.onEvent({type:'status',text:specialistLabel(role)+' model advisory unavailable; retaining local guidance.'});
          if(error instanceof BudgetError||o.purse?.empty())break;
        }
      }
    }
    const model = plan.route === 'fast' ? FAST_MODEL() : undefined;
    // Test and apply the same fully assembled source, including editor layout and settings.
    const testedSources = new Set<string>();
    const test: Tester = async (candidate, opts) => {
      let assembled: string;
      try { assembled = assemble(candidate); }
      catch (error) { return { ok: false, errors: [`Unable to preserve editor layout/settings: ${(error as Error).message}`] }; }
      const checked = preflight(assembled) ?? await tester(assembled, { ...opts, quick: false, gameplay: true, autonomousQA: opts?.autonomousQA??!opts?.viewport, visual });
      if (checked.ok) testedSources.add(assembled);
      return checked;
    };
    const bought = () => ({ meter: run, ...(!deps.client && { replyTokens: openRouterKey() ? undefined : compute()?.replyTokens }) });
    let builtWith: string | undefined;
    function onPassing(candidate: string | null) {
      const full = candidate === null ? null : assemble(candidate);
      kept = full !== null && testedSources.has(full) ? full : null;
    }
    function build(m?: string) {
      o.onEvent({ type: 'route', route: run.m.route, model: m ?? (process.env.GENIE_MODEL || DEFAULT_MODEL) });
      builtWith = m;
      kept = null; // a new attempt: what an abandoned one passed is not handed over
      if (client) return runApiWish(input, { ...bought(), client, test, model: m, quality, onPassing });
      return runCliWish(input, {
        test, meter: run, model: m, quality, subscription: own,
        // Complete-game builds get one bounded visual review; other wishes require opt-in.
        review: visual || (!m && process.env.GENIE_REVIEW === '1'),
      });
    }
    let result: WishResult;
    try {
      result = await build(model);
    } catch (err) {
      // with no tester, another model could only write code that nothing can check
      if (signal.aborted || err instanceof BudgetError || o.purse?.empty() || isResting(err) || quality.qaRepairBudgetExhausted()) throw err;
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
    const written = result.code; // as the model wrote it, which is what a repair works on
    result.code = assemble(result.code);
    if (!testedSources.has(result.code)) {
      const checked = quality.check(result.code, preflight(result.code)??await run.time('test', () => tester(result.code, { signal, quick: false, gameplay: true, autonomousQA:true, visual })));
      signal.throwIfAborted();
      o.onEvent({ type: 'test', ok: checked.ok, errors: checked.errors });
      if (checked.autonomousQA) o.onEvent({type:'status',text:autonomousQAStatus(checked.autonomousQA)});
      if (checked.gameplay) o.onEvent({ type: 'status', text: gameplayStatus(checked.gameplay) });
      if (!checked.ok) throw new GenieError('The final assembled game did not pass verification. Your game was not changed.');
    }
    // Every game is multiplayer, so new code is tried with company too. Nothing found here loses what passed alone.
    let faulty = false;
    if(duo&&!result.partial&&left()<DUO_NEEDS_MS){
      if(requiredGameplay)faulty=true;
      o.onEvent({type:'status',text:'Not enough time remains for the two-player check; multiplayer evidence is unverified.'});
    }
    if (duo && !result.partial && left() >= DUO_NEEDS_MS) {
      o.onEvent({ type: 'status', text: 'Trying it with two players...' });
      // The game's own faults, none, or null when the check could not be made.
      const company = async (candidate: string): Promise<string[] | null> => {
        try {
          // its own limit, so a tester that never answers does not hold a finished game until time runs out
          const limit = AbortSignal.any([signal, AbortSignal.timeout(DUO_NEEDS_MS)]);
          const seen = await run.time('test', () => duo(candidate, 8, limit));
          o.signal?.throwIfAborted();
          const faults = seen.errors.filter((e) => /^Player [12]:/.test(e));
          if(seen.sync?.status==='failed')faults.push('Two-player synchronization: '+seen.sync.detail.slice(0,400));
          if(seen.sync)o.onEvent({type:'status',text:'Two-player synchronization: '+(seen.sync.status==='passed'?'observed':seen.sync.status==='failed'?'failed':'unverified')+'.'});
          return faults.length ? faults : seen.ok&&seen.sync?.status!=='unverified' ? [] : null;
        } catch {
          o.signal?.throwIfAborted();
          return null;
        }
      };
      const repair = async (faults: string[]): Promise<string | null> => {
        const report = faults.join('\n').slice(0, 600).replaceAll('<', ' ');
        const block = `\n\nWith two players in the game it showed these errors. Fix them and keep everything else.\n<error_output>\n${report}\n</error_output>`;
        try {
          const retry = { ...input, code: written, wish: noteInWish(o.wish, block), candidateDiagnostics: '' };
          const fixed = client
            ? await runApiWish(retry, { ...bought(), client, test, model: builtWith, quality, maxTurns: REPAIR_TURNS })
            : await runCliWish(retry, { test, meter: run, model: builtWith, quality, subscription: own });
          o.signal?.throwIfAborted();
          const full = assemble(fixed.code);
          if (fixed.partial || !testedSources.has(full)) return null;
          const again = await company(full);
          return again && !again.length ? full : null;
        } catch (err) {
          o.signal?.throwIfAborted();
          console.error('genie two-player repair: request failed');
          return null; // the version that passed alone stands
        }
      };
      const faults = await company(result.code);
      if (!faults) {
        if(requiredGameplay)faulty=true; // don't cache a full build with unobserved multiplayer evidence
        o.onEvent({ type: 'status', text: 'The two-player check could not finish, so please try it with a friend.' });
      }
      else if (faults.length) {
        const mandatoryRepair=requiredGameplay||faults.some(f=>f.startsWith('Two-player synchronization:'));
        if(mandatoryRepair)kept=null; // no deadline fallback to the version just proven broken in company
        // the page reads a failed test as "trying again", so it is only said when that is true
        let fixed: string | null = null;
        if ((client || own) && !o.purse?.empty() && left() >= REPAIR_NEEDS_MS) {
          o.onEvent({ type: 'test', ok: false, errors: faults });
          fixed = await repair(faults);
        } else o.onEvent({ type: 'status', text: 'With two players it showed an error.' });
        faulty = !fixed;
        // A known synchronization failure or a required full/gameplay build
        // cannot be accepted as ready when bounded repair fails. Older minor
        // wishes retain the existing solo-working result with a heads-up.
        if(!fixed&&mandatoryRepair) {
          kept=null;
          throw new GenieError('The multiplayer checks could not pass after the available repair attempts. Your previous game was not changed.');
        }
        if (fixed) o.onEvent({ type: 'test', ok: true, errors: [] });
        result = fixed ? { ...result, code: fixed } : { ...result, summary: result.summary + HEADS_UP };
      }
    }
    ok = true;
    // kept for next time, after the player already has their game; never a version with a known fault
    if (o.owner && !result.partial && !faulty && !webResearch) learn(o.owner, result.code, o.code, testGame).catch((e) => console.error('genie add-ons:', e));
    if (key && !result.partial && !faulty) await remember(key, o.gameId, result).catch(() => {});
    return result;
  } catch (err) {
    if (o.signal?.aborted) throw new GenieError('The wish was cancelled.');
    if (deadline.aborted && kept !== null && !o.studioStage) {
      ok = true;
      return { code: kept, partial: true, summary: TIME_UP };
    }
    if (deadline.aborted) throw new GenieError(o.studioStage?'The roadmap stage reached its 10-minute time limit. No unverified candidate was applied. Try a smaller stage.':'The Genie took too long. Please try again.');
    if (isResting(err) && kept !== null && !o.studioStage) {
      ok = true;
      return { code: kept, partial: true, summary: ROBOT_LEFT };
    }
    throw friendly(err);
  } finally {
    await run.save(ok).catch(() => {});
  }
}

/** Steps for a big goal. Writes no code. */
export async function plan(goal: string, signal?: AbortSignal, purse?: Purse, user?: string): Promise<string[]> {
  const mode = genieMode(user);
  if (mode === 'off') throw new GenieError('The Genie is asleep: no model is configured on this server.');
  const run = meter(purse, undefined, mode === 'subscription');
  run.m.route = 'plan';
  let ok = false;
  try {
    const model = SMALL_MODEL();
    const steps = await planSteps(goal, (system, text) => run.time('model', async () => {
      if (mode !== 'api') return askCli(system, text, signal, { subscription: mode === 'subscription', model, usage: (u) => run.use(u, model) });
      const m = await modelClient(run).messages.create({ model, max_tokens: 1500, system, messages: [{ role: 'user', content: text }] }, { signal });
      run.use({ input: m.usage.input_tokens, output: m.usage.output_tokens, cacheRead: m.usage.cache_read_input_tokens ?? 0 }, model);
      if (m.stop_reason === 'refusal') throw refusal(m.stop_details);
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
  const observed = await testGame(code, { gameplay: true, autonomousQA:spec?.mode!=='mobile', bot: 20, seed: spec?.seed ?? Date.now() % 100000 + 1, signal, ...(spec?.mode === 'mobile' ? { viewport: { width: 390, height: 844 } } : {}) });
  const solo = createCandidateQualityGate(code).check(code,observed,spec?.mode!=='mobile');
  // The visual tour is advisory, and does not alter the contract verdict.
  if (solo.gameplay && solo.playthrough) solo.gameplay = { ...solo.gameplay, checks: [...solo.playthrough.findings, ...solo.gameplay.checks] };
  if (spec) return solo;
  if (!solo.ok) return solo;
  // only a game that works alone is worth trying with company
  const duo = await testDuo(code, 8, signal);
  return { ...solo, ok: duo.ok, sync: duo.sync, errors: duo.errors.map((e) => `With two players: ${e}`) };
}

/** Keeps internal details (paths, request ids, account messages) out of what players see. */
function friendly(err: unknown): Error {
  if (err instanceof GenieError) return err;
  console.error('genie:', err instanceof Anthropic.APIError ? `provider status ${err.status ?? 'unknown'}` : 'request failed');
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new GenieError('The Genie cannot sign in to its model. Tell the person running this server.');
  }
  if (err instanceof Anthropic.RateLimitError) return new GenieError('The Genie is very busy. Try again in a minute.');
  if (err instanceof Anthropic.APIError) return new GenieError('The Genie could not reach its model. Please try again.');
  return new GenieError('Something went wrong while granting the wish. Please try again.');
}
