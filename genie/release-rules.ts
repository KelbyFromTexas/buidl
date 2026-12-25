// What keeps a game from being published besides errors, broken shaders and failed checks of its own goal.
import { readPlaytest } from './gameplay-playtest.ts';
import { readQA, type AutonomousQAReport, type QAProbe } from './autonomous-qa.ts';
import type { CostReport } from './scene-cost.ts';

/** Far beyond what a game needs: the heaviest of 37 games had 685 draws, 1.2 million triangles and 95 MB of pictures. */
export const MOST = { draws: 3000, triangles: 5_000_000, pictures: 800 * 2 ** 20 };
/** On a graphics card. Less is not playable. */
export const LEAST_FPS = 20;

export function performanceFaults(drawn: { calls: number; triangles: number }, cost?: CostReport, speed?: { fps: number; software: boolean }): string[] {
  const n = (v: number) => Math.round(v).toLocaleString('en-US'), tips = cost?.advice.length ? ' ' + cost.advice.slice(0, 2).join(' ') : '';
  return [
    ...(drawn.calls > MOST.draws ? [`Too slow for players: ${n(drawn.calls)} draws for one picture, at most ${n(MOST.draws)}. Share geometries and materials, or use fx.instances.${tips}`] : []),
    ...(drawn.triangles > MOST.triangles ? [`Too slow for players: ${n(drawn.triangles)} triangles in one picture, at most ${n(MOST.triangles)}. Use fewer segments and fewer copies.${tips}`] : []),
    ...(cost && cost.pictures > MOST.pictures ? [`Too much for players' memory: ${n(cost.pictures / 2 ** 20)} MB of pictures, at most ${n(MOST.pictures / 2 ** 20)}. Use smaller or fewer textures.${tips}`] : []),
    // without a graphics card everything is slow, which says nothing about the game
    ...(speed && !speed.software && speed.fps < LEAST_FPS ? [`Too slow for players: ${speed.fps} pictures a second on a computer with a graphics card, at least ${LEAST_FPS}.${tips}`] : []),
  ];
}

const checked = (code: string) => { try { return !!readPlaytest(code)?.length; } catch { return true; } };
const checkedQA = (code: string) => { try { return !!readQA(code)?.length; } catch { return true; } };

/** Once published with a QA declaration, a revision may update its probes but cannot drop them all. */
export function lostQAChecks(code: string, live: string | null, previouslyDeclared = false): string[] {
  return (previouslyDeclared || (live !== null && checkedQA(live))) && !checkedQA(code)
    ? ['The published version declares autonomous geometry QA (export const qa), and this version no longer does. Retain applicable QA probes for the updated game.'] : [];
}

/** A new version may change what it checks, but not stop checking. */
export const lostChecks = (code: string, live: string | null): string[] => [
  ...(live !== null && checked(live) && !checked(code)
    ? ['The published version tests that its goal can be played (export const playtest), and this version no longer does. Add a playtest for the goal as it is now.'] : []),
  ...lostQAChecks(code, live),
];

/** Only an actual solo run, with evidence for every declared probe, certifies QA. */
export function observedQA(probes: QAProbe[], report?: AutonomousQAReport): boolean {
  return !!report && report.version === 1 && report.contract === true
    && Array.isArray(report.checks) && report.checks.length === probes.length
    && probes.every((probe, i) => report.checks[i]?.name === probe.name && report.checks[i]?.status === 'passed')
    && Number.isSafeInteger(report.samples) && report.samples >= probes.length * 3
    && Number.isSafeInteger(report.actions) && report.actions === probes.reduce((n, p) => n + p.actions.length, 0);
}
