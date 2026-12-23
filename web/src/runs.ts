// Wish runs live outside the components so leaving the studio does not cancel or forget them.
import { api } from './api.ts';
import type { GenieEvent } from './protocol.ts';
import { createStore } from './store.ts';

export type ChatItem = { key: number; kind: 'wish' | 'say' | 'done' | 'error' | 'test'; text: string; ok?: boolean };
/** `live` is a settings-only version: the running game takes it without restarting. */
export type Run = {
  running: boolean; status: string; items: ChatItem[]; finished: number;
  live?: { version: number; tweaks: Record<string, unknown> };
};

export const idle: Run = { running: false, status: '', items: [], finished: 0 };
export const runs = createStore<Record<string, Run>>({});
let key = 0;

// Closing the tab drops the stream, and the server then cancels the wish.
window.addEventListener('beforeunload', (e) => {
  if (Object.values(runs.get()).some((r) => r.running)) e.preventDefault();
});

function update(gameId: string, patch: (r: Run) => Partial<Run>) {
  const run = runs.get()[gameId] ?? idle;
  runs.set({ [gameId]: { ...run, ...patch(run) } });
}
/** Settings changed by hand take the same live path as the genie's. */
export const applyLive = (gameId: string, version: number, tweaks: Record<string, unknown>) => update(gameId, () => ({ live: { version, tweaks } }));
/** Only the first transition to this version can reuse the running game. History restores need a fresh frame. */
export function consumeLive(gameId: string, live: NonNullable<Run['live']>) {
  if (runs.get()[gameId]?.live === live) update(gameId, () => ({ live: undefined }));
}
const add = (gameId: string, kind: ChatItem['kind'], text: string, ok?: boolean) =>
  update(gameId, (r) => ({ items: [...r.items, { key: ++key, kind, text, ok }].slice(-100) }));

export async function runWish(gameId: string, text: string, wishId?: string): Promise<void> {
  if (runs.get()[gameId]?.running) return;
  update(gameId, () => ({ running: true, status: 'Sending to Genie…' }));
  add(gameId, 'wish', text);
  let ended = false;
  const onEvent = (e: GenieEvent) => {
    if (e.type === 'status') update(gameId, () => ({ status: String(e.text) }));
    else if (e.type === 'say') add(gameId, 'say', String(e.text));
    else if (e.type === 'test') {
      const errors = Array.isArray(e.errors) ? e.errors.map(String).slice(0, 5) : [];
      add(gameId, 'test', e.ok ? 'Play test passed' : `Play test failed, trying again\n${errors.join('\n')}`, !!e.ok);
    } else if (e.type === 'done') {
      ended = true;
      add(gameId, 'done', String(e.summary || 'Your wish is granted.'));
      if (e.tweaks && e.version) update(gameId, () => ({ live: { version: e.version!, tweaks: e.tweaks! } }));
    } else if (e.type === 'error') {
      ended = true;
      add(gameId, 'error', String(e.message));
    }
  };
  try {
    await api.stream(wishId ? { wishId } : { gameId, text }, onEvent);
    if (!ended) add(gameId, 'error', 'The connection to the genie dropped. Check History in a moment.');
  } catch (e) {
    add(gameId, 'error', e instanceof Error ? e.message : String(e));
  }
  update(gameId, (r) => ({ running: false, status: '', finished: r.finished + 1 }));
}
