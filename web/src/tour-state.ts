// The "show me how" tour: whether it runs and where it is. Small, because every page loads it; the tour itself is Tour.tsx.
import { readRecent } from './creator-state.ts';
import { createStore } from './store.ts';

const KEY = 'buidl.tour.v1';
/** 'new': never answered. 'on': following it. 'off': finished, stopped or not wanted. */
export type TourState = { status: 'new' | 'on' | 'off'; step: string; game: string; draft: number };
const FRESH: TourState = { status: 'new', step: 'create', game: '', draft: 0 };

export function readTour(storage?: Pick<Storage, 'getItem'>): TourState {
  try {
    const v = JSON.parse((storage ?? localStorage).getItem(KEY) ?? 'null');
    if (v?.status !== 'on' && v?.status !== 'off') return FRESH;
    return {
      status: v.status,
      step: typeof v.step === 'string' ? v.step : FRESH.step,
      game: /^[a-z0-9]{10}$/.test(v.game) ? v.game : '',
      draft: Number.isSafeInteger(v.draft) ? v.draft : 0,
    };
  } catch { return FRESH; } // private mode or a broken entry
}

export const tour = createStore<TourState>(readTour());
export function setTour(patch: Partial<TourState>) {
  tour.set(patch);
  try { localStorage.setItem(KEY, JSON.stringify(tour.get())); } catch { /* it lasts for this page only */ }
}
export const startTour = () => setTour({ ...FRESH, status: 'on' });

/** Offered once, on the two pages where a game begins, to somebody who has not opened the studio in this browser. */
export const offersTour = (state: TourState, path: string, user?: string) =>
  state.status === 'new' && (path === '/' || path === '/create') && !(user && Object.keys(readRecent(user)).length);
