// A player's save and achievements for one game. Signed-in players keep them on the server; someone who is
// only playing keeps their save in this browser.
import { api } from './api.ts';
import { auth } from './auth.ts';

export function keeper(gameId: string, playerId: string) {
  const local = `genie.save.${gameId}`;
  const signedIn = () => auth.get().user?.id === playerId;
  let latest: { data: unknown } | null = null; // the newest save seen
  let waiting = false;
  let timer = 0;
  let loading: Promise<{ avatar?: object }> | null = null;
  const awarded = new Set<string>();

  const fetchAll = async () => {
    try {
      if (!signedIn()) {
        latest ??= { data: JSON.parse(localStorage.getItem(local) ?? 'null') };
        return {};
      }
      const [me, save] = await Promise.all([api.me(), api.save(gameId)]);
      latest ??= { data: save.data };
      return { avatar: me.avatar };
    } catch {
      return {}; // the game still starts, without a save
    }
  };

  const flush = () => {
    clearTimeout(timer);
    timer = 0;
    if (!waiting || !latest) return;
    waiting = false;
    void api.putSave(gameId, latest.data).catch(() => (waiting = true));
  };

  return {
    async load() {
      const { avatar } = await (loading ??= fetchAll());
      return { avatar, save: latest?.data ?? null };
    },
    save(data: unknown) {
      latest = { data };
      if (!signedIn()) {
        try {
          localStorage.setItem(local, JSON.stringify(data));
        } catch {
          // no storage: the save lasts for this visit
        }
        return;
      }
      waiting = true;
      timer ||= window.setTimeout(flush, 3000); // at most one write every few seconds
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
