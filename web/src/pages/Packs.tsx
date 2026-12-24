import { useEffect, useState, type FormEvent } from 'react';
import { api, type Asset, type Game, type Pack } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { GenreModsCatalog } from '../GenreModsCatalog.tsx';
import '../sitewide-market-dev.css';

export const LICENSES: Record<string, { name: string; means: string; url: string }> = {
  'CC0-1.0': { name: 'Free for anything', means: 'no credit needed', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'CC-BY-4.0': { name: 'Free with credit', means: 'the game names its author', url: 'https://creativecommons.org/licenses/by/4.0/' },
  'CC-BY-NC-4.0': { name: 'Credit, not for sale', means: 'credit, and only in games that make no money', url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
};

/** Things people made and share: assets and add-ons for anybody's game. */
export function Packs({ gameOrigin }: { gameOrigin: string }) {
  const { user, restoring } = auth.use();
  const [q, setQ] = useState('');
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [games, setGames] = useState<Game[]>([]);
  const [into, setInto] = useState('');
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [said, setSaid] = useState<{ text: string; game?: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [searching, setSearching] = useState(true);

  const fail = (e: unknown) => { if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e)); };
  useEffect(() => { document.title = 'Packs · Pump Engine'; }, []);
  useEffect(() => {
    if (restoring) return;
    let gone = false;
    setSearching(true);
    const timer = setTimeout(() => api.packs(q).then(
      (list) => { if (!gone) { setPacks(list); setSearching(false); } },
      (e) => { if (!gone) { fail(e); setSearching(false); } },
    ), q ? 250 : 0);
    return () => { gone = true; clearTimeout(timer); };
  }, [q, restoring, user?.id, revision]);
  useEffect(() => {
    let gone = false;
    setGames([]); setInto('');
    if (user && !restoring) api.games(true).then(list => { if (!gone) setGames(list); }, e => { if (!gone) fail(e); });
    return () => { gone = true; };
  }, [user?.id, restoring]);

  const act = async (action: () => Promise<{ text: string; game?: string }>) => {
    setBusy(true);
    setError('');
    setSaid(null);
    try {
      await requireUser();
      setSaid(await action());
      setRevision((n) => n + 1);
    } catch (e) { fail(e); }
    setBusy(false);
  };
  const get = (p: Pack) => act(async () => {
    const game = p.addons.length && into ? into : undefined;
    const r = await api.getPack(p, game);
    return r.version ? { text: `${p.title} is in your game as version ${r.version}, and in your library.`, game } : { text: `${p.title} is in your library, ready for all your games.` };
  });

  return (
    <main className="home market-page">
      <header className="market-heading">
        <div>
          <p className="market-kicker"><span /> Creator marketplace</p>
          <h1>Packs<span aria-hidden="true">.</span></h1>
          <p className="market-lead">Explore official gameplay packs and community-made models, pictures, sounds and add-ons. Build on proven mechanics in your own games.</p>
        </div>
        <div className="market-heading-callout"><span className="market-overline">BUILD TOGETHER</span><p>Find reusable content or share your own work. Review the licence and requested terms before adding a pack.</p><div className="row wrap"><a href="#built-in-packs">Official gameplay packs ↓</a><a href="#community-packs">Community packs ↓</a></div></div>
      </header>
      <section id="built-in-packs" className="market-built-in-packs" aria-labelledby="official-pack-heading">
        <div className="market-result-heading"><h2 id="official-pack-heading">Built-in gameplay packs</h2><p className="muted">Free with the engine · no library import needed</p></div>
        <GenreModsCatalog standalone packShelf/>
      </section>
      <section id="community-packs" className="market-community-packs" aria-labelledby="community-pack-heading">
      {error && <Notice bad>{error}</Notice>}
      {said && <Notice>{said.text} {said.game && <Link href={`/g/${said.game}`}>Open the game</Link>}</Notice>}
      <div className="row wrap find market-toolbar">
        <label className="market-search"><span>Browse packs</span><input type="search" value={q} maxLength={100} placeholder="Search packs" aria-label="Search packs" onChange={(e) => setQ(e.target.value)} /></label>
        {games.length > 0 && (
          <label className="market-target"><span>Installation destination</span><select value={into} aria-label="Put add-ons in" onChange={(e) => setInto(e.target.value)}>
            <option value="">Only my library</option>
            {games.map((g) => <option key={g.id} value={g.id}>Add to {g.title}</option>)}
          </select></label>
        )}
        <button className="primary market-share-button" aria-expanded={making} aria-controls={making ? 'market-share-form' : undefined} onClick={() => requireUser().then(() => setMaking((m) => !m), fail)}>Share a pack</button>
      </div>
      {making && <MakePack games={games} onDone={(p) => { setMaking(false); setSaid({ text: `${p.title} is shared.` }); setRevision((n) => n + 1); }} />}
      <div className="market-result-heading"><h2 id="community-pack-heading">Community packs</h2><p className="muted" role="status">{searching ? (packs ? 'Updating packs…' : 'Loading packs…') : packs ? `${packs.length} ${packs.length === 1 ? 'pack' : 'packs'} shown` : 'Packs unavailable'}</p></div>
      {!searching && packs?.length === 0 && <div className="market-empty"><span className="market-empty-symbol" aria-hidden="true">◇</span><h3>{q ? 'No matching packs' : 'An open shelf'}</h3><p className="muted">{q ? 'No pack matches that.' : 'Nobody has shared a pack yet. Yours could be first.'}</p>{q && <button onClick={() => setQ('')}>Clear search</button>}</div>}
      {!searching && !packs && error && <div className="market-empty"><h3>Marketplace unavailable</h3><p className="muted">Try again to load the community packs.</p><button onClick={() => setRevision(n => n+1)}>Retry</button></div>}
      {searching && !packs && <div className="market-loading" aria-hidden="true"><div /><div /><div /></div>}
      <div className="grid market-pack-grid" aria-busy={searching}>
        {packs?.map((p) => {
          const picture = p.assets.find((a) => a.kind !== 'sound');
          const count = p.assets.length + p.addons.length;
          return (
            <article key={p.id} className="card pack">
              <div className={`art market-pack-art${picture ? '' : ' market-pack-art-empty'}`}>
                {picture ? <img src={`${gameOrigin}/assets/${picture.id}${picture.kind === 'model' ? '.thumb.png' : ''}`} alt="" loading="lazy" /> : <div className="market-pack-icon" aria-hidden="true"><span>{p.assets.some(a => a.kind === 'sound') ? '♫' : '◇'}</span></div>}
                <small className="market-content-count">{count} {count === 1 ? 'item' : 'items'}</small>
                {!picture && <small className="market-preview-label">No image preview</small>}
              </div>
              <div className="market-pack-body">
                <div className="market-pack-title"><h3>{p.title}</h3>{p.mine && <span className="market-owner-tag">Yours</span>}</div>
                <small className="market-author">by {p.by} · used by {p.gets}</small>
                {p.blurb && <p className="market-description">{p.blurb}</p>}
                <div className="market-pack-includes"><span className="market-overline">Includes</span><small>{[...p.addons.map((a) => a.title), ...p.assets.map((a) => a.name)].join(', ')}</small></div>
              </div>
              <div className="market-pack-terms">
                <span className="market-overline">Licence &amp; terms</span>
                <small><a href={LICENSES[p.license]?.url} target="_blank" rel="noreferrer" title={LICENSES[p.license]?.means}>{LICENSES[p.license]?.name ?? p.license}</a>
                  {p.share > 0 && ` · asks for ${p.share}% of what your game earns`}</small>
              </div>
              <div className="row wrap market-pack-action">
                {p.mine
                  ? <button className="quiet" disabled={busy} title="People who have it keep it" onClick={() => act(async () => { await api.removePack(p.id); return { text: `${p.title} is no longer shared.` }; })}>Stop sharing</button>
                  : <button className="primary" disabled={busy} onClick={() => get(p)}>Get it</button>}
              </div>
            </article>
          );
        })}
      </div>
      </section>
    </main>
  );
}

function MakePack({ games, onDone }: { games: Game[]; onDone(p: Pack): void }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [addons, setAddons] = useState<{ name: string; title: string }[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [blurb, setBlurb] = useState('');
  const [license, setLicense] = useState('CC-BY-4.0');
  const [share, setShare] = useState(0);
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  useEffect(() => {
    api.library().then((l) => setAssets(l.assets), fail);
    api.addons().then(setAddons, fail);
  }, []);
  const toggle = (key: string) => setPicked((old) => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next; });
  const box = (key: string, name: string, kind: string) => (
    <label key={key}><input type="checkbox" checked={picked.has(key)} onChange={() => toggle(key)} /> {name} <small>{kind}</small></label>
  );
  const attempt = async (what: string, action: () => Promise<unknown>) => {
    setBusy(what);
    setError('');
    try { await action(); } catch (e) { fail(e); }
    setBusy('');
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void attempt('Sharing…', async () => onDone(await api.sharePack({
      title, blurb, license, share, rights,
      assets: assets.filter((a) => picked.has(a.id)).map((a) => a.id), addons: addons.filter((a) => picked.has(a.name)).map((a) => a.name),
    })));
  };
  return (
    <form className="makepack market-pack-form" id="market-share-form" onSubmit={submit}>
      <div className="market-form-heading"><p className="market-kicker"><span /> Creator contribution</p><h2>Share a pack</h2><p className="muted">Choose the content, set its terms and confirm you have the right to share it.</p></div>
      {error && <Notice bad>{error}</Notice>}
      <div className="market-form-identity">
        <label>Name<input value={title} maxLength={60} required onChange={(e) => setTitle(e.target.value)} /></label>
        <label>What is it for?<input value={blurb} maxLength={300} onChange={(e) => setBlurb(e.target.value)} /></label>
      </div>
      <fieldset className="market-form-items">
        <legend>What goes in</legend>
        {addons.map((a) => box(a.name, a.title, 'add-on'))}
        {assets.map((a) => box(a.id, a.name, a.kind))}
        {!addons.length && !assets.length && <p className="muted">Your library is empty. Add files in a game&apos;s Assets box, or bring in the add-ons of a game below.</p>}
        {games.length > 0 && (
          <select value="" disabled={!!busy} aria-label="Bring in the add-ons of a game" onChange={(e) => {
            const id = e.target.value;
            void attempt('Testing its add-ons…', async () => {
              const { kept } = await api.keepAddons(id);
              if (!kept.length) throw new Error('None of its add-ons work without that game, so they cannot be shared.');
              setAddons(await api.addons());
            });
          }}>
            <option value="">Bring in the add-ons of a game…</option>
            {games.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
          </select>
        )}
      </fieldset>
      <div className="market-form-terms">
      <label>Licence
        <select value={license} onChange={(e) => setLicense(e.target.value)}>
          {Object.entries(LICENSES).map(([id, l]) => <option key={id} value={id}>{l.name}: {l.means}</option>)}
        </select>
      </label>
      <label>Your share of what a game using it earns, in percent
        <input type="number" min={0} max={30} step={1} value={share} onChange={(e) => setShare(Number(e.target.value))} />
        <small>Written down only. BUIDL does not pay anybody yet.</small>
      </label>
      </div>
      <label className="market-rights"><span><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> I made this, or I am allowed to share it</span></label>
      <div className="market-form-submit"><small className="muted">{picked.size} {picked.size === 1 ? 'item' : 'items'} selected</small><button className="primary" disabled={!!busy || !rights || !picked.size || !title.trim()}>{busy || 'Share it'}</button></div>
    </form>
  );
}
