// Your projects: search, sort, grid or list.
import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type DeletedGame, type Game } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { art, coverUrl, GameCards } from '../GameCards.tsx';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { defaultView, filterProjects, justDeleted, projectStatus, projectStatusLabel, readRecent, readView, uniqueProjects, writeView, type ViewPreferences } from '../creator-state.ts';
import '../sitewide-create-games.css';

type Binned = DeletedGame & { busy?: boolean; why?: string };
/** The deleted games of one account, and what came of the last attempt to bring one back. */
type Trash = { user: string; rows: Binned[]; all?: boolean; note?: { text: string; open?: string } };

function deletedWhen(at: number, now = new Date()) {
  const then = new Date(at), day = then.toDateString();
  if (day === now.toDateString()) return 'today';
  if (day === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return 'yesterday';
  return `on ${then.toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })}`;
}

function RecentlyDeleted({ rows, all, onAll, onRestore }: { rows: Binned[]; all?: boolean; onAll: () => void; onRestore: (row: Binned) => void }) {
  const list = useRef<HTMLUListElement>(null);
  // the pressed button goes away: carry on at the first row it brought out
  const opened = useRef(false);
  useEffect(() => { if (all && opened.current) list.current?.querySelectorAll('button')[3]?.focus(); }, [all]);
  // a disabled button lets go of the keyboard: hand it back with the reason
  const busy = useRef('');
  useEffect(() => {
    const row = rows.find((r) => r.id === busy.current);
    if (!row?.why || row.busy) return;
    busy.current = '';
    if (document.activeElement === document.body) list.current?.querySelector<HTMLButtonElement>(`[data-id="${row.id}"]`)?.focus();
  }, [rows]);
  if (!rows.length) return null;
  return (
    <section className="sitewide-deleted" aria-labelledby="sitewide-deleted-heading">
      <h2 id="sitewide-deleted-heading">Recently deleted</h2>
      <ul ref={list}>
        {(all ? rows : rows.slice(0, 3)).map((row) => (
          <li key={row.id}>
            <div>
              <strong id={`deleted-${row.id}`}>{row.title}</strong>
              <small>Deleted {deletedWhen(row.deletedAt)}{row.published && ' · It was published'}</small>
            </div>
            <button data-id={row.id} disabled={row.busy} aria-describedby={`deleted-${row.id}`} onClick={() => { busy.current = row.id; onRestore(row); }}>{row.busy ? 'Bringing it back…' : 'Bring it back'}</button>
            {row.why && <p role="alert">{row.why}</p>}
          </li>
        ))}
      </ul>
      {!all && rows.length > 3 && <button className="quiet" onClick={() => { opened.current = true; onAll(); }}>Show all</button>}
    </section>
  );
}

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
  const [trash, setTrash] = useState<Trash | null>(null);
  const bin = trash && trash.user === owner ? trash : null;
  const said = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (bin?.note) (said.current?.querySelector('a') ?? said.current)?.focus(); }, [bin?.note]);
  const restore = (row: Binned) => {
    const asked = owner!;
    // a reply for an account that has since been left changes nothing
    const change = (next: (t: Trash) => Trash) => setTrash((t) => t?.user === asked ? next(t) : t);
    const patch = (p: Partial<Binned>) => change((t) => ({ ...t, rows: t.rows.map((r) => r.id === row.id ? { ...r, ...p } : r) }));
    const leave = (note: Trash['note']) => {
      if (justDeleted.current?.id === row.id) justDeleted.current = null; // the front page must not offer it again
      change((t) => ({ ...t, rows: t.rows.filter((r) => r.id !== row.id), note }));
    };
    patch({ busy: true, why: undefined });
    api.restore(row.id).then((g) => {
      setResult((r) => r?.user === asked ? { ...r, games: [g, ...r.games.filter((x) => x.id !== g.id)] } : r);
      leave({ text: `${g.title} is back.${g.live !== null ? ' Players can open it again.' : ''}`, open: g.id });
    }, (e) => {
      if (e instanceof ApiError && e.status === 404) leave({ text: `${row.title} can no longer be brought back.` });
      else patch({ busy: false, why: e instanceof Error ? e.message : String(e) });
    });
  };
  const showAll = () => setTrash((t) => t && { ...t, all: true });
  const update = (next: Partial<ViewPreferences>) => {
    const value = { ...view, ...next };
    setPreferred({user:owner,view:value});
    if (owner) writeView(owner,value);
  };

  useEffect(() => { document.title = 'Projects · BUIDL'; }, []);
  useEffect(() => {
    if (restoring) return;
    setResult(null); setTrash(null); setError('');
    let stale = false;
    if (owner) Promise.allSettled([api.games(true),api.building(),api.deleted()]).then(([owned,shared,deleted]) => {
      if (stale) return;
      // only an extra: without it the page is as it always was
      setTrash({user:owner,rows:deleted.status === 'fulfilled' ? deleted.value : []});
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
      <p className="sitewide-deleted-said" role="status" tabIndex={-1} ref={said}>{bin?.note && <>{bin.note.text}{bin.note.open && <> <Link href={`/g/${bin.note.open}`}>Open it</Link></>}</>}</p>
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
          <h2>Start your first project</h2><p>{bin?.rows.length || bin?.note ? 'You have no games right now.' : 'No games yet.'} Start in the open field, build manually, or use Genie when available.</p>
          {bin && <RecentlyDeleted key={bin.user} rows={bin.rows} all={bin.all} onAll={showAll} onRestore={restore} />}
          <div className="sitewide-first-project-actions"><Link className="button primary" href="/create?mode=manual">Start in the open field</Link><Link className="button" href="/create?mode=prompt">Describe your own game</Link></div><p className="muted">Starting from an existing world does not make an AI request.</p>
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
          {bin && <RecentlyDeleted key={bin.user} rows={bin.rows} all={bin.all} onAll={showAll} onRestore={restore} />}
        </>
      )}
    </main>
  );
}
