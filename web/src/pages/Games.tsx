// Your projects: search, sort, grid or list.
import { useEffect, useState } from 'react';
import { api, type Game } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { art, coverUrl, GameCards } from '../GameCards.tsx';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { defaultView, filterProjects, projectStatus, projectStatusLabel, readRecent, readView, uniqueProjects, writeView, type ViewPreferences } from '../creator-state.ts';
import '../sitewide-create-games.css';

export function Games() {
  const { user, restoring } = auth.use();
  const owner = user?.id;
  const [result, setResult] = useState<{user: string; games: Game[]} | null>(null);
  const [preferred, setPreferred] = useState<{user?: string; view: ViewPreferences}>(() => ({user: owner, view: owner ? readView(owner) : defaultView}));
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const view = preferred.user === owner ? preferred.view : owner ? readView(owner) : defaultView;
  const games = result?.user === owner ? result?.games ?? null : null;
  const recent = owner ? readRecent(owner) : {};
  const update = (next: Partial<ViewPreferences>) => {
    const value = { ...view, ...next };
    setPreferred({user:owner,view:value});
    if (owner) writeView(owner,value);
  };

  useEffect(() => { document.title = 'Projects · BUIDL'; }, []);
  useEffect(() => {
    if (restoring) return;
    setResult(null); setError('');
    let stale = false;
    if (owner) Promise.allSettled([api.games(true),api.building()]).then(([owned,shared]) => {
      if (stale) return;
      if (owned.status === 'rejected' && shared.status === 'rejected') { setError('Projects could not be loaded.'); return; }
      setResult({user:owner,games:uniqueProjects(owned.status === 'fulfilled' ? owned.value : [],shared.status==='fulfilled' ? shared.value : [])});
      if (owned.status === 'rejected' || shared.status === 'rejected') setError('Some projects could not be loaded.');
    });
    return () => { stale = true; };
  }, [owner, restoring,retry]);

  const shown = games && owner ? filterProjects(games,owner,view,recent) : [];
  const last = games?.filter(g => recent[g.id]).sort((a,b)=>recent[b.id]-recent[a.id])[0];

  return (
    <main className="page creator-dashboard sitewide-games">
      <div className="heading dashboard-heading sitewide-creator-head">
        <div className="sitewide-creator-heading"><p className="sitewide-creator-kicker">Creator workspace <span aria-hidden="true">/</span> Project library</p><h1>Projects</h1><p className="muted">Keep building your games, or open a project you share with others.</p></div>
        <Link className="button primary large sitewide-new-game" href="/create">+ New game <span aria-hidden="true">↗</span></Link>
      </div>
      {error && <Notice bad>{error} <button onClick={() => setRetry(n=>n+1)}>Retry</button></Notice>}
      {!restoring && !user ? (
        <div className="empty sitewide-project-empty">
          <span className="sitewide-empty-icon" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="1.4"><rect x="8" y="7" width="24" height="26" rx="3"/><path d="M14 15h12M14 21h12M14 27h7"/></svg></span>
          <h2>Your creator workspace</h2><p>Sign in to see the games you have made.</p>
          <button className="primary" onClick={() => void requireUser().catch((e) => { if (!(e instanceof Cancelled)) setError(e.message); })}>Sign in</button>
        </div>
      ) : !games ? (
        !error && <div className="sitewide-project-loading" aria-busy="true"><p className="muted" role="status">Loading your games…</p><div className="sitewide-project-skeleton" aria-hidden="true"><span/><span/><span/></div></div>
      ) : !games.length ? (
        <div className="empty sitewide-project-empty">
          <span className="sitewide-empty-icon" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="m20 5 14 8v14l-14 8L6 27V13Z"/><path d="m6 13 14 8 14-8M20 21v14M20 11v6M17 14h6"/></svg></span>
          <h2>Start your first project</h2><p>No games yet. Start from a playable world, build manually, or use Genie when available.</p>
          <div className="sitewide-first-project-actions"><Link className="button primary" href="/create?mode=template">Start from a playable world</Link><Link className="button" href="/create?mode=prompt">Describe your own game</Link></div><p className="muted">Starting from an existing world does not make an AI request.</p>
        </div>
      ) : (
        <>
          <div className="project-overview" aria-label="Project overview">
            <div><small>Owned</small><strong>{games.filter(g=>g.ownerId===owner).length}</strong><span>Your projects</span></div>
            <div><small>Shared with you</small><strong>{games.filter(g=>g.ownerId!==owner).length}</strong><span>Collaborations</span></div>
            <div><small>Drafts / changes</small><strong>{games.filter(g=>['draft','changes'].includes(projectStatus(g))).length}</strong><span>Unpublished work</span></div>
            <div><small>Live games</small><strong>{games.filter(g=>g.live!==null).length}</strong><span>Published versions</span></div>
          </div>
          {last && <section className="project-continue"><div className="sitewide-resume-cover art" style={art(last.id)}>{coverUrl(last)&&<img src={coverUrl(last)!} alt="" loading="lazy" />}</div><div className="sitewide-resume-copy"><p className="eyebrow">Last opened on this browser</p><h2>{last.title}</h2><p className="muted">Pick up where you left off. <strong className={`tag is-${projectStatus(last)}`}>{projectStatusLabel[projectStatus(last)]}</strong></p></div><Link className="button primary" href={`/g/${last.id}`}>Resume project <span aria-hidden="true">↗</span></Link></section>}
          <section className="sitewide-project-library" aria-label="Project library">
          <div className="sitewide-library-heading"><div><p className="sitewide-creator-kicker">Library <span aria-hidden="true">/</span> Your work</p><h2>All projects</h2></div><p className="muted" aria-live="polite">{shown.length} of {games.length} projects</p></div>
          <div className="find sitewide-project-filters">
            <label className="sitewide-filter-search"><span>Search</span><input type="search" maxLength={100} value={view.q} placeholder="Search your projects" aria-label="Search your projects" onChange={(e) => update({q:e.target.value})} /></label>
            <label><span>Access</span><select aria-label="Project access" value={view.scope} onChange={e=>update({scope:e.target.value as ViewPreferences['scope']})}>
              <option value="all">Owned & shared</option><option value="owned">Owned by me</option><option value="shared">Shared with me</option>
            </select></label>
            <label><span>Status</span><select aria-label="Show" value={view.show} onChange={(e) => update({show:e.target.value as ViewPreferences['show']})}>
              <option value="all">All games</option>
              <option value="published">Published</option>
              <option value="draft">Drafts</option>
              <option value="changes">Unpublished changes</option>
              <option value="unlisted">Unlisted</option>
            </select></label>
            <label><span>Sort</span><select aria-label="Sort" value={view.sort} onChange={(e) => update({sort:e.target.value as ViewPreferences['sort']})}>
              <option value="recent">Recently opened</option>
              <option value="newest">Newest</option>
              <option value="name">Name</option>
              <option value="plays">Most played</option>
            </select></label>
            <div className="sitewide-view-actions"><span className="sitewide-filter-caption">View</span><div><button aria-pressed={!view.list} onClick={() => update({list:false})}><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx=".5"/><rect x="9" y="2" width="5" height="5" rx=".5"/><rect x="2" y="9" width="5" height="5" rx=".5"/><rect x="9" y="9" width="5" height="5" rx=".5"/></svg>Grid</button>
            <button aria-pressed={view.list} onClick={() => update({list:true})}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3h10M3 8h10M3 13h10"/></svg>List</button></div></div>
            <button className="quiet sitewide-reset-filters" onClick={() => update(defaultView)}>Reset filters</button>
          </div>
          {shown.length ? <GameCards games={shown} mine list={view.list} projectOwner={owner} actions /> : <p className="empty">No projects match these filters.</p>}
          </section>
        </>
      )}
    </main>
  );
}
