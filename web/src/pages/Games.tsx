// Your projects: search, sort, grid or list.
import { useEffect, useState } from 'react';
import { api, type Game } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { GameCards } from '../GameCards.tsx';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { defaultView, filterProjects, projectStatus, readRecent, readView, uniqueProjects, writeView, type ViewPreferences } from '../creator-state.ts';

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
    <main className="page creator-dashboard">
      <div className="heading dashboard-heading">
        <div><p className="eyebrow">Creator workspace</p><h1>Projects</h1><p className="muted">Keep building your games, or open a project you share with others.</p></div>
        <Link className="button primary large" href="/create">+ New game</Link>
      </div>
      {error && <Notice bad>{error} <button onClick={() => setRetry(n=>n+1)}>Retry</button></Notice>}
      {!restoring && !user ? (
        <div className="empty">
          <p>Sign in to see the games you have made.</p>
          <button className="primary" onClick={() => void requireUser().catch((e) => { if (!(e instanceof Cancelled)) setError(e.message); })}>Sign in</button>
        </div>
      ) : !games ? (
        !error && <p className="muted">Loading your games…</p>
      ) : !games.length ? (
        <div className="empty">
          <p>No games yet. Describe one and Genie will start it.</p>
          <Link className="button primary" href="/create">Create your first game</Link>
        </div>
      ) : (
        <>
          <div className="project-overview" aria-label="Project overview">
            <div><small>Owned</small><strong>{games.filter(g=>g.ownerId===owner).length}</strong></div>
            <div><small>Shared with you</small><strong>{games.filter(g=>g.ownerId!==owner).length}</strong></div>
            <div><small>Drafts / changes</small><strong>{games.filter(g=>['draft','changes'].includes(projectStatus(g))).length}</strong></div>
            <div><small>Live games</small><strong>{games.filter(g=>g.live!==null).length}</strong></div>
          </div>
          {last && <section className="project-continue"><div><p className="eyebrow">Last opened on this browser</p><h2>{last.title}</h2><p className="muted">Pick up where you left off.</p></div><Link className="button primary" href={`/g/${last.id}`}>Resume project</Link></section>}
          <div className="find">
            <input type="search" maxLength={100} value={view.q} placeholder="Search your projects" aria-label="Search your projects" onChange={(e) => update({q:e.target.value})} />
            <select aria-label="Project access" value={view.scope} onChange={e=>update({scope:e.target.value as ViewPreferences['scope']})}>
              <option value="all">Owned & shared</option><option value="owned">Owned by me</option><option value="shared">Shared with me</option>
            </select>
            <select aria-label="Show" value={view.show} onChange={(e) => update({show:e.target.value as ViewPreferences['show']})}>
              <option value="all">All games</option>
              <option value="published">Published</option>
              <option value="draft">Drafts</option>
              <option value="changes">Unpublished changes</option>
              <option value="unlisted">Unlisted</option>
            </select>
            <select aria-label="Sort" value={view.sort} onChange={(e) => update({sort:e.target.value as ViewPreferences['sort']})}>
              <option value="recent">Recently opened</option>
              <option value="newest">Newest</option>
              <option value="name">Name</option>
              <option value="plays">Most played</option>
            </select>
            <span className="spacer" />
            <button aria-pressed={!view.list} onClick={() => update({list:false})}>Grid</button>
            <button aria-pressed={view.list} onClick={() => update({list:true})}>List</button>
            <button className="quiet" onClick={() => update(defaultView)}>Reset filters</button>
          </div>
          <p className="muted" aria-live="polite">{shown.length} of {games.length} projects</p>
          {shown.length ? <GameCards games={shown} mine list={view.list} projectOwner={owner} actions /> : <p className="empty">No projects match these filters.</p>}
        </>
      )}
    </main>
  );
}
