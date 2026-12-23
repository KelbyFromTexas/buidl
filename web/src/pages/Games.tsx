// Your projects: search, sort, grid or list.
import { useEffect, useState } from 'react';
import { api, type Game } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { GameCards } from '../GameCards.tsx';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';

const SORTS = {
  newest: (a: Game, b: Game) => b.createdAt - a.createdAt,
  name: (a: Game, b: Game) => a.title.localeCompare(b.title),
  plays: (a: Game, b: Game) => (b.plays ?? 0) - (a.plays ?? 0),
};

export function Games() {
  const { user, restoring } = auth.use();
  const [games, setGames] = useState<Game[] | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<keyof typeof SORTS>('newest');
  const [show, setShow] = useState('all');
  const [list, setList] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { document.title = 'My Games · BUIDL'; }, []);
  useEffect(() => {
    if (restoring) return;
    setGames(null);
    if (user) api.games(true).then(setGames, (e) => setError(e.message));
  }, [user?.id, restoring]);

  const shown = games
    ?.filter((g) => g.title.toLowerCase().includes(q.trim().toLowerCase()))
    .filter((g) => show === 'all' || (show === 'live') === (g.live !== null))
    .sort(SORTS[sort]);

  return (
    <main className="page">
      <div className="heading">
        <h1>My Games</h1>
        <Link className="button primary" href="/create">New game</Link>
      </div>
      {error && <Notice bad>{error}</Notice>}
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
          <div className="find">
            <input type="search" value={q} placeholder="Search your games" aria-label="Search your games" onChange={(e) => setQ(e.target.value)} />
            <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}>
              <option value="all">All games</option>
              <option value="live">Published</option>
              <option value="draft">Drafts</option>
            </select>
            <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as keyof typeof SORTS)}>
              <option value="newest">Newest</option>
              <option value="name">Name</option>
              <option value="plays">Most played</option>
            </select>
            <span className="spacer" />
            <button aria-pressed={!list} onClick={() => setList(false)}>Grid</button>
            <button aria-pressed={list} onClick={() => setList(true)}>List</button>
          </div>
          {shown!.length ? <GameCards games={shown!} mine list={list} /> : <p className="empty">Nothing matches.</p>}
        </>
      )}
    </main>
  );
}
