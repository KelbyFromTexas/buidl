import { useEffect, useState, type FormEvent } from 'react';
import { api, type Asset, type Game, type Pack } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';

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

  const fail = (e: unknown) => { if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e)); };
  useEffect(() => { document.title = 'Marketplace · BUIDL'; }, []);
  useEffect(() => {
    if (restoring) return;
    let gone = false;
    const timer = setTimeout(() => api.packs(q).then(
      (list) => { if (!gone) setPacks(list); },
      (e) => { if (!gone) fail(e); },
    ), q ? 250 : 0);
    return () => { gone = true; clearTimeout(timer); };
  }, [q, restoring, user?.id, revision]);
  useEffect(() => {
    if (user && !restoring) api.games(true).then(setGames, fail);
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
    <main className="home">
      <h1>Packs</h1>
      <p className="muted">Models, pictures, sounds and add-ons that people share. Put them in any of your games.</p>
      {error && <Notice bad>{error}</Notice>}
      {said && <Notice>{said.text} {said.game && <Link href={`/g/${said.game}`}>Open the game</Link>}</Notice>}
      <div className="row wrap find">
        <input type="search" value={q} maxLength={100} placeholder="Search packs" aria-label="Search packs" onChange={(e) => setQ(e.target.value)} />
        {games.length > 0 && (
          <select value={into} aria-label="Put add-ons in" onChange={(e) => setInto(e.target.value)}>
            <option value="">Only my library</option>
            {games.map((g) => <option key={g.id} value={g.id}>Add to {g.title}</option>)}
          </select>
        )}
        <button aria-expanded={making} onClick={() => requireUser().then(() => setMaking((m) => !m), fail)}>Share a pack</button>
      </div>
      {making && <MakePack games={games} onDone={(p) => { setMaking(false); setSaid({ text: `${p.title} is shared.` }); setRevision((n) => n + 1); }} />}
      {packs?.length === 0 && <p className="muted">{q ? 'No pack matches that.' : 'Nobody has shared a pack yet. Yours could be first.'}</p>}
      <div className="grid">
        {packs?.map((p) => {
          const picture = p.assets.find((a) => a.kind !== 'sound');
          return (
            <article key={p.id} className="card pack">
              <div className="art">{picture && <img src={`${gameOrigin}/assets/${picture.id}${picture.kind === 'model' ? '.thumb.png' : ''}`} alt="" loading="lazy" />}</div>
              <h3>{p.title}</h3>
              <small>by {p.by} · used by {p.gets}</small>
              {p.blurb && <p>{p.blurb}</p>}
              <small>{[...p.addons.map((a) => a.title), ...p.assets.map((a) => a.name)].join(', ')}</small>
              <small>
                <a href={LICENSES[p.license]?.url} target="_blank" rel="noreferrer" title={LICENSES[p.license]?.means}>{LICENSES[p.license]?.name ?? p.license}</a>
                {p.share > 0 && ` · asks for ${p.share}% of what your game earns`}
              </small>
              <div className="row wrap">
                {p.mine
                  ? <button className="quiet" disabled={busy} title="People who have it keep it" onClick={() => act(async () => { await api.removePack(p.id); return { text: `${p.title} is no longer shared.` }; })}>Stop sharing</button>
                  : <button className="primary" disabled={busy} onClick={() => get(p)}>Get it</button>}
              </div>
            </article>
          );
        })}
      </div>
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
    <form className="makepack" onSubmit={submit}>
      <h2>Share a pack</h2>
      {error && <Notice bad>{error}</Notice>}
      <label>Name<input value={title} maxLength={60} required onChange={(e) => setTitle(e.target.value)} /></label>
      <label>What is it for?<input value={blurb} maxLength={300} onChange={(e) => setBlurb(e.target.value)} /></label>
      <fieldset>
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
      <label>Licence
        <select value={license} onChange={(e) => setLicense(e.target.value)}>
          {Object.entries(LICENSES).map(([id, l]) => <option key={id} value={id}>{l.name}: {l.means}</option>)}
        </select>
      </label>
      <label>Your share of what a game using it earns, in percent
        <input type="number" min={0} max={30} step={1} value={share} onChange={(e) => setShare(Number(e.target.value))} />
        <small>Written down only. BUIDL does not pay anybody yet.</small>
      </label>
      <label><span><input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} /> I made this, or I am allowed to share it</span></label>
      <button className="primary" disabled={!!busy || !rights || !picked.size || !title.trim()}>{busy || 'Share it'}</button>
    </form>
  );
}
