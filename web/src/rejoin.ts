// What the player page does when the room socket closes or a game is slow. Decisions only: no timers, no page.
import { ROOM_RECONNECT_MS } from './room-session.ts';

/** How long a dropped connection is retried quickly, and how long it is retried at all. */
export const FAST_RETRY_MS = ROOM_RECONNECT_MS;
export const GIVE_UP_MS = 10 * 60_000;
/** A server that keeps refusing is not hammered: this many joins without a press in this long. */
export const AUTO_JOINS = 3;
export const AUTO_JOIN_WINDOW_MS = 2 * 60_000;
const AUTO_JOIN_WAITS = [0, 2000, 6000];
/** A game that has started may be silent this long; one that has not may still be downloading. */
export const SILENCE_MS = 12_000;
export const LOAD_MS = 60_000;

export type CloseKind = 'full' | 'gone' | 'refused' | 'drop';
/** `gone`: the reserved place no longer exists. Anything unknown is an ordinary drop. */
export function closeKind(code: number): CloseKind {
  if (code === 4000) return 'full';
  if (code === 4004) return 'gone';
  if (code === 1008 || code === 4003) return 'refused';
  return 'drop';
}

/** When to try again after `tries` closes, `downFor` ms after the drop. Null: stop and offer a button. */
export function nextTry(downFor: number, tries: number, random = Math.random()): { ms: number; slow: boolean } | null {
  if (downFor >= GIVE_UP_MS) return null;
  if (downFor < FAST_RETRY_MS) return { ms: Math.min(500 * 2 ** Math.max(0, tries - 1), 5000), slow: false };
  // spread out, so that everybody in a room does not come back in the same instant
  return { ms: 10_000 + Math.round(random * 5000), slow: true };
}

/** A hidden tab does not keep knocking once the quick tries are over. */
export const waitsForTab = (slow: boolean, hidden: boolean) => slow && hidden;

/** A full room is asked again for this long, and a wait this young may be for the player's own old place. */
export const SEAT_WAIT_MS = 3 * 60_000;
export const SEAT_HINT_MS = 40_000;

/** When to ask a full room again. `attempt` counts from 1, `elapsed` is how long this wait has lasted.
 *  `limited`: the server turned the last try away without a word, as it does when it is asked too much. */
export function nextSeatTry(attempt: number, elapsed: number, random = Math.random(), limited = false): number | 'stop' {
  const ms = (attempt <= 1 ? 5000 : 5000 + Math.round(random * 3000)) * (limited ? 2 : 1);
  return elapsed + ms > SEAT_WAIT_MS ? 'stop' : ms;
}

/** May the page join again by itself? `times` are its earlier joins; the answer carries the new list. */
export function autoJoin(times: number[], now: number): { ms: number; times: number[] } | null {
  const recent = times.filter((t) => now - t < AUTO_JOIN_WINDOW_MS);
  return recent.length >= AUTO_JOINS ? null : { ms: AUTO_JOIN_WAITS[recent.length]!, times: [...recent, now] };
}

/** What asking about the game says to do. `answer` is the game, or the HTTP status of a failed request. */
export function afterLookup(pin: number, answer: { live: number | null } | { status?: number }): 'join' | 'moved' | 'gone' | 'later' {
  if ('live' in answer) return answer.live === pin ? 'join' : 'moved';
  return answer.status === 404 ? 'gone' : 'later';
}

/**
 * Whether to stop a game. `quiet` is the time since it last spoke, or since loading began if it
 * has not shown it is alive. After an error the game stays, so that the error can be read.
 */
export function frameVerdict(alive: boolean, errored: boolean, quiet: number): 'wait' | 'frozen' | 'stuck' {
  if (alive) return quiet > SILENCE_MS ? 'frozen' : 'wait';
  return !errored && quiet >= LOAD_MS ? 'stuck' : 'wait';
}
