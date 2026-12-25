// The wish history in words a creator understands. No browser here, so it is tested on its own.
import type { RunEvent, RunPhase, RunReceipt } from '../../genie/run-contract.ts';

const STATUS: Record<RunPhase, string> = {
  working: 'Working on it', review: 'Ready for you to check', applying: 'Using your changes', done: 'Saved',
  failed: 'Did not work', cancelled: 'You stopped it', interrupted: 'Cut off', rejected: 'You said no',
};
export const statusWords = (status: string): string => (Object.hasOwn(STATUS, status) ? STATUS[status as RunPhase] : 'Unknown');

/** Lines the server writes itself, said plainly. Anything else is shown as it is. */
export const SERVER_WORDS: Record<string, string> = {
  'Applying approved candidate…': 'Putting the changes into your game…',
  'Candidate rejected. Your draft was not changed.': 'You said no. Your game was not changed.',
  'The server restarted during this run. Check current draft before retrying; it will not restart or spend automatically.':
    'The server restarted while this wish was being worked on. Check your game before you try again. It will not start again or spend anything by itself.',
  'No candidate awaiting review': 'These changes are no longer waiting for you.',
  'Candidate is no longer waiting for review': 'These changes are no longer waiting for you.',
  'The draft changed or Genie is busy. Reject or start a new wish against the current revision.':
    'Your game changed, or the genie is busy. Wait a moment, or say no thanks and make the wish again.',
  'No such wish run': 'That wish is no longer here.',
  'This run is no longer cancellable': 'It is too late to stop this wish.',
};
export const serverWords = (text: string): string => (Object.hasOwn(SERVER_WORDS, text) ? SERVER_WORDS[text]! : text);

/** One event for the plain list. `what` happened, the words that came with it, and any further problems. */
export type EventWords = { what: string; said?: string; more: string[] };

export function describeRunEvent(event: RunEvent): EventWords {
  switch (event.type) {
    case 'status': case 'say': return { what: serverWords(event.text), more: [] };
    case 'route': return { what: 'Started', more: [] };
    case 'test': {
      if (event.ok) return { what: 'Tested it: works', more: [] };
      const [first, ...more] = event.errors;
      return { what: 'Tested it: found a problem', said: first, more };
    }
    case 'done': return { what: event.version ? `Saved as version ${event.version}` : 'Saved', said: event.summary, more: [] };
    case 'review': return { what: 'Ready for you to check', said: event.summary, more: [] };
    case 'error': return { what: serverWords(event.message), more: [] };
    default: return { what: 'Unknown', more: [] };
  }
}

/** The plain list, in the order things happened. The genie may pick its way more than once: it started once. */
export function plainSteps(events: RunReceipt['events']): RunReceipt['events'] {
  const first = events.find((e) => e.event.type === 'route');
  return events.filter((e) => e.event.type !== 'route' || e === first);
}

/** The same event with nothing left out, for the technical details. */
export function technicalEvent(event: RunEvent): string {
  switch (event.type) {
    case 'status': case 'say': return event.text;
    case 'route': return `Route: ${event.route}${event.model ? ` · ${event.model}` : ''}`;
    case 'test': return event.ok ? 'Play test passed' : `Play test failed: ${event.errors.join('\n')}`;
    case 'done': return `${event.version ? `Saved v${event.version} · ` : ''}${event.summary}${event.tweaks ? `\nSettings: ${JSON.stringify(event.tweaks)}` : ''}`;
    case 'review': return event.summary;
    case 'error': return event.message;
    default: return JSON.stringify(event);
  }
}

/** Whole seconds between two recorded times, never below zero. */
export const secondsUsed = (started: number, updated: number): number => Math.max(0, Math.round((updated - started) / 1000)) || 0;

/** Seconds the genie worked on a wish. Waiting for a yes or a no does not count, and when a restart cut
 *  the wish off nobody knows when the work stopped. */
export function workSeconds(r: RunReceipt): number | undefined {
  if (r.status === 'working' || r.status === 'applying') return undefined;
  const end = r.events.find((e) => e.event.type === 'review' || e.event.type === 'done' || e.event.type === 'error');
  if (r.status === 'interrupted' && end?.event.type !== 'review') return undefined;
  return secondsUsed(r.started, end?.at ?? r.updated);
}

export function timeWords(seconds: number): string {
  if (!(seconds >= 60)) return 'under a minute';
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} minute${minutes === 1 ? '' : 's'}`;
}
