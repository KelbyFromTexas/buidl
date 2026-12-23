// A player's save and achievements for one game. Signed-in players keep them on the server; someone who is
// only playing keeps their save in this browser.
import { api } from './api.ts';
import { auth } from './auth.ts';

// A keeper can be replaced while its last save is still on the way to the server.
// Keep writes in order across both flushes and replacement keepers in this tab.
const writes = new Map<string, Promise<void>>();

export function keeper(gameId: string, playerId: string) {
  const local = `genie.save.${gameId}`;
  const writeKey = JSON.stringify([gameId, playerId]);
  const signedIn = () => auth.get().user?.id === playerId;
  const remote = signedIn();
  let latest: { data: unknown } | null = null; // the newest save seen
  let waiting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loading: Promise<{ avatar?: object }> | null = null;
  const awarded = new Set<string>();

  const fetchAll = async () => {
    if (!remote) {
      try { latest = { data: JSON.parse(localStorage.getItem(local) ?? 'null') }; }
      catch { latest = { data: null }; }
      return {};
    }
    // A rapid restart must read the save after this tab's previous writes.
    await writes.get(writeKey);
    if (!signedIn()) throw new Error('The player changed');
    // A missing avatar is cosmetic. A missing save must never be mistaken for a new game.
    let avatarTimer: number | ReturnType<typeof setTimeout> | undefined;
    const avatar = Promise.race([
      api.me().then((me) => me.avatar, () => undefined),
      new Promise<undefined>((resolve) => { avatarTimer = setTimeout(resolve, 2000); }),
    ]);
    try {
      const [save, appearance] = await Promise.all([api.save(gameId), avatar]);
      if (!signedIn()) throw new Error('The player changed');
      latest = { data: save.data };
      return { avatar: appearance };
    } finally {
      clearTimeout(avatarTimer);
    }
  };

  const flush = (keepalive = false) => {
    clearTimeout(timer);
    timer = undefined;
    if (!waiting || !latest || !signedIn()) return;
    waiting = false;
    const snapshot = latest;
    const write = (writes.get(writeKey) ?? Promise.resolve()).then(async () => {
      if (!signedIn()) return;
      try { await api.putSave(gameId, snapshot.data, keepalive); }
      catch { if (latest === snapshot) waiting = true; }
    });
    writes.set(writeKey, write);
    void write.then(() => { if (writes.get(writeKey) === write) writes.delete(writeKey); });
  };

  return {
    async load() {
      const { avatar } = await (loading ??= fetchAll().catch((error) => {
        loading = null;
        throw error;
      }));
      return { avatar, save: latest?.data ?? null };
    },
    save(data: unknown) {
      if (!latest || (remote && !signedIn())) return;
      latest = { data };
      if (!remote) {
        try {
          localStorage.setItem(local, JSON.stringify(data));
        } catch {
          // no storage: the save lasts for this visit
        }
        return;
      }
      waiting = true;
      timer ??= setTimeout(flush, 3000); // at most one write every few seconds
    },
    /** True when this is news worth showing. */
    award(id: string, title: string): boolean {
      if (awarded.has(id)) return false;
      awarded.add(id);
      if (signedIn()) void api.award(gameId, id, title).catch(() => awarded.delete(id));
      return true;
    },
    flush,
  };
}
