// Discover: the front door. Featured world, ways to start, and everything published.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, ApiError, type Game } from '../api.ts';
import { auth, Cancelled } from '../auth.ts';
import { Building } from '../Builders.tsx';
import { coverUrl, GameCards } from '../GameCards.tsx';
import { Link, navigate, useSearch } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { discoverFrom, discoverPath, publicWorlds, readRecent, justDeleted, type DiscoverFilter } from '../creator-state.ts';
import { genres, modes, styles } from '../../../sdk/discovery.ts';
import { LandingHero } from '../LandingHero.tsx';
import { pickPlayable } from '../landing-start.ts';
import { LandingShowcase, LandingStarters } from '../LandingShowcase.tsx';
import { LandingStory, LandingFooter } from '../LandingStory.tsx';
import { opensRoom } from '../desk/spots.ts';
import '../landing-discovery.css';
import '../desk/desk.css';
export { justDeleted, TEMPLATE_ART } from '../creator-state.ts'; // backward-compatible while route consumers migrate

const DeskRoom = lazy(() => import('../desk/DeskRoom.tsx'));
let webgl: boolean | undefined;
const canDraw = () => (webgl ??= !!document.createElement('canvas').getContext('webgl2'));
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const startsInRoom = () => opensRoom(location, { still: still(), webgl: canDraw() });
const SEATED = '#site'; // in the address, so that Back stands up again

export function Home() {
  const [room, setRoom] = useState(() => startsInRoom() && !justDeleted.current); // the undo of a delete is on the plain page
  useEffect(() => {
    const back = () => { if (location.pathname === '/') setRoom(startsInRoom()); };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  const sit = () => { history.pushState(null, '', `/${SEATED}`); window.scrollTo(0, 0); setRoom(false); };
  const stand = () => { history.pushState(null, '', '/'); window.scrollTo(0, 0); setRoom(true); };
  const { user, restoring } = auth.use();
  const userId = user?.id;
  const [top, setTop] = useState<Game[]>([]);
  const [published, setPublished] = useState<Game[] | null>(null);
  const [mine, setMine] = useState<Game[]>([]);
  const [deleted, setDeleted] = useState(justDeleted.current);
  // ask: offering the undo. back: restored. gone: the server cannot restore it.
  const [undo, setUndo] = useState<{ state: 'ask' | 'busy' | 'back' | 'gone'; why?: string }>({ state: 'ask' });
  const undoButton = useRef<HTMLButtonElement>(null);
  const backLink = useRef<HTMLSpanElement>(null);
  const restored = useRef<Game | null>(null);
  const held = useRef<HTMLElement | null>(null); // what had focus when the list was refreshed
  const dismissButton = useRef<HTMLButtonElement>(null);
  const filter = discoverFrom(useSearch());
  const {q,sort} = filter;
  const updateFilters = (v: Partial<DiscoverFilter>, replace = false) => navigate(discoverPath({...filter,...v}),replace,false);
  const [error, setError] = useState('');
  const [searchError, setSearchError] = useState('');
  const [retry, setRetry] = useState(0);
  const resetFilters = () => navigate('/',false,false);
  // once, and in front: a list asked for before the restore does not have the game yet
  const withRestored = (list: Game[]) => restored.current && restored.current.ownerId === userId ? [restored.current, ...list.filter(g => g.id !== restored.current!.id)] : list;

  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'BUIDL · Build the game you wish existed';
    let stale = false;
    api.discover('', 'top').then(l=>{if(!stale)setTop(publicWorlds(l,{origin:'all',capacity:'all'}));}, e=>{if(!stale)fail(e);});
    return () => { stale = true; };
  }, []);
  // a short wait, so typing does not ask for every letter; a late answer to an old question is dropped
  useEffect(() => {
    let stale = false;
    setPublished(null);
    setSearchError('');
    const timer = setTimeout(() => api.discover(q, sort, filter).then((l) => { if (!stale) setPublished(l); }, e=>{if(!stale){setSearchError(e instanceof Error ? e.message : String(e));setPublished([]);}}), q ? 250 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [q, sort,filter.origin,filter.capacity,filter.genre,filter.mode,filter.style,retry]);
  useEffect(() => {
    if (restoring) return;
    let stale = false;
    setMine([]);
    if (userId) api.games(true).then(l=>{if(!stale)setMine(withRestored(l));},e=>{if(!stale)fail(e);});
    return ()=>{stale=true;};
  }, [userId, restoring]);

  // Who is playing changes by itself. The list is replaced in place: no skeletons, and focus stays put.
  useEffect(() => {
    if (sort !== 'playing') return;
    let stale = false;
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      api.discover(q, sort, filter).then((l) => {
        if (stale) return;
        const focused = document.activeElement;
        held.current = focused instanceof HTMLElement && focused.closest('#worlds') ? focused : null;
        setSearchError('');
        setPublished(l);
      }, () => { /* keep the list that is there; the next turn asks again */ });
    };
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { stale = true; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [q, sort, filter.origin, filter.capacity, filter.genre, filter.mode, filter.style]);
  // moving a card to its new place can drop its focus
  useLayoutEffect(() => {
    const was = held.current;
    held.current = null;
    if (was?.isConnected && document.activeElement !== was) was.focus({ preventScroll: true });
  }, [published]);

  const offered = user && deleted && justDeleted.claim(deleted, user.id) ? deleted : null;
  // After the app has focused the page for the route change. Not after a reload.
  useEffect(() => {
    if (!offered) return;
    const timer = setTimeout(() => { if (justDeleted.takeFresh()) undoButton.current?.focus(); });
    return () => clearTimeout(timer);
  }, [!!offered]);
  // the pressed button was disabled or is gone: keep the keyboard in the bar
  useEffect(() => {
    if (undo.state === 'back') backLink.current?.querySelector('a')?.focus();
    else if (undo.state === 'ask' && undo.why) undoButton.current?.focus();
    else if (undo.state === 'gone') dismissButton.current?.focus();
  }, [undo]);
  const restore = (id: string) => {
    setUndo({ state: 'busy' });
    // only this game's note: another may have been deleted while this one was on its way back
    const forget = () => { if (justDeleted.current?.id === id) justDeleted.current = null; };
    api.restore(id).then((g) => {
      forget();
      restored.current = g;
      setMine(withRestored);
      setUndo({ state: 'back' });
    }, (e) => {
      const gone = e instanceof ApiError && e.status === 404;
      if (gone) forget();
      setUndo({ state: gone ? 'gone' : 'ask', why: e instanceof Error ? e.message : String(e) });
    });
  };
  const dismiss = () => {
    justDeleted.current = null;
    setDeleted(null);
    document.getElementById('main-content')?.focus({ preventScroll: true }); // the pressed button goes away
  };

  // Feature real public art below the permanent product introduction.
  const featured = top.find((g) => coverUrl(g));
  const worlds = published === null ? null : publicWorlds(published,filter);
  const recent = userId ? readRecent(userId) : {};
  const quiet = sort === 'playing' && !!worlds?.length && !worlds.some(g => g.playing);
  const narrowed = !!q || Object.entries(filter).some(([k,v])=>!['q','sort'].includes(k)&&v!=='all');
  const undoBar = (
    <>
      {offered && (
        <div className="landing-undo" role="status">
          {undo.state === 'back' ? <>
            <span ref={backLink}>{offered.title} is back. <Link href={`/g/${offered.id}`}>Open it</Link></span>
          </> : <>
            <span id="deleted-game">Deleted {offered.title}.</span>
            {undo.state !== 'gone' && <button ref={undoButton} className="primary" aria-describedby="deleted-game" disabled={undo.state === 'busy'} onClick={() => restore(offered.id)}>{undo.state === 'busy' ? 'Restoring…' : 'Undo'}</button>}
            {undo.why && <span className="landing-undo-why">Could not restore it: {undo.why}</span>}
          </>}
          <button ref={dismissButton} className="quiet" disabled={undo.state === 'busy'} onClick={dismiss}>Dismiss</button>
        </div>
      )}
    </>
  );
  const site = (
    <>
      <LandingHero play={pickPlayable(top)} />

      <div className="landing-content">
        {error && <Notice bad>{error}</Notice>}

        {mine.length > 0 && (
          <section className="landing-continue" aria-label="Continue building">
            <div className="landing-section-heading"><div><p className="landing-section-label">Your workspace</p><h2>Continue building</h2><p>Pick up where you left off.</p></div><Link className="button" href="/games">All your games →</Link></div>
            <GameCards games={[...mine].sort((a,b)=>(recent[b.id]??0)-(recent[a.id]??0)||b.createdAt-a.createdAt).slice(0, 4)} mine />
          </section>
        )}

        <section className="community-landing-link" aria-label="Multiplayer community">
          <div><p className="landing-section-label">Play together</p><h2>Find a world with people in it.</h2><p>Live public player counts, persistent parties, creator updates and weekly community events.</p></div>
          <Link href="/discover" className="button primary">Open community hub →</Link>
        </section>
        <Building />
        <LandingShowcase game={featured} />
        <LandingStarters />

        <section id="worlds" className="landing-worlds" aria-labelledby="worlds-heading">
          <div className="landing-section-heading">
            <div>
              <p className="landing-section-label">Explore the community</p>
              <h2 id="worlds-heading">Published worlds</h2>
              <p>Discover playable games from other creators. Find your next adventure, then imagine your own.</p>
            </div>
            <Link className="button" href="/create">Make your own world →</Link>
          </div>
          <div className="landing-discovery-controls">
          <div className="landing-search-row">
            <div className="landing-search">
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5" strokeLinecap="round"/></svg>
              <input type="search" value={q} maxLength={100} placeholder="Search worlds" aria-label="Search worlds" onChange={(e) => updateFilters({q:e.target.value},true)} />
            </div>
            <div className="landing-sort" role="group" aria-label="Sort worlds">
              {([['new', 'Newest'], ['top', 'Most liked'], ['playing', 'Playing now']] as const).map(([key, label]) => (
                <button key={key} aria-pressed={sort === key} onClick={() => updateFilters({sort:key})}>{label}</button>
              ))}
            </div>
          </div>
          <div className="find discovery-filters">
            <select aria-label="Game origin" value={filter.origin} onChange={e=>updateFilters({origin:e.target.value as DiscoverFilter['origin']})}><option value="all">Originals and remixes</option><option value="original">Originals</option><option value="remix">Remixes</option></select>
            <select aria-label="Room capacity" value={filter.capacity} onChange={e=>updateFilters({capacity:e.target.value as DiscoverFilter['capacity']})}><option value="all">All room sizes</option><option value="small">Up to 4 per room</option><option value="large">5+ per room</option><option value="unknown">Capacity not specified</option></select>
            <select aria-label="Genre" value={filter.genre} onChange={e=>updateFilters({genre:e.target.value as DiscoverFilter['genre']})}><option value="all">All genres</option>{Object.entries(genres).map(([v,label])=><option value={v} key={v}>{label}</option>)}<option value="unknown">Not specified</option></select>
            <select aria-label="Game mode" value={filter.mode} onChange={e=>updateFilters({mode:e.target.value as DiscoverFilter['mode']})}><option value="all">All modes</option>{Object.entries(modes).map(([v,label])=><option value={v} key={v}>{label}</option>)}<option value="unknown">Not specified</option></select>
            <select aria-label="Presentation style" value={filter.style} onChange={e=>updateFilters({style:e.target.value as DiscoverFilter['style']})}><option value="all">All styles</option>{Object.entries(styles).map(([v,label])=><option value={v} key={v}>{label}</option>)}<option value="unknown">Not specified</option></select>
            <button className="quiet" onClick={resetFilters}>Reset filters</button>
          </div>
          </div>
          <p className="landing-results-status" role="status">{searchError ? 'Published worlds unavailable.' : worlds===null?'Loading published worlds…':`${worlds.length} ${worlds.length===1?'world':'worlds'} in these results`} · Categories are creator-declared.</p>
          {quiet && <p className="landing-quiet">{narrowed ? 'Nobody is playing these right now. These are the most liked matches.' : 'Nobody is playing right now. These are the most liked worlds.'}</p>}
          {searchError ? <div className="landing-empty"><h3>Could not load worlds</h3><p>{searchError}</p><button onClick={()=>setRetry(n=>n+1)}>Try again</button></div>
            : worlds===null ? <div className="landing-skeletons" aria-hidden="true">{[0,1,2].map(i=><div key={i} className="landing-skeleton"/>)}</div>
            : worlds.length===0 ? <div className="landing-empty">
              {narrowed ? <><h3>No worlds match these filters.</h3><p>Try another genre, search term, or clear the filters.</p><button onClick={resetFilters}>Clear filters</button></> : <><h3>No published worlds found.</h3><p>Yours could be the first.</p><Link href="/create" className="button primary">Create a world</Link></>}
            </div> : <GameCards games={worlds}/>}
        </section>

        <LandingStory />
      </div>
      <LandingFooter />
    </>
  );
  if (room) return (
    <Suspense fallback={<main className="desk" aria-busy="true" />}>
      <DeskRoom games={top} onSit={sit} onFail={() => setRoom(false)}><div className="discover landing">{site}</div></DeskRoom>
    </Suspense>
  );
  return (
    <main className="discover landing">
      {undoBar}
      {site}
      {canDraw() && <button type="button" className="desk-back" onClick={stand}>Back to the room</button>}
    </main>
  );
}
