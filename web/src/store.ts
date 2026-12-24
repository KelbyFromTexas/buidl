import { useSyncExternalStore } from 'react';

/** A tiny external store, so state (auth, running wishes) survives page changes. */
export function createStore<T extends object>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };
  const get = () => state;
  return {
    get,
    subscribe,
    set(patch: Partial<T>) {
      state = { ...state, ...patch };
      for (const l of listeners) l();
    },
    use: () => useSyncExternalStore(subscribe, get),
  };
}
