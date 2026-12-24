// Leaving the Forge through a link keeps the model: one store, for one account, for as long as the tab lives.
// A reload or a closed tab loses it, so the browser asks first while it has changes that are not saved.
import { Store } from './doc.ts';

export const unsaved = (s: Store) => s.doc !== s.saved && s.doc.nodes.length > 0;

type Tab = Pick<Window, 'addEventListener' | 'removeEventListener'>;
export function holder(tab?: Tab) {
  let held: { store: Store; who: string | null; key: number } | null = null, made = 0;
  const leave = (e: Event) => { if (held && unsaved(held.store)) e.preventDefault(); };
  /** Who is signed in now. Work made before signing in goes with you; nobody else ever gets it. */
  const account = (who: string | null) => {
    if (!held || held.who === who) return;
    if (held.who === null) { held.who = who; return; }
    held = null; tab?.removeEventListener('beforeunload', leave);
  };
  return {
    account,
    /** The store for this account: the one held, or a new one. `key` changes only with the store. */
    take(who: string | null) {
      account(who);
      if (!held) { held = { store: new Store(), who, key: ++made }; tab?.addEventListener('beforeunload', leave); }
      return held;
    },
  };
}
export const kept = holder(typeof window === 'undefined' ? undefined : window);
