// Discover: the front door. Featured world, ways to start, and everything published.
import { useEffect, useState } from 'react';
import { api, playPath, type Game, type Template } from '../api.ts';
import { auth, Cancelled } from '../auth.ts';
import { Building } from '../Builders.tsx';
import { art, count, coverUrl, GameCards } from '../GameCards.tsx';
import { Link, navigate, useSearch } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { discoverFrom, discoverPath, publicWorlds, readRecent, justDeleted, TEMPLATE_ART, type DiscoverFilter } from '../creator-state.ts';
import { genres, modes, styles } from '../../../sdk/discovery.ts';
export { justDeleted, TEMPLATE_ART } from '../creator-state.ts'; // backward-compatible while route consumers migrate

export function Home() {
  const { user, restoring } = auth.use();
  const userId = user?.id;
  const [templates, setTemplates] = useState<Template[]>([]);
  const [top, setTop] = useState<Game[]>([]);
  const [published, setPublished] = useState<Game[] | null>(null);
  const [mine, setMine] = useState<Game[]>([]);
  const [deleted, setDeleted] = useState(justDeleted.current);
  const filter = discoverFrom(useSearch());
  const {q,sort} = filter;
  const updateFilters = (v: Partial<DiscoverFilter>, replace = false) => navigate(discoverPath({...filter,...v}),replace,false);
  const [error, setError] = useState('');

  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'BUIDL: imagination is the only requirement';
    let stale = false;
    api.templates().then(l=>{if(!stale)setTemplates(l);}, e=>{if(!stale)fail(e);});
    api.discover('', 'top').then(l=>{if(!stale)setTop(publicWorlds(l,{origin:'all',capacity:'all'}));}, e=>{if(!stale)fail(e);});
    return () => { stale = true; };
  }, []);
  // a short wait, so typing does not ask for every letter; a late answer to an old question is dropped
  useEffect(() => {
    let stale = false;
    setPublished(null);
    const timer = setTimeout(() => api.discover(q, sort, filter).then((l) => { if (!stale) setPublished(l); }, e=>{if(!stale){setPublished([]);fail(e);}}), q ? 250 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [q, sort,filter.origin,filter.capacity,filter.genre,filter.mode,filter.style]);
  useEffect(() => {
    if (restoring) return;
    let stale = false;
    setMine([]);
    if (userId) api.games(true).then(l=>{if(!stale)setMine(l);},e=>{if(!stale)fail(e);});
    return ()=>{stale=true;};
  }, [userId, restoring]);

  // Only a game with real art is featured; until there is one, the hero is the brand's own.
  const featured = top.find((g) => coverUrl(g));
  const worlds = published === null ? null : publicWorlds(published,filter);
  const recent = userId ? readRecent(userId) : {};
  return (
    <main className="discover">
      <section className={`hero${featured ? ' featured' : ''}`}>
        <img src={featured ? coverUrl(featured)! : '/art/hero.webp'} alt={featured ? '' : 'BUIDL: floating islands and a maker holding a glowing cube'} fetchPriority="high" />
        <div className="hero-copy">
          {featured ? (
            <>
              <p className="eyebrow">Featured world</p>
              <h1>{featured.title}</h1>
              {featured.blurb && <p>{featured.blurb}</p>}
              <p className="muted">{count(featured.likes, 'like')} · {count(featured.plays, 'play')}</p>
              <div className="actions">
                <Link className="button primary large" href={playPath(featured)}>Play now</Link>
                <Link className="button large" href="/create">Start building</Link>
              </div>
            </>
          ) : (
            <>
              <h1>Imagination is the only requirement.</h1>
              <p>Make 3D multiplayer games by saying what you want. Genie builds them, friends join by link.</p>
              <div className="actions">
                <Link className="button primary large" href="/create">Start building</Link>
                <a className="button large" href="#worlds">Explore games</a>
              </div>
            </>
          )}
        </div>
      </section>

      <div className="page">
        {error && <Notice bad>{error}</Notice>}
        {deleted && (
          <Notice>
            Deleted {deleted.title}.{' '}
            <button onClick={() => api.restore(deleted.id).then((g) => {
              justDeleted.current = null;
              setDeleted(null);
              setMine((m) => [g, ...m]);
            }, fail)}>Undo</button>
          </Notice>
        )}

        {mine.length > 0 && (
          <section>
            <div className="heading"><h2>Continue building</h2><Link href="/games">All your games</Link></div>
            <GameCards games={[...mine].sort((a,b)=>(recent[b.id]??0)-(recent[a.id]??0)||b.createdAt-a.createdAt).slice(0, 4)} mine />
          </section>
        )}

        <Building />

        <section id="worlds">
          <div className="heading">
            <h2>Published worlds</h2>
            <div className="find">
              <input type="search" value={q} maxLength={100} placeholder="Search worlds" aria-label="Search worlds" onChange={(e) => updateFilters({q:e.target.value},true)} />
              {[['new', 'Newest'], ['top', 'Most liked']].map(([key, label]) => (
                <button key={key} aria-pressed={sort === key} onClick={() => updateFilters({sort:key==='top'?'top':'new'})}>{label}</button>
              ))}
            </div>
          </div>
          <div className="find discovery-filters">
            <select aria-label="Game origin" value={filter.origin} onChange={e=>updateFilters({origin:e.target.value as DiscoverFilter['origin']})}><option value="all">Originals and remixes</option><option value="original">Originals</option><option value="remix">Remixes</option></select>
            <select aria-label="Room capacity" value={filter.capacity} onChange={e=>updateFilters({capacity:e.target.value as DiscoverFilter['capacity']})}><option value="all">All room sizes</option><option value="small">Up to 4 per room</option><option value="large">5+ per room</option><option value="unknown">Capacity not specified</option></select>
            <select aria-label="Genre" value={filter.genre} onChange={e=>updateFilters({genre:e.target.value as DiscoverFilter['genre']})}><option value="all">All genres</option>{Object.entries(genres).map(([v,label])=><option value={v} key={v}>{label}</option>)}<option value="unknown">Not specified</option></select>
            <select aria-label="Game mode" value={filter.mode} onChange={e=>updateFilters({mode:e.target.value as DiscoverFilter['mode']})}><option value="all">All modes</option>{Object.entries(modes).map(([v,label])=><option value={v} key={v}>{label}</option>)}<option value="unknown">Not specified</option></select>
            <select aria-label="Presentation style" value={filter.style} onChange={e=>updateFilters({style:e.target.value as DiscoverFilter['style']})}><option value="all">All styles</option>{Object.entries(styles).map(([v,label])=><option value={v} key={v}>{label}</option>)}<option value="unknown">Not specified</option></select>
            <button className="quiet" onClick={()=>navigate('/',false,false)}>Reset filters</button>
          </div>
          <p className="muted" role="status">{worlds===null?'Loading published worlds…':`${worlds.length} ${worlds.length===1?'world':'worlds'} in these results`} · Categories are creator-declared.</p>
          {worlds?.length === 0 && <p className="empty">{q || Object.entries(filter).some(([k,v])=>!['q','sort'].includes(k)&&v!=='all') ? 'No worlds match these filters.' : 'No published worlds found. Yours could be the first.'}</p>}
          {worlds && <GameCards games={worlds} />}
        </section>

        <section>
          <div className="heading"><h2>Start from a world</h2><Link href="/create">Describe your own</Link></div>
          <div className="templates">
            {templates.map((t) => (
              <Link key={t.name} className="card template" href={`/create?template=${encodeURIComponent(t.name)}`}>
                <div className="art" style={art(t.name)}>{TEMPLATE_ART[t.name] && <img src={TEMPLATE_ART[t.name]} alt="" loading="lazy" />}</div>
                <h3>{t.title}</h3>
                <small>{t.blurb}</small>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
