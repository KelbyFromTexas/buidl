import { useEffect, useState } from 'react';
import { api, type Game, type Template } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { Link, navigate } from '../router.tsx';
import { Lamp, Notice } from '../ui.tsx';

/** A stable pair of hues per game, standing in for a thumbnail. */
function art(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { background: `radial-gradient(circle at 30% 80%, hsl(${h} 70% 48%), transparent 60%), radial-gradient(circle at 80% 20%, hsl(${(h + 90) % 360} 60% 38%), #17122a 70%)` };
}

function Games({ games, mine }: { games: Game[]; mine?: boolean }) {
  return (
    <div className="grid">
      {games.map((g) => (
        <Link key={g.id} className="card" href={mine ? `/g/${g.id}` : `/p/${g.id}`}>
          <div className="art" style={art(g.id)} />
          <h3>{g.title}</h3>
          <small>
            {mine ? (g.live === null ? 'Draft only' : 'Published') : g.remixOf ? 'Remix' : 'Original'}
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'Genie: wish your game into being';
    api.templates().then(setTemplates, fail);
    api.games().then(setPublished, fail);
  }, []);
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
      <section>
        <h2>Published worlds</h2>
        {published?.length === 0 && <p className="muted">Nothing is published yet. Yours could be first.</p>}
        {published && <Games games={published} />}
      </section>
    </main>
  );
}
