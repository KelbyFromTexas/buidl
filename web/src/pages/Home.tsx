import { useEffect, useState } from 'react';
import { api, playPath, type Game, type Template } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { Building } from '../Builders.tsx';
import { Link, navigate } from '../router.tsx';
import { Lamp, Notice } from '../ui.tsx';

/** A stable pair of hues per game, standing in for a thumbnail. */
function art(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { background: `radial-gradient(circle at 30% 80%, hsl(${h} 70% 48%), transparent 60%), radial-gradient(circle at 80% 20%, hsl(${(h + 90) % 360} 60% 38%), #17122a 70%)` };
}

/** The game deleted a moment ago, so the home page can offer it back. */
export const justDeleted: { current: { id: string; title: string } | null } = { current: null };

const count = (n = 0, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Games({ games, mine }: { games: Game[]; mine?: boolean }) {
  return (
    <div className="grid">
      {games.map((g) => (
        <Link key={g.id} className="card" href={mine ? `/g/${g.id}` : playPath(g)}>
          <div className="art" style={art(g.id)}>
            {g.live !== null && g.cover && <img src={`/api/games/${g.id}/cover?v=${g.cover}`} alt="" loading="lazy" />}
          </div>
          <h3>{g.title}</h3>
          {g.blurb && <p className="muted">{g.blurb}</p>}
          <small>
            {mine ? (g.live === null ? 'Draft only' : g.unlisted ? 'Unlisted' : 'Published') : g.remixOf ? 'Remix' : 'Original'}
            {g.live !== null && ` · ${count(g.likes, 'like')} · ${count(g.plays, 'play')}`}
          </small>
        </Link>
      ))}
    </div>
  );
}

export function Home() {
  const { user, restoring } = auth.use();
  const userId = user?.id;
  const [templates, setTemplates] = useState<Template[]>([]);
  const [published, setPublished] = useState<Game[] | null>(null);
  const [mine, setMine] = useState<Game[]>([]);
  const [title, setTitle] = useState('');
  const [deleted, setDeleted] = useState(justDeleted.current);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'Genie: wish your game into being';
    api.templates().then(setTemplates, fail);
  }, []);
  // a short wait, so typing does not ask for every letter; a late answer to an old question is dropped
  useEffect(() => {
    let stale = false;
    const timer = setTimeout(() => api.discover(q, sort).then((l) => { if (!stale) setPublished(l); }, fail), q ? 250 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [q, sort]);
  useEffect(() => {
    if (restoring) return;
    if (userId) api.games(true).then(setMine, fail);
    else setMine([]);
  }, [userId, restoring]);

  const create = async (template: Template) => {
    setBusy(true);
    setError('');
    try {
      await requireUser();
      const game = await api.create(title.trim() || `My ${template.title}`, template.name);
      navigate(`/g/${game.id}`);
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };

  return (
    <main className="home">
      <section className="hero">
        <Lamp size={96} />
        <h1>Wish it. Play it.</h1>
        <p>Tell the genie what your 3D game should become. Send friends the link and play it together.</p>
      </section>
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
      <section>
        <h2>Start a new game</h2>
        <input className="title-input" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="Name it (optional)" onKeyDown={(e) => { if (e.key === 'Enter' && !busy && templates[0]) void create(templates[0]); }} />
        <div className="grid">
          {templates.map((t) => (
            <button key={t.name} className="card" disabled={busy} onClick={() => create(t)}>
              <div className="art" style={art(t.name)} />
              <h3>{t.title}</h3>
              <small>{t.blurb}</small>
            </button>
          ))}
        </div>
      </section>
      {mine.length > 0 && (
        <section>
          <h2>Your games</h2>
          <Games games={mine} mine />
        </section>
      )}
      <Building />
      <section>
        <h2>Published worlds</h2>
        <div className="row find">
          <input type="search" value={q} maxLength={100} placeholder="Search worlds" aria-label="Search worlds" onChange={(e) => setQ(e.target.value)} />
          {[['new', 'Newest'], ['top', 'Most liked']].map(([key, label]) => (
            <button key={key} aria-pressed={sort === key} onClick={() => setSort(key!)}>{label}</button>
          ))}
        </div>
        {published?.length === 0 && <p className="muted">{q ? 'No world matches that.' : 'Nothing is published yet. Yours could be first.'}</p>}
        {published && <Games games={published} />}
      </section>
    </main>
  );
}
