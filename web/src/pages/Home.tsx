// Discover: the front door. Featured world, ways to start, and everything published.
import { useEffect, useState } from 'react';
import { api, playPath, type Game, type Template } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { Building } from '../Builders.tsx';
import { art, count, coverUrl, GameCards } from '../GameCards.tsx';
import { Link, navigate } from '../router.tsx';
import { Notice } from '../ui.tsx';

/** The game deleted a moment ago, so this page can offer it back. */
export const justDeleted: { current: { id: string; title: string } | null } = { current: null };

/** Cover art for the starting points; anything else gets a generated gradient. */
export const TEMPLATE_ART: Record<string, string> = { blank: '/art/skyship.webp', colossus: '/art/maker.webp', field: '/art/isles.webp' };

export function Home() {
  const { user, restoring } = auth.use();
  const userId = user?.id;
  const [templates, setTemplates] = useState<Template[]>([]);
  const [top, setTop] = useState<Game[]>([]);
  const [published, setPublished] = useState<Game[] | null>(null);
  const [mine, setMine] = useState<Game[]>([]);
  const [deleted, setDeleted] = useState(justDeleted.current);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('new');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'BUIDL: imagination is the only requirement';
    api.templates().then(setTemplates, fail);
    api.discover('', 'top').then(setTop, fail);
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
      const game = await api.create(`My ${template.title}`, template.name);
      navigate(`/g/${game.id}`);
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };

  // Only a game with real art is featured; until there is one, the hero is the brand's own.
  const featured = top.find((g) => coverUrl(g));
  return (
    <main className="discover">
      <section className={`hero${featured ? ' featured' : ''}`}>
        <img src={featured ? coverUrl(featured)! : '/art/hero.webp'} alt={featured ? '' : 'BUIDL: floating islands and a maker holding a glowing cube'} />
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
            <GameCards games={mine.slice(0, 4)} mine />
          </section>
        )}

        <Building />

        <section id="worlds">
          <div className="heading">
            <h2>Published worlds</h2>
            <div className="find">
              <input type="search" value={q} maxLength={100} placeholder="Search worlds" aria-label="Search worlds" onChange={(e) => setQ(e.target.value)} />
              {[['new', 'Newest'], ['top', 'Most liked']].map(([key, label]) => (
                <button key={key} aria-pressed={sort === key} onClick={() => setSort(key!)}>{label}</button>
              ))}
            </div>
          </div>
          {published?.length === 0 && <p className="empty">{q ? 'No world matches that.' : 'Nothing is published yet. Yours could be the first.'}</p>}
          {published && <GameCards games={published} />}
        </section>

        <section>
          <div className="heading"><h2>Start from a world</h2><Link href="/create">Describe your own</Link></div>
          <div className="templates">
            {templates.map((t) => (
              <button key={t.name} className="card template" disabled={busy} onClick={() => create(t)}>
                <div className="art" style={art(t.name)}>{TEMPLATE_ART[t.name] && <img src={TEMPLATE_ART[t.name]} alt="" loading="lazy" />}</div>
                <h3>{t.title}</h3>
                <small>{t.blurb}</small>
              </button>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
