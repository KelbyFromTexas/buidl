// "Show me how": points an arrow at the real buttons, one at a time, and moves on when the thing was really done.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { auth, type Config } from './auth.ts';
import { Cubes, type CubeState } from './Cubes.tsx';
import { navigate, usePath } from './router.tsx';
import { startTour, setTour, tour } from './tour-state.ts';
import { after, follow, GUEST, stepAt, stepsFor, type Seen } from './tour-steps.ts';
import './tour.css';

const find = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)].find((el) => el.getClientRects().length > 0);
const has = (selector: string) => !!document.querySelector(selector);

function look(path: string): Seen {
  const studio = document.querySelector<HTMLElement>('[data-tour-draft]')?.dataset;
  return {
    page: path === '/create' ? 'create' : path.startsWith('/g/') ? 'studio' : 'other',
    game: /^\/g\/([a-z0-9]{10})/.exec(path)?.[1] ?? '',
    asking: auth.get().asking,
    starter: has('[data-tour="starter"] input:checked'),
    ready: studio?.tourReady === 'true',
    draft: Number(studio?.tourDraft ?? 0),
    editing: studio?.tourEditing === 'true',
    menu: has('#studio-menu'),
    release: (document.querySelector<HTMLElement>('[data-tour-release]')?.dataset.tourRelease ?? '') as Seen['release'],
    published: studio?.tourPublished === 'true',
  };
}
const same = (a: Seen, b: Seen) => (Object.keys(a) as (keyof Seen)[]).every((k) => a[k] === b[k]);

export default function Tour({ config }: { config: Config }) {
  const { status } = tour.use();
  if (status === 'off') return null;
  return status === 'new' ? <Hello /> : <Guide genie={config.genie !== 'off'} />;
}

/** The first card starts closed on a window lower than this. */
const SHORT = '(max-height: 719.98px)';
/** The questions, idea boxes, main buttons and the words under "Play now": the round button is never on these, however
 *  far the page is scrolled. Those words are empty until the worlds have loaded, and empty they reserve nothing. */
const MAIN = '#landing-title, .landing-hero-start label, .landing-hero-start textarea, .landing-hero-hint, .landing-hero-actions .button,'
  + ' #landing-play-note:not(:empty), .sitewide-composer-prompt > span, .sitewide-create textarea, .sitewide-launch-submit button, .sitewide-quickstart button';
/** Everything the greeting leaves clear on the first screen. */
const NEEDED = `${MAIN}, .landing-hero-coin button, .landing-hero-examples button, .sitewide-world-preview`;
/** Where the page is one narrow or low column, so whatever is further down scrolls through the corner. */
const NARROW = '(max-width: 700px), (max-height: 520px)';
const ROUND = 48;

type Box = { left: number; right: number; top: number; bottom: number };
type Thing = Box & { main: boolean };
/** Where those things are on the first screen, however far the page is scrolled now. */
const needed = (): Thing[] => [...document.querySelectorAll(NEEDED)].map((el) => {
  const r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY, main: el.matches(MAIN) };
}).filter((r) => r.right > r.left && r.bottom > r.top);
const hit = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
/** A box of this size in the bottom right corner. */
const corner = (width: number, height: number, right: number, bottom: number): Box => {
  const r = document.documentElement.clientWidth - right, b = innerHeight - bottom;
  return { left: r - width, right: r, top: b - height, bottom: b };
};
const roundAt = (lift: number) => corner(ROUND, ROUND, 12, 16 + lift);

/** How far up the round button goes to cover nothing on the first screen, or null when no place there is free. */
function freeLift(things: Thing[]): number | null {
  const header = document.querySelector('#root > header')?.getBoundingClientRect().height ?? 0;
  for (let lift = 0; ;) {
    const box = roundAt(lift);
    if (lift && box.top < Math.max(80, header)) return null; // never up into the header
    const under = things.filter((t) => hit(box, t));
    if (!under.length) return lift;
    lift = innerHeight - Math.min(...under.map((t) => t.top)) + 8 - 16;
  }
}

/** Whether the round button may be seen now. It never moves for scrolling; it only waits until what is under it has gone by. */
function roundShows(things: Thing[], lift: number | null, seen: boolean) {
  const box = roundAt(lift ?? 0);
  const column = things.filter((t) => t.main && t.left < box.right && t.right > box.left);
  // at the top of the page, and down to where something main reaches it
  if (lift !== null && (!matchMedia(NARROW).matches || column.every((t) => t.bottom <= box.top || t.top - scrollY >= box.bottom))) return true;
  // after that, once the last of them has gone past: it appears once, and stays
  if (!column.every((t) => t.bottom - scrollY <= box.top)) return false;
  return seen || !things.some((t) => hit(box, { ...t, top: t.top - scrollY, bottom: t.bottom - scrollY }));
}

/** The greeting: a card where there is room for it, else a round button that opens it. */
function Hello() {
  const [hand, setHand] = useState<'open' | 'closed' | null>(null); // what the person asked for
  const [room, setRoom] = useState<boolean | null>(null); // null: not measured yet
  const [lift, setLift] = useState(0); // how far the round button moved up, off something needed
  const [shows, setShows] = useState(false); // false while there is no place for the round button
  const seen = useRef(''); // the page and width it has appeared on after scrolling
  const card = useRef<HTMLElement>(null);
  const round = useRef<HTMLButtonElement>(null);
  const size = useRef<[number, number, number, number]>(null);
  const open = hand ? hand === 'open' : room === true;
  const unmeasured = !hand && room === null;

  // Pages load in pieces and windows change size, so look again and again.
  useEffect(() => {
    const short = matchMedia(SHORT);
    const check = () => {
      const c = card.current;
      if (c) {
        const css = getComputedStyle(c);
        size.current = [c.offsetWidth, c.offsetHeight, parseFloat(css.right) || 0, parseFloat(css.bottom) || 0];
      }
      if (!document.querySelector('#root > main') || document.querySelector('[data-route-loading="true"]')) return;
      const things = needed();
      // a card somebody is using is not taken away from under them
      if (!c?.contains(document.activeElement)) {
        if (short.matches) setRoom(false);
        else if (size.current) {
          const box = corner(...size.current);
          if (matchMedia(NARROW).matches) box.top -= 16; // as a bar across a phone, it must not crowd the last thing above it
          setRoom(!things.some((t) => hit(box, t)));
        }
      }
      const up = freeLift(things);
      const page = `${innerWidth} ${location.pathname}`;
      // nor is the button somebody has reached with the keyboard
      const show = round.current === document.activeElement && !!round.current || roundShows(things, up, seen.current === page);
      if (show && scrollY > 0) seen.current = page;
      setLift(up ?? 0);
      setShows(show);
    };
    // Phones change only the height as their bars and keyboard come and go: the card keeps its size then,
    // and measuring again from nothing would make the greeting blink and drop the focus.
    let width = innerWidth, frame = requestAnimationFrame(check);
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    };
    const resized = () => {
      if (innerWidth !== width) { width = innerWidth; size.current = null; }
      if (!size.current && !short.matches) setRoom(null);
      soon();
    };
    const timer = setInterval(check, 300);
    addEventListener('resize', resized);
    addEventListener('scroll', soon, { passive: true });
    short.addEventListener('change', resized);
    return () => { clearInterval(timer); cancelAnimationFrame(frame); removeEventListener('resize', resized); removeEventListener('scroll', soon); short.removeEventListener('change', resized); };
  }, []);

  // Only what the person did moves the focus: into the card they opened, back to the button they closed it to.
  useEffect(() => {
    if (hand === 'open') card.current?.querySelector<HTMLElement>('.primary')?.focus({ preventScroll: true });
    if (hand === 'closed') round.current?.focus({ preventScroll: true });
  }, [hand]);
  // closed by hand, it gives the focus back to the button, so the button has to be there
  const close = () => { setShows(true); setHand('closed'); };

  if (!open && !unmeasured) return (
    <button ref={round} type="button" className="tour-genie" aria-label="Need a hand?" title="Need a hand?" data-away={shows ? undefined : ''} style={{ '--lift': `${lift}px` } as CSSProperties} onClick={() => setHand('open')}>
      <Cubes size={28} state="happy" />
    </button>
  );
  return (
    <aside ref={card} className="tour-card tour-welcome" aria-label="Welcome" style={unmeasured ? { visibility: 'hidden' } : undefined}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <Cubes size={34} state="happy" />
      <div>
        <h2>Hi! I’m Genie.</h2>
        <p>Shall I show you how to make a game?</p>
      </div>
      <div className="tour-buttons">
        <button className="primary" onClick={startTour}>Yes, show me!</button>
        <button className="quiet" onClick={() => setTour({ status: 'off' })}>No thanks</button>
      </div>
      <button type="button" className="quiet tour-close" aria-label="Close" onClick={close}>×</button>
    </aside>
  );
}

function Guide({ genie }: { genie: boolean }) {
  const path = usePath();
  const at = tour.use();
  const step = stepAt(at.step, genie);
  const [seen, setSeen] = useState(() => look(path));

  // The page changes for many reasons (sockets, other tabs, the game itself), so look at it instead of listening to all of them.
  useEffect(() => {
    const check = () => setSeen((old) => { const now = look(location.pathname); return same(old, now) ? old : now; });
    check();
    const timer = setInterval(check, 200);
    return () => clearInterval(timer);
  }, [path]);

  const moved = step ? follow(step, seen, at.game) : null;
  const go = (to: string) => setTour({ step: to, draft: look(location.pathname).draft });
  useEffect(() => {
    if (!step || moved === 'lost') return;
    if (moved) return setTour({ ...moved, draft: seen.draft });
    if (step.done?.(seen, at.draft)) go(after(step.id, genie));
  }, [seen, at.step, at.draft, at.game, genie]);

  if (!step) return <Hooray published={seen.published} game={at.game} />;

  // Any other window on top is somebody else's business, above all a wallet asking for approval.
  const dialog = [...document.querySelectorAll<HTMLElement>('dialog[open]')].at(-1);
  if (seen.asking) return dialog ? <Pointer key="guest" to={GUEST.at} host={dialog} title={GUEST.title} say={GUEST.say} /> : null;
  if (dialog) return null;

  if (moved === 'lost') return (
    <aside className="tour-card tour-lost" aria-label="How to make a game">
      <Cubes size={48} state="listening" />
      <h2>Oops, we walked away!</h2>
      <p>Your world is waiting for you. Want to go back?</p>
      <div className="tour-buttons">
        <button className="primary" onClick={() => navigate(at.game ? `/g/${at.game}` : '/create')}>Take me back</button>
        <button className="quiet" onClick={() => setTour({ status: 'off' })}>Stop the tour</button>
      </div>
    </aside>
  );

  const stop = () => setTour({ status: 'off' });

  const all = stepsFor(genie);
  const touch = matchMedia('(pointer: coarse)').matches;
  const to = (typeof step.at === 'function' ? step.at(seen) : step.at) ?? NOWHERE;
  return <Pointer key={step.id} to={to} title={step.title} dim={to[0] !== 'game'}
    mood={step.id === 'wait' || seen.release === 'running' ? 'work' : seen.release === 'failed' ? 'sad' : 'idle'}
    say={touch && step.touch ? step.touch : typeof step.say === 'function' ? step.say(seen) : step.say}
    count={[all.indexOf(step) + 1, all.length]} next={step.next} onNext={() => go(after(step.id, genie))}
    onSkip={step.skip ? () => go(step.skip!) : undefined} onStop={stop} />;
}

const NOWHERE: string[] = [];
const ARROW = 60;
const EDGE = 10;
const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, high), v));

function Pointer({ to, title, say, host, dim = true, mood = 'idle', count, next, onNext, onSkip, onStop }: {
  to: string[]; title: string; say: string; host?: HTMLElement; dim?: boolean; mood?: CubeState; count?: [number, number];
  next?: string; onNext?(): void; onSkip?(): void; onStop?(): void;
}) {
  const card = useRef<HTMLElement>(null);
  const arrow = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);

  // Panels open, scroll and resize under the arrow, so it follows its button every frame.
  useLayoutEffect(() => {
    let frame = 0;
    let shown: HTMLElement | undefined;
    let gone = 0;       // since when the button is off the screen
    let theirs = false; // they scroll by themselves: do not fight them
    const scrolls = () => { theirs = true; };
    addEventListener('wheel', scrolls, { passive: true });
    addEventListener('touchmove', scrolls, { passive: true });
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const c = card.current, a = arrow.current, o = ring.current;
      if (!c || !a || !o) return;
      let target: HTMLElement | undefined;
      for (const name of to) if ((target = find(name))) break;
      const w = document.documentElement.clientWidth, h = window.innerHeight;
      const cw = c.offsetWidth, ch = c.offsetHeight;
      a.hidden = o.hidden = !target;
      if (!target) { // still loading: wait at the bottom, without an arrow
        c.style.transform = `translate(${(w - cw) / 2}px, ${h - ch - EDGE}px)`;
        return;
      }
      // Again when the page moved it away, as a panel does that opens or fills above it.
      const box = target.getBoundingClientRect();
      gone = box.bottom > 0 && box.top < h ? 0 : gone || performance.now();
      if (target !== shown || (!theirs && gone && performance.now() - gone > 700)) {
        shown = target;
        gone = 0;
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const r = target.getBoundingClientRect();
        if (r.top < 0 || r.bottom > h - 40 || r.height > h) target.scrollIntoView({ block: r.height > h * .6 ? 'start' : 'center', inline: 'nearest', behavior: calm ? 'auto' : 'smooth' });
      }
      const r = target.getBoundingClientRect();
      o.style.transform = `translate(${r.left - 6}px, ${r.top - 6}px)`;
      o.style.width = `${r.width + 12}px`;
      o.style.height = `${r.height + 12}px`;
      // A button that is scrolled away is pointed at from the edge of the screen it is behind.
      const top = clamp(r.top, 0, h), bottom = clamp(r.bottom, 0, h), left = clamp(r.left, 0, w), right = clamp(r.right, 0, w);
      const x = (left + right) / 2, y = (top + bottom) / 2;
      const room = ARROW + EDGE * 2;
      const across = clamp(x - cw / 2, EDGE, w - cw - EDGE), along = clamp(y - ch / 2, EDGE, h - ch - EDGE);
      const put = (cx: number, cy: number, ax: number, ay: number, turn: number) => {
        c.style.transform = `translate(${cx}px, ${cy}px)`;
        a.style.transform = `translate(${clamp(ax, 0, w - ARROW)}px, ${clamp(ay, 0, h - ARROW)}px) rotate(${turn}deg)`;
      };
      // the arrow is drawn pointing up
      if (h - bottom >= ch + room) put(across, bottom + ARROW + EDGE, x - ARROW / 2, bottom + 6, 0);
      else if (top >= ch + room) put(across, top - ch - ARROW - EDGE, x - ARROW / 2, top - ARROW - 6, 180);
      else if (left >= cw + room) put(left - cw - ARROW - EDGE, along, left - ARROW - 6, y - ARROW / 2, 90);
      else if (w - right >= cw + room) put(right + ARROW + EDGE, along, right + 6, y - ARROW / 2, 270);
      else if (r.top <= 0 && r.bottom >= h) put(across, EDGE, x - ARROW / 2, EDGE + ch + 6, 180); // the whole window is the game: stay clear of the thumbs and the typing line
      else { // it fills most of the screen: stand in front of it, low down, and point into it
        const cy = clamp(bottom - ch - EDGE, EDGE, h - ch - EDGE);
        put(across, cy, x - ARROW / 2, cy - ARROW - 4, 0);
      }
    };
    draw();
    return () => { cancelAnimationFrame(frame); removeEventListener('wheel', scrolls); removeEventListener('touchmove', scrolls); };
  }, [to, host]);

  return createPortal(
    <div className="tour">
      <div ref={ring} className={`tour-ring${dim ? ' dim' : ''}`} aria-hidden="true" />
      <div ref={arrow} className="tour-arrow" aria-hidden="true">
        <svg viewBox="0 0 60 60" width={ARROW} height={ARROW}><path d="M30 4 54 30H40V56H20V30H6Z" /></svg>
      </div>
      <aside ref={card} className="tour-card tour-step" aria-label="How to make a game">
        <div className="tour-say" role="status">
          <Cubes size={44} state={mood} />
          <div><h2>{title}</h2><p>{say}</p></div>
        </div>
        {onStop && <div className="tour-buttons">
          {next && <button type="button" className="primary" onClick={onNext}>{next}</button>}
          {onSkip && <button type="button" className="quiet" onClick={onSkip}>Skip</button>}
          <button type="button" className="quiet" onClick={onStop}>Stop the tour</button>
          {count && <small>Step {count[0]} of {count[1]}</small>}
        </div>}
      </aside>
    </div>,
    host ?? document.body,
  );
}

function Hooray({ published, game }: { published: boolean; game: string }) {
  const done = () => setTour({ status: 'off' });
  return (
    <>
      <div className="tour-confetti" aria-hidden="true">{Array.from({ length: 28 }, (_, i) => <i key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 7) * .18}s` }} />)}</div>
      <aside className="tour-card tour-hello" aria-label="Tour finished" role="status">
        <Cubes size={76} state="happy" />
        <h2>Hooray! You made a game!</h2>
        <p>{published ? 'Everyone can play it now. You are a game maker!' : 'It is saved. Only you can see it. When you want to share it, press the three dots and then Publish.'}</p>
        <p>You can find it any time in <b>My Games</b>.</p>
        <div className="tour-buttons">
          <button className="primary large" onClick={() => { done(); if (location.pathname !== `/g/${game}`) navigate(`/g/${game}`); }}>Keep building</button>
          <button className="quiet" onClick={() => { startTour(); navigate('/'); }}>Show me again</button>
        </div>
      </aside>
    </>
  );
}
