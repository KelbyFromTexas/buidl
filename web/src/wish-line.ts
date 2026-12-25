// What the line under the game says and offers while a wish runs and after it. No browser here, so it is tested on its own.
import type { RunReceipt } from '../../genie/run-contract.ts';

export const STOPPED = 'Stopped. Your game was not changed.';
/** The server's words for a wish its wisher stopped. A receipt is also `cancelled` when the genie took too long. */
export const CANCEL_REASON = 'The wish was cancelled.';
export const WORKING = 'Genie is working…';

export type StatusFrom = 'stream' | 'receipt' | 'local';

export const activeReceipt = (receipts: RunReceipt[]) => receipts.find((r) => r.status === 'working' || r.status === 'applying');

export function stoppedByPerson(r: RunReceipt | undefined): boolean {
  const why = r?.events.findLast((e) => e.event.type === 'error')?.event;
  return r?.status === 'cancelled' && why?.type === 'error' && why.message === CANCEL_REASON;
}

/** The stage of a running wish. What this tab heard itself is never older than a receipt it asks for, so a
 *  receipt only takes over when no stream is coming in (after a reload, say). */
export function pickStatus(now: { status: string; from?: StatusFrom }, receipt: RunReceipt, streaming: boolean): { status: string; statusFrom: StatusFrom } {
  if (streaming && now.from === 'stream') return { status: now.status, statusFrom: 'stream' };
  const said = receipt.events.findLast((e) => e.event.type === 'status' || e.event.type === 'say')?.event;
  return said && (said.type === 'status' || said.type === 'say') && said.text
    ? { status: said.text, statusFrom: 'receipt' }
    : { status: WORKING, statusFrom: 'local' };
}

/** When the run started by this browser's clock. A server ahead of it counts from when the page learned of the run. */
export const startedAt = (server: number, known: number | undefined, now: number) =>
  server <= now ? server : Math.min(known ?? now, now);

export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${s % 60} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Only a tracked run of this user can be stopped: not a wish-board grant, another builder's wish or a candidate being applied. */
export function canStop(run: { running: boolean; tracked?: boolean; requestId?: string; receipts?: RunReceipt[] }): boolean {
  if (!run.running || !run.tracked || !run.requestId) return false;
  const known = run.receipts?.find((r) => r.id === run.requestId);
  return !known || known.status === 'working';
}

export const newestReceipt = (receipts: RunReceipt[] = []) =>
  receipts.reduce<RunReceipt | undefined>((best, r) => (!best || r.updated > best.updated ? r : best), undefined);

/** The wish that one press can take back: the latest one, and only while its version is still the draft. */
export function undoable(o: { receipts?: RunReceipt[]; draft: number; running: boolean; locked: boolean; news: boolean; mayBuild: boolean }): RunReceipt | undefined {
  if (o.running || o.locked || o.news || !o.mayBuild) return undefined;
  const last = newestReceipt(o.receipts);
  return last?.status === 'done' && last.version === o.draft ? last : undefined;
}

/** Where that undo is offered: over the game only while the answer of its wish is open and the version is not the
 *  published one; after that it waits in the studio menu. `answer`: the answer about that wish, if there is one.
 *  `closed`: the answer last closed with OK. */
export function undoPlace(o: { undoable: boolean; answer?: string; closed?: string | null; live: number | null; draft: number }): 'floating' | 'menu' | 'none' {
  if (!o.undoable) return 'none';
  return o.answer !== undefined && o.answer !== o.closed && o.live !== o.draft ? 'floating' : 'menu';
}

/** The parts of this tab's chat that the line and the bubble read. */
export type Said = { key: number; kind: string; text: string };
/** What Undo took back here: `draft` is the version it made (null once another wish is asked), and nothing
 *  this tab heard up to `upTo` is said again. `read`: the line about it was closed with OK. */
export type TakenBack = { draft: number | null; upTo: number; read?: boolean };
export type Bubble = { mood: 'work' | 'idle' | 'happy' | 'sad'; text: string };

/** The genie's bubble. `last` is the newest line of this tab that is not the wisher's own words. */
export function bubbleWords(o: { running: boolean; status: string; last?: Said; draft: number; takenBack?: TakenBack; wishes: boolean; off: boolean }): Bubble {
  const last = o.last && o.last.key > (o.takenBack?.upTo ?? 0) ? o.last : undefined;
  if (o.running) return { mood: 'work', text: last?.kind === 'say' ? last.text : o.status };
  if (o.takenBack?.draft === o.draft) {
    return { mood: 'idle', text: o.off ? 'Undone. Wishes are closed here for now.' : o.wishes ? 'Undone. What do you wish for?' : 'Undone.' };
  }
  if (!last) return { mood: 'idle', text: o.off ? 'Zzz… wishes are closed here for now.' : 'What do you wish for?' };
  if (last.kind === 'stopped') return { mood: 'idle', text: last.text };
  return last.kind === 'error' ? { mood: 'sad', text: 'I did not do that one. The reason is written below.' } : { mood: 'happy', text: last.text };
}

export const LOOK_WORDS = 'Done! Have a look.';

/** What goes into the game's bubble while the page has its own card for a finished wish: she does not say the
 *  same thing twice. `card`: 'open' while the page shows the answer, 'closed' once it was closed with OK. */
export function framedWords(words: Bubble, card: 'open' | 'closed' | 'none', off: boolean): Bubble {
  if (words.mood !== 'happy' || card === 'none') return words;
  return card === 'open' ? { mood: 'happy', text: LOOK_WORDS } : { mood: 'idle', text: off ? 'Zzz… wishes are closed here for now.' : 'What do you wish for?' };
}

/** While a wish runs, the line by the wish box has the stage. Her bubble does not say the same sentence beside
 *  it: with no words it is hidden and she goes on dancing. Anything else she says still shows. */
export function unrepeated(words: Bubble, stage: string): Bubble {
  return words.mood === 'work' && words.text.trim() === stage.trim() ? { mood: 'work', text: '' } : words;
}

/** Her answer to keep beside Undo: the last wish finished and its version is still the draft. The stored receipt
 *  has the words, also after a reload. A wish without one (from the wish board, say) has what this tab heard, and
 *  `made` is the version the page saw it make. */
export function summaryToShow(o: { receipts?: RunReceipt[]; last?: Said; draft: number; running: boolean; tracked?: boolean; requestId?: string; made?: number; takenBack?: TakenBack }): { id: string; text: string } | undefined {
  if (o.running) return undefined;
  const newest = newestReceipt(o.receipts);
  // a wish that did not work and left no receipt (refused at the door, say): an older one's answer is not about it
  if ((o.last?.kind === 'error' || o.last?.kind === 'stopped') && (!o.tracked || (o.requestId !== undefined && newest?.id !== o.requestId))) return undefined;
  if (newest?.status === 'done' && newest.version === o.draft) {
    const done = newest.events.findLast((e) => e.event.type === 'done')?.event;
    return done?.type === 'done' && done.summary ? { id: newest.id, text: done.summary } : undefined;
  }
  return o.last?.kind === 'done' && o.made === o.draft && o.last.key > (o.takenBack?.upTo ?? 0)
    ? { id: `tab:${o.last.key}`, text: o.last.text } : undefined;
}
