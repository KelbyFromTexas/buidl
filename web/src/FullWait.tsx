// Waiting for a place in a full room: the timer behind it and what the player is told.
import { useId, type ReactNode } from 'react';
import { nextSeatTry, SEAT_HINT_MS } from './rejoin.ts';

/** `new` is a wait young enough that the player's own old place may be what fills the room. */
export type SeatView = 'new' | 'waiting' | 'stopped' | null;

/** `connect` makes one try. The caller answers each try with `full`, `pause` or `end`. */
export function seatWait(connect: () => void, show: (view: SeatView) => void) {
  let began = 0, since = 0, tries = 0, timer = 0;
  let due = false, waiting = false;
  const clear = () => { clearTimeout(timer); due = false; };
  const view = (now: number): SeatView => now - began < SEAT_HINT_MS ? 'new' : 'waiting';
  const attempt = () => { due = false; tries++; connect(); };
  // a hidden page does not knock; it does so once when it is looked at again
  const fire = () => { if (document.hidden) due = true; else attempt(); };
  const onVisible = () => { if (due && !document.hidden) attempt(); };
  document.addEventListener('visibilitychange', onVisible);
  const end = () => { clear(); began = 0; waiting = false; show(null); };
  return {
    /** A try is under way or to come. */
    get waiting() { return waiting; },
    /** The room was full. */
    full(limited = false) {
      const now = Date.now();
      if (!began) { began = since = now; tries = 0; }
      clear();
      const next = nextSeatTry(tries + 1, now - since, Math.random(), limited);
      waiting = next !== 'stop';
      if (next === 'stop') return show('stopped');
      timer = window.setTimeout(fire, next);
      show(view(now));
    },
    /** A press: try at once, and give the wait its whole length again. */
    now() {
      clear();
      since = Date.now(); began ||= since; tries = 0; waiting = true;
      show(view(since));
      connect();
    },
    /** Something else went wrong; if the room is still full afterwards, this wait goes on. */
    pause() { clear(); waiting = false; show(null); },
    /** In, or not waiting any more. */
    end,
    close() { document.removeEventListener('visibilitychange', onVisible); end(); },
  };
}

/** Sits inside the frame's connection badge. Only the words are a live region, so a change does not read the buttons out
    again. It is the same element for `otherwise`, the other connection messages, so what arrives in it is announced.
    `hadPlace`: this tab held a place in this room a moment ago. `children` are the other places to play. */
export function FullNote({ view, watch, hadPlace, onNow, onElsewhere, otherwise, children }: {
  view: SeatView; watch?: boolean; hadPlace?: boolean; onNow: () => void; onElsewhere?: () => void; otherwise?: ReactNode; children?: ReactNode;
}) {
  const note = useId();
  return <>
    <div className={view ? 'room-full__text' : undefined} role="status">
      {!view ? otherwise : <>
        {view === 'stopped' ? 'Still full.' : 'This room is full. We will let you in as soon as a place is free.'}
        {view === 'new' && hadPlace && !watch ? ' You were just here: your old place frees up in about half a minute.' : ''}
      </>}
    </div>
    {view && <>
      <div className="room-full__actions">
        <button onClick={onNow}>{view === 'stopped' ? 'Try again' : 'Try now'}</button>
        {onElsewhere && <button onClick={onElsewhere} aria-describedby={note}>Play in another room</button>}
        {children}
      </div>
      {onElsewhere && <p className="room-full__note" id={note}>Another room means playing without your friend.</p>}
    </>}
  </>;
}
