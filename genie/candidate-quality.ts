/** A wish cannot turn a failed objective check into an unverified smoke test by deleting it. */
import { readPlaytest } from './gameplay-playtest.ts';
import { readQA, type AutonomousQAReport } from './autonomous-qa.ts';
import type { GameplayReport, PlaytestStep } from './gameplay-playtest.ts';
import type { TestResult } from './test-game.ts';
import { withoutFrameRate } from './professional-skills.ts';

function read(code: string): { steps?: PlaytestStep[]; error?: string } {
  try { return { steps: readPlaytest(code) }; }
  catch (error) { return { error: (error as Error).message }; }
}

export const MAX_AUTONOMOUS_QA_FAILED_CANDIDATES = 3; // initial plus at most two failed revisions

function readProbes(code: string) {
  try { return { probes: readQA(code) }; }
  catch (error) { return { error: (error as Error).message }; }
}

/** Per wish, not per test/profile. Legacy games may still be observed without a contract.
 * Once a valid contract exists, keep a contract. Failed assertion names are sticky within
 * the repair run; changing inputs/timing/expectation for the intended game is still possible.
 * This is a regression guard, not independent verification of arbitrary gameplay semantics. */
export function createCandidateQualityGate(base: string) {
  let required = !!read(base).steps;
  let qaRequired = !!readProbes(base).probes;
  // Once a real scenario fails its name and normalized declaration are
  // sticky for this repair run, including provider/model fallback. The
  // mechanics should change, not the reproduction steps or target.
  const failedProbes = new Map<string, string>();
  const qaFailures = new Set<string>();
  let actionRequired = false;
  let visualRequired = false;
  let sliceRequired = false;
  const failedNames = new Set<string>();
  const profiles = new Set<string>(['standard']);
  let visualFailures=0;
  const sourceErrors = (steps: PlaytestStep[] | undefined, malformed?: string) => {
    if (malformed) return [malformed];
    if (required && !steps) return ['A declarative gameplay playtest contract is required for this build. Include real objective assertions; deleting the contract cannot resolve a failed gameplay check.'];
    if (!steps) return [];
    if (sliceRequired) {
      const stages = ['start','progress','finish','retry'] as const;
      if (steps.length!==4 || !stages.every((stage,i) => steps[i]?.stage===stage))
        return ['A complete-game vertical slice needs exactly four playtest stages in order: start, progress, finish, retry. Each stage must assert an observable gameplay/HUD result; labels alone do not pass.'];
      if (steps.some(step=>step.stage!=='start' && !step.key && !step.click))
        return ['Progress, finish and retry stages must use real key or click input and assert the resulting changed state.'];
    }
    if (actionRequired && !steps.some(step => step.key || step.click)) return ['The gameplay contract for this build must include at least one player-input assertion (key or click) demonstrating a real gameplay effect.'];
    const names = new Set(steps.map(step => step.name));
    return [...failedNames].filter(name => !names.has(name)).map(name => `Retain the failed gameplay assertion ${JSON.stringify(name)} during repair; deleting it is not a fix.`);
  };
  const probeErrors = (candidate: string) => {
    const {probes,error}=readProbes(candidate);
    if(error)return [error];
    if(qaRequired&&!probes)return ['A declared autonomous QA contract is required for this build. Removing the probes is not a repair.'];
    const current=new Map((probes??[]).map(p=>[p.name,JSON.stringify(p)]));
    const errors:string[]=[];
    for(const [name,original] of failedProbes){
      if(!current.has(name))errors.push(`Retain the failed autonomous QA probe ${JSON.stringify(name)} during repair; deleting it is not a fix.`);
      else if(current.get(name)!==original)errors.push(`Keep the failed autonomous QA probe ${JSON.stringify(name)} unchanged during repair; fix the actual mechanic instead of changing its reproduction or target.`);
    }
    return errors;
  };
  return {
    /** The repair limit follows the wish across builders and provider fallback. */
    qaRepairBudgetExhausted(){return qaFailures.size>=MAX_AUTONOMOUS_QA_FAILED_CANDIDATES;},
    /** Additional failed test profiles remain required if the provider changes within this wish. */
    requiredProfiles() { return profiles; },
    /** One visual repair allowance follows the wish across provider/model fallback. */
    noteVisualFailure(){return ++visualFailures;},
    visualFailureCount(){return visualFailures;},
    requireContract() { required = true; actionRequired = true; },
    requireVisualReview() { visualRequired = true; },
    requireVerticalSlice() { required = true; actionRequired = true; sliceRequired = true; },
    /** Used to invalidate older passing candidates when a later attempt reveals an additional check. */
    sourceDiagnostics(candidate:string):string[]{ const {steps,error}=read(candidate);return [...sourceErrors(steps,error),...probeErrors(candidate)]; },
    acceptsSource(candidate: string): boolean {
      const { steps, error } = read(candidate);
      return !sourceErrors(steps,error).length&&!probeErrors(candidate).length;
    },
    check(candidate: string, result: TestResult, checkDesktopQA = true): TestResult {
      const { steps, error } = read(candidate);
      if (steps) required = true;
      const {probes}=readProbes(candidate);
      if(probes)qaRequired=true;
      const errors = [...sourceErrors(steps,error), ...probeErrors(candidate)];
      if(checkDesktopQA&&probes){
        const qa=result.autonomousQA;
        for (const probe of probes) {
          // Declared observations are the final entries in declaration order;
          // generic exploration never substitutes for an explicit failed probe.
          const observed=qa?.contract ? qa.checks.slice(-probes.length).find(c=>c.name===probe.name) : undefined;
          if(observed?.status==='failed'){
            if(!failedProbes.has(probe.name))failedProbes.set(probe.name,JSON.stringify(probe));
            // Repeating identical source does not consume a distinct repair.
            if(qaFailures.size<MAX_AUTONOMOUS_QA_FAILED_CANDIDATES)qaFailures.add(candidate);
          }
          if(result.ok&&observed?.status!=='passed')
            errors.push(`Autonomous QA probe ${JSON.stringify(probe.name)} did not pass (${observed?.status??'not observed'}).`);
        }
      }
      if (visualRequired && result.ok) {
        const visual = result.visual;
        if (!visual || visual.method !== 'screenshot-pixels' || visual.frames.length !== 2 || visual.status === 'unverified')
          errors.push('This build requires opening and progress screenshot evidence. Visual completion is unverified; rerun the visual test.');
        else if (visual.status === 'blank') errors.push('A screenshot has a nearly uniform playable area. Repair the visible scene and retest; a running renderer alone is not a finished vertical slice.');
      }
      const report = result.gameplay;
      if (steps) {
        // Check only declarative assertion names, not generic sampling observations.
        for (const step of steps) {
          const observed = report?.contract ? report.checks.slice(-steps.length).find(check => check.name === step.name) : undefined;
          if (observed?.status !== 'passed') {
            // Do not lock the assertion on infrastructure/runtime failure before it ran.
            if (observed?.status === 'failed') failedNames.add(step.name);
            if (result.ok) errors.push(`Gameplay assertion ${JSON.stringify(step.name)} did not pass (${observed?.status ?? 'not observed'}).`);
          }
        }
      }
      return errors.length ? { ...result, ok: false, errors: [...new Set([...result.errors, ...errors])].slice(0, 12) } : result;
    },
  };
}

/** A short status deliberately excludes game-authored strings and avoids
 * declaring the bounded observed scenes a full playthrough. */
export function autonomousQAStatus(report:AutonomousQAReport):string {
  const checks=report.checks;
  const passed=checks.filter(c=>c.status==='passed').length,failed=checks.filter(c=>c.status==='failed').length;
  return `Autonomous QA: ${passed} observed, ${failed} failed, ${checks.length-passed-failed} unverified; ${report.actions} input actions. ${report.contract?'Includes declared probes; not a full playthrough.':'Exploration only; no declared geometry probe.'}`;
}

/** User-facing evidence without raw strings or state labels authored by game code. */
export function gameplayStatus(report: GameplayReport): string {
  const passed = report.checks.filter(check => check.status === 'passed').length;
  const failed = report.checks.filter(check => check.status === 'failed').length;
  const unverified = report.checks.length - passed - failed;
  return `Gameplay: ${passed} checks observed, ${failed} failed, ${unverified} unverified. ${report.contract ? 'Includes game assertions.' : 'No objective contract; completion unverified.'}`;
}

export type CandidateQualityGate = ReturnType<typeof createCandidateQualityGate>;

// A whole new game named by its genre alone: "make me a shooter", "I want an obby". Up to three describing words
// may come before the genre, but none that would make it part of something else ("add ... to the", "a sword for a").
// What follows must end the request or describe that game, so "a shooter crosshair" or "a tycoon poster" do not count.
const GENRE_GAME = new RegExp(
  String.raw`\b(?:(?:build|make|create|generate|design)(?:\s+(?:me|us))?|i\s+want)\s+(?:(?:a|an|some|new|an entirely new)\s+)?`
  + String.raw`(?:(?!(?:a|an|the|this|that|these|those|my|our|your|it|them|of|for|to|in|on|at|with|from|like|near|into|and|or|more|play|name|price|dog|gift)\b)[\w'-]+\s+){0,3}?`
  + String.raw`(?:shooters?|fps|obstacle[\s-]+courses?|obb(?:y|ies)|tycoons?|clickers?|pet[\s-]+sim(?:ulator)?s?|tag|hide[\s-]+(?:and|&|n)[\s-]+seek|tower[\s-]+defen[cs]es?|party[\s-]+games?|mazes?|quiz(?:zes)?)`
  + String.raw`(?:\s+games?)?`
  + String.raw`(?=\s*(?:$|[.,!?;:()\n–—])|\s+(?:-\s|(?:with|where|that|which|like|please|about|set\s+in|called|named)\b|and\s+(?:add|let|make|put|give)\b`
  + String.raw`|(?:in|on)\s+(?!(?:the|a|an|my|this|that|our)\b)|for\s+(?:me|us|my\s+friends|friends|kids|everyone|two|2|phones?|mobile)\b))`, 'i');

/** Conservative explicit intent only. Art/graphics/menus and ambiguous descriptions stay informational.
 * The model path still receives the full user goal; this just requires observable objective evidence. */
export function requiresGameplayContract(wish: string): boolean {
  const goal = wish.split(/\n\s*<(?:(?:error|selected|context|constraint|editor)_)/i)[0]!.slice(0, 2000);
  // shooters are left to GENRE_GAME, which tells a whole game from a part of one
  const builds = [...goal.matchAll(/\b(?:build|make|create|generate|design)\s+(?:me\s+)?(?:a|an|new|an entirely new)\s+([^.\n]{0,100}?)\b(?:game|racer|platformer|simulator|roguelike|puzzler|TPS|RPG|MMORPG|MMO|deckbuilder|metroidvania)\b(?!\s*(?:UI|menu|logo|art|icon|poster|banner|thumbnail|screen|look|feel|style|character|asset|sprite)\b)/gi)];
  return builds.some(m => !/\b(?:for|of|in|from|with|character|asset|art|sprite|menu|logo|poster|icon|thumbnail|banner|screen|texture|model)\b/i.test(m[1]!))
    || GENRE_GAME.test(withoutFrameRate(goal))
    || /\b(?:add|implement|build|create|introduce)\s+(?:a\s+|an\s+|the\s+)?(?:scoring system|win condition|lose condition|round loop|lap timer|checkpoint system|quest system|collectible counter)\b/i.test(goal);
}

/** Only explicit new complete games receive the visual gate, not small visual or objective edits. */
export function requiresVisualReview(wish: string): boolean {
  const goal = wish.split(/\n\s*<(?:(?:error|selected|context|constraint|editor)_)/i)[0]!.slice(0, 2000);
  const builds = [...goal.matchAll(/\b(?:build|make|create|generate|design)\s+(?:me\s+)?(?:a|an|new|an entirely new)\s+([^.\n]{0,100}?)\b(?:game|racer|platformer|simulator|roguelike|puzzler|shooter|FPS|TPS|RPG|MMORPG|MMO|deckbuilder|metroidvania)\b(?!\s*(?:UI|menu|logo|art|icon|poster|banner|thumbnail|screen|crosshair|button|look|feel|style|character|asset|sprite)\b)/gi)];
  return builds.some(m => !/\b(?:for|of|in|from|with|character|asset|art|sprite|menu|logo|poster|icon|thumbnail|banner|screen|texture|model)\b/i.test(m[1]!));
}

/** Infrastructure can be slow. One additional exact-source probe is allowed, never acceptance without evidence. */
export function transientValidation(result: TestResult): boolean {
  if(result.gameplay?.checks.some(c=>c.status==='failed')||result.autonomousQA?.contract&&result.autonomousQA.checks.some(c=>c.status==='failed'))return false;
  return !result.ok&&(result.errors.some(e=>e.startsWith('Game preview validation timed out;'))||
    result.visual?.status==='unverified'||
    !!result.gameplay?.checks.some(c=>c.status==='unverified'&&!result.gameplay?.checks.some(f=>f.status==='failed'))||
    !!result.autonomousQA?.contract&&result.autonomousQA.checks.some(c=>c.status==='unverified')&&!result.autonomousQA.checks.some(c=>c.status==='failed'));
}
