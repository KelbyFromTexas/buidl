// What the front page does with a visitor's idea and with the games it already loaded. No DOM and no requests.
import type { Game } from './api.ts';
import { launchIdeas, type LaunchDraft } from './creator-state.ts';

export const ideaLimit = 2000;
/** The examples offered under the idea box. */
export const startExamples = launchIdeas.slice(0, 3);

/** A published game that anybody can open and join: one with people in it, else one with a cover, else the first. */
export function pickPlayable(games: readonly Game[]): Game | undefined {
  const open = games.filter(g => g.live !== null && !g.unlisted && g.hosting?.access !== 'invite');
  return open.find(g => (g.playing ?? 0) > 0) ?? open.find(g => g.cover) ?? open[0];
}

/** The draft Create opens with. An empty box changes nothing, so a kept idea is never wiped. */
export function startDraft(kept: LaunchDraft, text: string): LaunchDraft {
  if (!text.trim()) return kept;
  const idea = launchIdeas.find(i => i.text === text);
  return { ...kept, mode: 'prompt', template: idea?.template ?? kept.template, text: text.slice(0, ideaLimit) };
}

/** An example may only replace nothing, or another example nobody has edited. */
export const exampleMayReplace = (text: string) => !text.trim() || launchIdeas.some(i => i.text === text);
