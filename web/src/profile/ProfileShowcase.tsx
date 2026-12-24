import { useEffect, useId, useRef, useState } from 'react';
import { socialRequest } from '../api.ts';
import { auth } from '../auth.ts';
import { art, count } from '../GameCards.tsx';
import { Link } from '../router.tsx';
import type { ProfileShowcasePayload, ShowcaseCard } from '../../../sdk/profile-showcase.ts';
import './profile-showcase.css';

function GameTile({ game }: { game: ShowcaseCard }) {
  return <Link className="profile-game-tile" href={game.href}>
    <div className="profile-game-art" style={art(game.id)}>
      {game.image && <img src={game.image} alt="" loading="lazy" />}
      <span className="profile-game-play">Play game <span aria-hidden="true">↗</span></span>
    </div>
    <div className="profile-game-body">
      <strong>{game.title}</strong>
      {game.blurb && <p>{game.blurb}</p>}
      <small>{count(game.plays, 'play')} · {count(game.likes, 'like')}</small>
    </div>
  </Link>;
}

/** Both public and owner profile pages use the same safe game-card projection.
 * The owner additionally edits the ordered pins and sees private projects. */
export function ProfileShowcase({ id, editable }: { id: string; editable: boolean }) {
  const { user } = auth.use();
  const key = `${editable ? 'own' : 'public'}:${id}:${user?.id ?? ''}`;
  const pickerId = useId();
  const scope = useRef(key); scope.current = key;
  const [loaded, setLoaded] = useState<{ key: string; data: ProfileShowcasePayload } | null>(null);
  const [pins, setPins] = useState<string[]>([]);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [visibleCount, setVisibleCount] = useState(12);
  const [reload, setReload] = useState(0);
  const data = loaded?.key === key ? loaded.data : null;
  useEffect(() => {
    let gone = false;
    setLoaded(null); setError(''); setNotice(''); setBusy(false); setPick(''); setPins([]); setVisibleCount(12);
    if (editable && user?.id !== id) { setError('Sign in to manage your own showcase.'); return; }
    const endpoint = editable ? 'profiles/me/showcase' : `profiles/player/showcase?code=${encodeURIComponent(id)}`;
    void socialRequest<ProfileShowcasePayload>(endpoint).then(result => {
      if (gone || scope.current !== key) return;
      setLoaded({ key, data: result }); setPins(result.pinned.map(g => g.id));
    }, e => { if (!gone && scope.current === key) setError(e instanceof Error ? e.message : String(e)); });
    return () => { gone = true; };
  }, [key, id, editable, reload, user?.id]);
  const save = async () => {
    if (!editable || busy || !data) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await socialRequest<ProfileShowcasePayload>('profiles/me/showcase', { pins }, 'PUT');
      if (scope.current !== key) return;
      setLoaded({ key, data: result }); setPins(result.pinned.map(g => g.id)); setPick(''); setNotice('Showcase saved.');
    } catch (e) { if (scope.current === key) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (scope.current === key) setBusy(false); }
  };
  const changePins = (next: string[]) => { setPins(next); setError(''); setNotice(''); };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= pins.length || busy) return;
    const next = [...pins]; [next[from], next[to]] = [next[to]!, next[from]!]; changePins(next);
  };
  if (!data) return <section className="profile-showcase" aria-label="Game showcase">
    <header><p className="profile-showcase-kicker">Worlds</p><h2>Game showcase</h2></header>
    {error ? <p role="alert">{error} <button onClick={() => setReload(n => n + 1)}>Try again</button></p> : <p role="status" className="muted">Loading published games…</p>}
  </section>;
  const byId = new Map(data.games.map(g => [g.id, g]));
  const selected = (editable ? pins : data.pinned.map(g => g.id)).flatMap(gameId => { const game = byId.get(gameId); return game ? [game] : []; });
  const others = data.games.filter(g => !selected.some(s => s.id === g.id));
  const candidates = data.games.filter(g => !pins.includes(g.id));
  const unsaved = JSON.stringify(pins) !== JSON.stringify(data.pinned.map(g => g.id));
  return <section className="profile-showcase" aria-label="Game showcase">
    <header className="profile-showcase-head"><div><p className="profile-showcase-kicker">Worlds</p><h2>Game showcase</h2><p>Games published and publicly listed by this creator.</p></div>
      {editable && <Link className="button quiet" href="/games">Manage games</Link>}
    </header>
    <div className="profile-showcase-pins">
      <div className="profile-showcase-subhead"><h3>Pinned games</h3>{editable && <span>{pins.length}/{data.maxPins}</span>}</div>
      {editable && <div className="profile-showcase-edit">
        <p className="muted">Choose up to {data.maxPins} publicly listed games. Reorder them and save to change your shelf. Drafts and unlisted games cannot be pinned.</p>
        <div className="profile-showcase-picker">
          <label htmlFor={pickerId}>Select a game to pin</label>
          <select id={pickerId} value={pick} onChange={e => setPick(e.target.value)} disabled={busy || pins.length >= data.maxPins || candidates.length === 0}>
            <option value="">Choose a published game…</option>
            {candidates.map(game => <option key={game.id} value={game.id}>{game.title}</option>)}
          </select>
          <button type="button" disabled={busy || !pick || !candidates.some(g => g.id === pick) || pins.length >= data.maxPins} onClick={() => { changePins([...pins, pick]); setPick(''); }}>Pin game</button>
        </div>
        <div className="profile-showcase-save"><button type="button" className="primary" disabled={busy || !unsaved} onClick={() => void save()}>{busy ? 'Saving…' : 'Save showcase'}</button>
          <button type="button" className="quiet" disabled={busy} onClick={() => setReload(n => n + 1)}>Refresh games</button>
          {unsaved && <small className="muted">Unsaved changes</small>}
        </div>
        {error && <p className="profile-showcase-error" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </div>}
      {selected.length ? <div className="profile-game-grid">{selected.map((game, i) => <article className="profile-pinned-game" key={game.id}>
        <GameTile game={game} />
        {editable && <div className="profile-pin-controls" aria-label={`Reorder ${game.title}`}>
          <button type="button" aria-label={`Move ${game.title} up`} disabled={busy || i === 0} onClick={() => move(i, i - 1)}>↑</button>
          <button type="button" aria-label={`Move ${game.title} down`} disabled={busy || i === selected.length - 1} onClick={() => move(i, i + 1)}>↓</button>
          <button type="button" aria-label={`Unpin ${game.title}`} disabled={busy} onClick={() => changePins(pins.filter(p => p !== game.id))}>Remove</button>
        </div>}
      </article>)}</div> : <p className="profile-showcase-empty">{editable ? 'No pins yet. Pick your favorite published games above.' : 'No pinned games yet.'}</p>}
    </div>
    <div className="profile-showcase-games"><div className="profile-showcase-subhead"><h3>{selected.length ? 'Other published games' : 'Published games'}</h3><span>{others.length}</span></div>
      {others.length ? <><div className="profile-game-grid">{others.slice(0, visibleCount).map(game => <GameTile key={game.id} game={game} />)}</div>
        {others.length > visibleCount && <button type="button" className="quiet profile-showcase-more" onClick={() => setVisibleCount(n => n + 12)}>Show more games</button>}</> : <p className="profile-showcase-empty">{selected.length ? 'All listed games are pinned.' : 'No publicly listed games yet.'}</p>}
    </div>
    {editable && !!data.otherProjects?.length && <div className="profile-showcase-projects"><div className="profile-showcase-subhead"><h3>Private projects</h3><span>Only you</span></div>
      <ul>{data.otherProjects.map(project => <li key={project.id}><Link href={project.href}>{project.title}</Link><span>{project.state === 'draft' ? 'Unpublished' : 'Unlisted'}</span></li>)}</ul></div>}
  </section>;
}
