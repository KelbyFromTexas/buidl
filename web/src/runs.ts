// Wish runs live outside the components so leaving the studio does not cancel or forget them.
import { api } from './api.ts';
import { auth } from './auth.ts';
import type { GenieEvent } from './protocol.ts';
import type { RunReceipt, WishRequest } from '../../genie/run-contract.ts';
import { createStore } from './store.ts';
import { TEST_PASSED, TEST_REFINING } from './run-status.ts';
import { activeReceipt, CANCEL_REASON, pickStatus, startedAt, STOPPED, stoppedByPerson, type StatusFrom } from './wish-line.ts';

export type ChatItem = { key: number; kind: 'wish' | 'say' | 'done' | 'error' | 'test' | 'route' | 'review' | 'stopped'; text: string; ok?: boolean };
/** `live` is a settings-only version: the running game takes it without restarting. */
export type Run = {
  running: boolean; status: string; items: ChatItem[]; finished: number;
  live?: { version: number; tweaks: Record<string, unknown> };
  requestId?: string; tracked?: boolean; receipts?: RunReceipt[];
  /** When the running wish started, where its stage came from, and whether this tab is hearing it live. */
  started?: number; statusFrom?: StatusFrom; streaming?: boolean;
};

export const idle: Run = { running: false, status: '', items: [], finished: 0 };
export const runs = createStore<Record<string, Run>>({});
let key_ = 0;
const polls = new Map<string,number>();

// Closing the tab drops the stream, and the server then cancels the wish.
if (typeof window !== 'undefined') window.addEventListener('beforeunload', (e) => {
  if (Object.values(runs.get()).some((r) => r.running && !r.tracked)) e.preventDefault();
});

const runKey = (id: string) => `${auth.get().user?.id ?? 'guest'}:${id}`;
export function useRun(id: string): Run { return runs.use()[runKey(id)] ?? idle; }
function update(key: string, patch: (r: Run) => Partial<Run>) {
  const run = runs.get()[key] ?? idle;
  runs.set({ [key]: { ...run, ...patch(run) } });
}
/** Settings changed by hand take the same live path as the genie's. */
export const applyLive = (gameId: string, version: number, tweaks: Record<string, unknown>) => update(runKey(gameId), () => ({ live: { version, tweaks } }));
/** Only the first transition to this version can reuse the running game. History restores need a fresh frame. */
export function consumeLive(gameId: string, live: NonNullable<Run['live']>) {
  const key = runKey(gameId);
  if (runs.get()[key]?.live === live) update(key, () => ({ live: undefined }));
}
const add = (gameId: string, kind: ChatItem['kind'], text: string, ok?: boolean) =>
  update(gameId, (r) => ({ items: [...r.items, { key: ++key_, kind, text, ok }].slice(-100) }));

/** A run can be heard to stop twice, by the stream and by a poll: it is written down once. */
const stopped = (items: ChatItem[]): ChatItem[] => items.findLast((i) => i.kind === 'wish' || i.kind === 'stopped')?.kind === 'stopped'
  ? items : [...items, { key: ++key_, kind: 'stopped' as const, text: STOPPED }].slice(-100);

export async function syncWishRuns(gameId: string): Promise<boolean> {
  const key = runKey(gameId), session = auth.get().session;
  const seq=(polls.get(key)??0)+1;polls.set(key,seq);
  const list = await api.wishRuns(gameId);
  if (runKey(gameId) !== key || auth.get().session !== session || polls.get(key)!==seq) return !!runs.get()[key]?.running;
  update(key, (r) => {
    const active = activeReceipt(list);
    const known = r.requestId ? list.find((x) => x.id === r.requestId) : undefined;
    const terminal = !!known && known.status !== 'working' && known.status !== 'applying';
    // Do not clear a just-submitted run before its server receipt exists.
    const running = !!active || (r.running && (!r.tracked || !known));
    const completed = r.tracked && r.running && terminal && !active;
    const done = known?.events.findLast((e) => e.event.type === 'done')?.event;
    // a run that ended while nobody was listening still says why
    const failed = known?.events.findLast((e) => e.event.type === 'error')?.event;
    const byPerson = completed && stoppedByPerson(known);
    const why = completed && !byPerson && failed?.type === 'error' && !r.items.some((i) => i.kind === 'error' && i.text === failed.message) ? failed.message : '';
    const same = !!active && r.requestId === active.id;
    // An approved candidate is timed from the approval, not from the wish that made it.
    const started = active && startedAt(active.status === 'applying' ? active.updated : active.started, same ? r.started : undefined, Date.now());
    return { ...(why && { items: [...r.items, { key: ++key_, kind: 'error' as const, text: why }].slice(-100) }), ...(byPerson && { items: stopped(r.items) }), receipts: list, running,
      ...(active ? { tracked: true, requestId: active.id, started, ...pickStatus({ status: r.status, from: same ? r.statusFrom : undefined }, active, !!r.streaming) } : {}),
      ...(completed ? { finished: r.finished + 1, status: '', started: undefined, statusFrom: undefined, ...(done?.type === 'done' && done.version && done.tweaks ? { live: { version: done.version, tweaks: done.tweaks } } : {}) } : {}) };
  });
  return !!runs.get()[key]?.running;
}
export async function resolveCandidate(gameId: string, runId: string, apply: boolean): Promise<void> {
  const key = runKey(gameId);
  const receipt = await api.resolveWishRun(gameId, runId, apply);
  if (runKey(gameId) !== key) return;
  const done = receipt.events.findLast((e) => e.event.type === 'done')?.event;
  update(key, (r) => ({ finished: r.finished + 1, ...(done?.type === 'done' && done.version && done.tweaks ? { live: { version: done.version, tweaks: done.tweaks } } : {}) }));
  await syncWishRuns(gameId);
}

export async function runWish(gameId: string, text: string, wishId?: string, request?: WishRequest): Promise<void> {
  const key = runKey(gameId);
  if (runs.get()[key]?.running) return;
  update(key, () => ({ running: true, status: 'Sending to Genie…', statusFrom: 'local', started: Date.now(), streaming: true, requestId: request?.runId, tracked: !!request }));
  add(key, 'wish', text);
  let ended = false;
  const onEvent = (e: GenieEvent) => {
    if (e.type === 'status') update(key, () => ({ status: String(e.text), statusFrom: 'stream' }));
    else if (e.type === 'say') { add(key, 'say', String(e.text)); update(key, () => ({ status: String(e.text), statusFrom: 'stream' })); }
    else if (e.type === 'route') add(key, 'route', `${e.route}${e.model ? ` · ${e.model}` : ''}`);
    else if (e.type === 'test') {
      const errors = Array.isArray(e.errors) ? e.errors.map(String).slice(0, 5) : [];
      add(key, 'test', e.ok ? 'Playtest passed' : `Candidate needs refinement (playtest did not pass)\n${errors.join('\n')}`, !!e.ok);
      // the stage, until the genie says what comes next
      update(key, () => ({ status: e.ok ? TEST_PASSED : TEST_REFINING, statusFrom: 'stream' }));
    } else if (e.type === 'review') {
      ended = true; add(key, 'review', String(e.summary));
    } else if (e.type === 'done') {
      ended = true;
      add(key, 'done', String(e.summary || 'Your wish is granted.'));
      if (!request && e.tweaks && e.version) update(key, () => ({ live: { version: e.version!, tweaks: e.tweaks! } }));
    } else if (e.type === 'error') {
      ended = true;
      if (e.message === CANCEL_REASON) update(key, (r) => ({ items: stopped(r.items) }));
      else add(key, 'error', String(e.message));
    }
  };
  try {
    await api.stream(wishId ? { wishId } : { gameId, text, request }, onEvent);
    if (!ended) add(key, 'error', request ? 'Connection dropped. Checking the recorded run…' : 'The connection to the genie dropped. Check History in a moment.');
  } catch (e) {
    add(key, 'error', e instanceof Error ? e.message : String(e));
  }
  update(key, () => ({ streaming: false }));
  if (request && runKey(gameId) === key) {
    try { await syncWishRuns(gameId); } catch { /* next poll reconciles */ }
    const r = runs.get()[key], actual = r?.receipts?.find((x) => x.id === request.runId);
    if (actual?.status === 'working' || actual?.status === 'applying' || (!actual&&r?.receipts?.some(x=>x.status==='working'||x.status==='applying'))) return;
    if (actual && !r?.running) return; // the poll already counted completion
  }
  update(key, (r) => ({ running: false, status: '', started: undefined, statusFrom: undefined, finished: r.finished + 1 }));
}
