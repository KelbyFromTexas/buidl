// The front door: the maker at their desk, with the site on their computer and its pages around the room.
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { playPath, type Game } from '../api.ts';
import { coverUrl } from '../GameCards.tsx';
import { COIN } from '../LandingHero.tsx';
import { navigate } from '../router.tsx';
import { startTour } from '../tour-state.ts';
import { FRAMES } from './furniture.ts';
import { createRoom, type RoomHandle } from './room.ts';
import { SPOTS, type Spot } from './spots.ts';

export default function DeskRoom({ games, children, onSit, onFail }: { games: Game[]; children: ReactNode; onSit(): void; onFail(): void }) {
  const host = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), names = useRef(new Map<string, HTMLElement>());
  const room = useRef<RoomHandle | null>(null), busy = useRef(false);
  const [hover, setHover] = useState<string | null>(null), [said, setSaid] = useState(''), [leaving, setLeaving] = useState(false);

  const framed = useMemo(() => games.filter((g) => coverUrl(g)).slice(0, FRAMES), [games]);
  const spots = useMemo<Spot[]>(() => [...SPOTS, ...Array.from({ length: FRAMES }, (_, i): Spot => {
    const g = framed[i]; return g ? { id: `frame${i}`, name: `Play ${g.title}`, href: playPath(g) } : { id: `frame${i}`, name: 'Your game could hang here', href: '/create' };
  })], [framed]);

  const go = async (spot: Spot) => {
    if (busy.current) return;
    if (spot.act === 'lamp') return room.current?.lamp();
    if (spot.act === 'tour') return startTour();
    if (spot.act === 'coin') {
      try { await navigator.clipboard.writeText(COIN); setSaid('Contract address copied'); } catch { setSaid(COIN); }
      return;
    }
    busy.current = true; setLeaving(true);
    await room.current?.fly(spot.id);
    if (!room.current) return; // the visitor left on the way
    if (spot.act === 'sit') onSit(); else navigate(spot.href!);
  };
  const latest = useRef({ go, spots, onFail }); latest.current = { go, spots, onFail };

  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(''), 4000); return () => clearTimeout(t);
  }, [said]);
  useEffect(() => {
    let made: RoomHandle | null = null, stop = false;
    // The labels in the room are drawn once, so the site's typeface has to be here first.
    void Promise.race([document.fonts.load("700 40px 'Space Grotesk'"), new Promise((r) => setTimeout(r, 1500))]).catch(() => {}).then(() => {
      if (stop || !host.current || !page.current) return;
      try {
        made = createRoom(host.current, page.current, {
          hover: setHover,
          pick: (id, e) => {
            const spot = latest.current.spots.find((s) => s.id === id); if (!spot) return;
            if (spot.href && (e.ctrlKey || e.metaKey)) window.open(spot.href, '_blank', 'noopener'); else void latest.current.go(spot);
          },
          place: (id, x, y) => { const el = names.current.get(id); if (el) el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; },
        });
        room.current = made; host.current.dataset.ready = 'true';
      } catch (e) { console.warn('The room could not be drawn, showing the plain page.', e); latest.current.onFail(); }
    });
    return () => { stop = true; room.current = null; made?.dispose(); };
  }, []);
  const covers = framed.map(coverUrl).join(' ');
  useEffect(() => {
    // the room may still be waiting for its typeface
    const t = setInterval(() => { if (room.current) { room.current.pictures(covers ? covers.split(' ') : []); clearInterval(t); } }, 60);
    return () => clearInterval(t);
  }, [covers]);

  const click = (spot: Spot) => (e: MouseEvent) => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab, as with any link
    e.preventDefault(); void go(spot);
  };
  return (
    <main className={`desk${leaving ? ' is-leaving' : ''}`} aria-labelledby="desk-title">
      <div className="desk-stage" ref={host}>
        <ul className="desk-names" aria-label="Things in the room">
          {spots.map((s) => {
            const common = { ref: (el: HTMLElement | null) => { if (el) names.current.set(s.id, el); else names.current.delete(s.id); }, className: `desk-name${hover === s.id ? ' is-on' : ''}`, onFocus: () => room.current?.point(s.id), onBlur: () => room.current?.point(null), onClick: click(s), 'data-spot': s.id };
            return <li key={s.id}>{s.href ? <a {...common} href={s.href}><span>{s.name}</span></a> : <button type="button" {...common}><span>{s.name}</span></button>}</li>;
          })}
        </ul>
      </div>
      {/* What the monitor shows: the real front page. It is only looked at from here, so nothing in it takes focus. */}
      <div hidden><div className="desk-page" ref={page} aria-hidden="true" inert>{children}</div></div>
      <div className="desk-intro">
        <h1 id="desk-title">Build the game you wish existed</h1>
        <p>Pick something in the room to open it.<span className="desk-touch"> Drag to look around.</span></p>
        <button type="button" className="primary large" onClick={() => void go(SPOTS[0]!)}>Sit down</button>
      </div>
      <p className="desk-said" role="status">{said}</p>
    </main>
  );
}
