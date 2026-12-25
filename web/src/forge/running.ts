// What the Forge is making, kept outside the page: a page opened again finds the task that is still running, and after a
// reload the server's list says what became of the job this browser started.
import type { AssetJob, Make } from '../api.ts';

// ---------------------------------------------------------------- the task running in this tab
export type Task = { name: string; note: string; share?: number };
export type End = { text: string; bad?: boolean } | null;
/** The page that is open now. */
export type Page = { opened(store: unknown): void; ended(end: End, elsewhere: boolean): void; drew(store: unknown, change: (s: any) => any): void };
export function runner() {
  let who: string | null = null, task: Task | null = null, turn = 0, stop = false, page: Page | null = null;
  const listeners = new Set<() => void>(), followed = new Set<string>(), tell = () => { for (const f of listeners) f(); };
  return {
    subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
    get: () => task,
    who: () => who,
    /** Like the model that is held: work started before signing in goes with you, and nobody else ever sees it. */
    account(next: string | null) {
      if (next === who) return;
      const carry = who === null; who = next;
      if (!carry) { turn++; followed.clear(); if (task) { task = null; tell(); } }
    },
    attach(p: Page) { page = p; return () => { if (page === p) page = null; }; },
    watched: () => !!page,
    opened(store: unknown) { page?.opened(store); },
    /** A change to the concept sheet, such as pictures that have just been drawn. */
    drew(store: unknown, change: (s: any) => any) { page?.drew(store, change); },
    /** One task at a time, however many pages have been opened. null: one is running already. */
    start(name: string) {
      if (task) return null;
      const mine = ++turn, from = page, current = () => turn === mine;
      task = { name, note: name }; stop = false; tell();
      return {
        say(note: string, share?: number) { if (current() && task) { task = { name, note, share }; tell(); } },
        stopped: () => stop || !current(),
        /** A result for an account that has left goes nowhere. */
        end(end: End) { if (!current()) return; task = null; tell(); page?.ended(end, page !== from); },
      };
    },
    stop() { stop = true; },
    /** A job that the running task waits for itself needs no card. */
    follow(id: string, on: boolean) { if (on) followed.add(id); else followed.delete(id); },
    following: (id: string) => followed.has(id),
  };
}
export const running = runner();

// ---------------------------------------------------------------- what this browser started and has shown
/** line: it was one step of Ultimate Create. triangles and kind: what was asked for, to build the same after a reload. */
export type Mine = { id: string; at: number; name: string; line?: boolean; triangles?: number; kind?: string };
export type Memory = { mine: Mine[]; seen: string[] };
type Disk = Pick<Storage, 'getItem' | 'setItem'>;
export const MOST = 50;
const key = (who: string) => `buidl.forge.jobs.${who}`, disk = (): Disk => localStorage;
/** null: the browser does not let the page store anything. */
export function recall(who: string, from: () => Disk = disk): Memory | null {
  let text: string | null;
  try { text = from().getItem(key(who)); } catch { return null; }
  try { const m = JSON.parse(text ?? '{}'); return { mine: Array.isArray(m?.mine) ? m.mine.filter((x: Mine) => typeof x?.id === 'string') : [], seen: Array.isArray(m?.seen) ? m.seen.filter((x: unknown) => typeof x === 'string') : [] }; } catch { return { mine: [], seen: [] }; }
}
function write(who: string, change: (m: Memory) => Memory, to: () => Disk): void {
  const m = recall(who, to); if (!m) return;
  const next = change(m);
  try { to().setItem(key(who), JSON.stringify({ mine: next.mine.slice(-MOST), seen: next.seen.slice(-MOST) })); } catch { /* full or blocked */ }
}
export const remember = (who: string, job: Mine, to: () => Disk = disk) => write(who, (m) => ({ ...m, mine: [...m.mine.filter((x) => x.id !== job.id), job] }), to);
export const see = (who: string, id: string, to: () => Disk = disk) => write(who, (m) => ({ ...m, seen: [...m.seen.filter((x) => x !== id), id] }), to);

// ---------------------------------------------------------------- after a reload
export const RESTARTED = 'The server restarted while it worked. What was finished is in your library.';
/** The kinds the studio asks the server for. */
const FORGE: Make[] = ['sculpt', 'model', 'concept', 'texture', 'rig', 'adjust', 'motion'];
/** The server keeps a job about an hour: one that is missing sooner was lost. */
const KEPT = 3600_000;
export type Card = {
  id: string; name: string; mine: Mine | null; job: AssetJob | null;
  /** open: a model can be opened. library: its files are there. gone: a change to a model that is not open any more. */
  what: 'working' | 'open' | 'library' | 'gone' | 'failed' | 'lost';
};
const ready = (kind: Make): Card['what'] => (kind === 'adjust' || kind === 'motion' ? 'gone' : kind === 'concept' ? 'library' : 'open');
/**
 * The cards to show, newest first. mine: the jobs the Forge started here, so those of the studio's library are never
 * announced; null when nothing can be stored, and then only work in progress is shown. asked: when the list was asked for.
 */
export function whatToShow(jobs: AssetJob[], mine: Mine[] | null, seen: string[], asked = Date.now()): Card[] {
  if (!mine) return jobs.filter((j) => j.status === 'working' && FORGE.includes(j.kind)).map((job) => ({ id: job.id, name: job.name, mine: null, job, what: 'working' }));
  return mine.filter((m) => !seen.includes(m.id)).sort((a, b) => b.at - a.at).flatMap((m): Card[] => {
    const job = jobs.find((j) => j.id === m.id), card = { id: m.id, name: m.name, mine: m, job: job ?? null };
    // started after the list was asked for: the list cannot know it yet
    if (!job) return m.at < asked && asked - m.at < KEPT ? [{ ...card, what: 'lost' }] : [];
    if (!FORGE.includes(job.kind)) return [];
    return [{ ...card, what: job.status === 'done' ? ready(job.kind) : job.status }];
  });
}
/** How long ago, in words. */
export function ago(at: number, now = Date.now()): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  return min < 1 ? 'less than a minute ago' : min === 1 ? '1 minute ago' : `${min} minutes ago`;
}
