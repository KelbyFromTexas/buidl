// Frozen briefs and evidence rubric. Change version when changing the prompts or scoring.
import { createHash } from 'node:crypto';
export const VERSION = 'buidl-quality-v1';
const shared = 'Make one original, playable 3D browser game using only assets you may distribute. Include title/instructions, keyboard/mouse and touch controls, a visible objective, immediate feedback, a win or loss state, and a restart that works without reloading. Use a coherent stylized low-poly aesthetic and readable UI. Do not ask follow-up questions.';
export const CASES = [
  { id: 'hoop-race', prompt: 'Build a timed third-person racing challenge through ten glowing hoops on a mountain course. Players must cross the hoops in order, with a countdown, current checkpoint, timer, best time, and a route to retry. Missing a hoop does not advance the checkpoint. Make the last checkpoint finish exactly once.', checks: [
    ['ordered', 'Cross hoop 2 before hoop 1; count does not increase. Then cross hoop 1 and count increases once.'],
    ['finish', 'Complete all ten in order; one finish, time stops, best time saved.'],
    ['retry', 'Restart after finishing; checkpoint and timer reset, best time remains.'],
    ['skill', 'Run two attempts on different routes/speeds; valid completion times differ.'],
  ] },
  { id: 'arena-dodge', prompt: 'Build a third-person five-wave arena survival game. Include quick strike, dodge with recovery, two enemy behaviors with visibly different telegraphs, finite health, score, and wave progression. Victory follows wave five; defeat follows depleted health.', checks: [
    ['attack', 'Land a strike on an enemy and miss another; only the landed strike damages it.'],
    ['dodge', 'Dodge one telegraphed attack, then get hit by one while idle; health differs.'],
    ['wave', 'Defeat wave one; wave two starts with a distinct enemy behavior.'],
    ['outcome', 'Reach victory or defeat, then restart; wave, health and score reset.'],
  ] },
  { id: 'crystal-platformer', prompt: 'Build a 3D platformer on floating ruins. Collect three differently colored crystals and unlock an exit only after all three. Include jumping between platforms, a moving platform, checkpoints after hard sections, and recoverable falls.', checks: [
    ['lock', 'Reach exit before collecting all crystals; it remains locked.'],
    ['moving', 'Ride the moving platform; player remains on top through motion.'],
    ['fall', 'Activate checkpoint, then fall; respawn at checkpoint, not in void.'],
    ['win', 'Collect all crystals, enter exit, restart; progress clears.'],
  ] },
  { id: 'garden-defense', prompt: 'Build a compact garden tower-defense game. Enemies follow a marked path. Spend starting currency to place barriers/towers of two distinct roles on valid tiles, earn rewards for stopping enemies, and survive three increasing waves. Include base health, remaining currency, and restart.', checks: [
    ['economy', 'Place one tower; currency decreases correctly. Attempt unaffordable purchase; no tower or charge.'],
    ['placement', 'Attempt placement on occupied or forbidden tile; rejected without lost currency.'],
    ['roles', 'Place both tower types; observe different meaningful effects on approaching enemies.'],
    ['outcome', 'Clear a wave and reach victory or defeat; restart; base health and currency reset.'],
  ] },
  { id: 'moon-miners', prompt: 'Build a small cooperative mining game for two players on a colorful moon. Gather crystals, carry them back to a base, share a team objective of ten deposits, and finish together. Both players see shared progress. A brief disconnect and reconnect keeps team progress and rejoins the same session. Include an invite or join flow and restart.', checks: [
    ['join', 'Start private session; second player joins the same world and sees first player.'],
    ['shared', 'Player A and B deposit crystals separately; both see the same count; no duplicate deposit.'],
    ['rejoin', 'Disconnect A briefly and rejoin; both stay in same session with existing team count.'],
    ['finish', 'Deposit ten combined; both see victory once; restart with team count reset.'],
  ] },
].map(c => Object.freeze({ ...c, prompt: shared + '\n\n' + c.prompt, checks: Object.freeze(c.checks) }));

export const COMMON = Object.freeze([
  ['controls', 'At 1280×720 keyboard/mouse and 390×844 touch, complete a meaningful action without clipped essential HUD or inaccessible controls.', 'gameplay'],
  ['palette', 'Two screenshots from distinct gameplay moments: player, environment, UI and effects share an intentional palette, materials and style; no mismatched placeholder assets.', 'art'],
  ['readability', 'Two screenshots from active gameplay: objective, interactables, player and danger distinguishable; all essential HUD text readable on phone.', 'art'],
  ['feedback', 'Video of meaningful action and consequence: animation/effect/audio or accessible visual feedback is legible and consistent, without obscuring play.', 'art'],
  ['launches', 'Record three cold launches, each with sixty seconds of active play at desktop; none blank, frozen, or with an uncaught error.', 'stability'],
  ['restart', 'Perform three restarts in one session; no duplicated timers, controls, score or runtime errors.', 'stability'],
]);
export const CASE_BY_ID = id => CASES.find(c => c.id === id);
export const hash = text => createHash('sha256').update(text).digest('hex');
export const promptHash = id => hash(CASE_BY_ID(id).prompt);
export const rubric = (id) => [
  ...CASE_BY_ID(id).checks.map(([key, description]) => ({ key, description, category: 'gameplay' })),
  ...COMMON.map(([key, description, category]) => ({ key, description, category })),
];
