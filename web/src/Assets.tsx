import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { api, dollars, type Asset, type AssetJob, type Library, type Make } from './api.ts';

const MAKES: { kind: Make; name: string; hint: string }[] = [
  { kind: 'picture', name: 'Picture', hint: 'a gold coin icon, a mossy stone texture that tiles…' },
  { kind: 'effect', name: 'Sound effect', hint: 'a bouncy spring, a magic sparkle…' },
  { kind: 'model', name: '3D model', hint: 'a wooden treasure chest…' },
  { kind: 'sound', name: 'Recorded sound', hint: 'waves on a beach…' },
  { kind: 'voice', name: 'Voice', hint: 'the exact words to say…' },
  { kind: 'music', name: 'Music', hint: 'calm harp for a night garden…' },
];
const KINDS = [['', 'All'], ['model', 'Models'], ['picture', 'Pictures'], ['sound', 'Sounds']] as const;
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** The owner's library: files they brought or had made, for all their games. */
export function Assets({ gameId, gameOrigin, onPlace, onWish }: { gameId: string; gameOrigin: string; onPlace(a: Asset): void; onWish(text: string): void }) {
  const [lib, setLib] = useState<Library | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [over, setOver] = useState(false);
  const [kind, setKind] = useState('');
  const [find, setFind] = useState('');
  const [make, setMake] = useState('picture'); // a kind, or kind:service
  const [prompt, setPrompt] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api.library().then(setLib, (e) => setError(e.message)), []);
  useEffect(() => void load(), [load]);
  const working = lib?.jobs.some((j) => j.status === 'working');
  // a new model gets its picture a few seconds after it arrives
  const fresh = lib?.assets.some((a) => a.kind === 'model' && Date.now() - a.at < 20_000);
  useEffect(() => {
    if (!working && !fresh) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [working, fresh, load]);

  const attempt = async (what: string, action: () => Promise<unknown>) => {
    setBusy(what);
    setError('');
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy('');
    await load();
  };
  const upload = (files: FileList | null) => attempt('Adding…', async () => {
    const failed: string[] = [];
    for (const f of files ?? []) await api.upload(f).catch((e) => failed.push(`${f.name}: ${e.message}`));
    if (failed.length) throw new Error(failed.join(' '));
  });
  const start = (k: Make, o: { prompt?: string; from?: string; service?: string }) => attempt('Starting…', () => api.make(k, { ...o, game: gameId }));
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); void upload(e.dataTransfer.files); };

  if (!lib) return <p className={error ? 'bad' : 'muted'}>{error || 'Opening your library…'}</p>;
  const options = MAKES.filter((m) => lib.can[m.kind]).flatMap((m) => {
    const offers = lib.offers.filter((o) => o.kind === m.kind);
    if (!offers.length) return [{ ...m, id: m.kind as string, label: m.name, service: undefined as string | undefined }];
    return offers.map((o) => ({ ...m, id: `${m.kind}:${o.service}`, label: `${m.name}, ${o.name} (${m.kind === 'voice' || m.kind === 'sound' ? 'up to ' : ''}${dollars(o.price)})`, service: o.service as string | undefined }));
  });
  const chosen = options.find((m) => m.id === make) ?? options[0];
  const least = (k: Make, picture = false) => dollars(Math.min(...lib.offers.filter((o) => o.kind === k).map((o) => (picture ? o.fromPicture : o.price))));
  const shown = lib.assets.filter((a) => (!kind || a.kind === kind) && a.name.toLowerCase().includes(find.toLowerCase()));
  return (
    <div className={`assets${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
      <div className="row wrap">
        <button className="primary" disabled={!!busy} onClick={() => picker.current?.click()}>{busy || 'Add files'}</button>
        <small className="muted">or drop them here: .glb models, PNG, JPEG or WebP pictures, MP3, OGG or WAV sounds, up to 20 MB</small>
        <input ref={picker} type="file" hidden multiple accept=".glb,.png,.jpg,.jpeg,.webp,.mp3,.ogg,.wav" onChange={(e) => { void upload(e.target.files).then(() => { e.target.value = ''; }); }} />
      </div>
      {error && <p className="bad" role="alert">{error}</p>}

      {chosen && (
        <form className="make" onSubmit={(e) => { e.preventDefault(); if (prompt.trim()) void start(chosen.kind, { prompt, service: chosen.service }).then(() => setPrompt('')); }}>
          <label>Make a new
            <select value={chosen.id} onChange={(e) => setMake(e.target.value)}>
              {options.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
          <div className="row">
            <input value={prompt} maxLength={600} placeholder={chosen.hint} aria-label="What to make" onChange={(e) => setPrompt(e.target.value)} />
            <button disabled={!!busy || working || !prompt.trim()}>Make</button>
          </div>
        </form>
      )}
      {lib.jobs.filter((j: AssetJob) => j.status !== 'done').slice(-3).map((j) => (
        <p key={j.id} className={j.status === 'failed' ? 'bad' : 'muted'} role="status">{j.name}: {j.note}{j.status === 'working' ? '…' : ''}</p>
      ))}

      <div className="row wrap">
        {KINDS.map(([k, name]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{name}</button>)}
      </div>
      {lib.assets.length > 6 && <input type="search" value={find} placeholder="Find" aria-label="Find in your library" onChange={(e) => setFind(e.target.value)} />}
      {!shown.length && <p className="muted">{lib.assets.length ? 'Nothing matches.' : 'Your library is empty. Files you add can be used in all your games.'}</p>}
      <ul>
        {shown.map((a) => (
          <li key={a.id}>
            {a.kind === 'sound'
              ? <audio controls preload="none" src={`${gameOrigin}/assets/${a.id}`} aria-label={a.name} />
              : <Thumb key={a.id} url={`${gameOrigin}/assets/${a.id}${a.kind === 'model' ? '.thumb.png' : ''}`} retry={a.kind === 'model' && Date.now() - a.at < 60_000} />}
            <div>
              <Name value={a.name} onSave={(name) => attempt('Saving…', () => api.renameAsset(a.id, name))} />
              <small className="muted">
                {size(a.size)}{a.triangles !== undefined && ` · ${a.triangles.toLocaleString()} triangles`}{a.width && ` · ${a.width}×${a.height}`}{a.clips && ` · moves: ${a.clips.join(', ')}`}
              </small>
              <div className="row wrap">
                {a.kind !== 'sound' && <button onClick={() => onPlace(a)}>Put in world</button>}
                <button onClick={() => onWish(`Use my ${a.kind} "${a.name}" `)}>Use in a wish</button>
                {a.kind === 'model' && lib.can.tidy && <button disabled={working || !!busy} title="Fewer triangles, smaller textures" onClick={() => start('tidy', { from: a.id })}>Tidy up</button>}
                {a.kind === 'model' && lib.can.rig && !a.clips && <button disabled={working || !!busy} title="For people-shaped models. Paid." onClick={() => start('rig', { from: a.id })}>Make it walk ({least('rig')})</button>}
                {a.kind === 'picture' && lib.can.model && <button disabled={working || !!busy} onClick={() => start('model', { from: a.id })}>Make 3D ({least('model', true)})</button>}
                <button className="quiet" title="Games that already use it keep it" onClick={() => attempt('Removing…', () => api.removeAsset(a.id))}>Remove</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A model's picture is taken after it is added, so a missing one is asked for again. */
function Thumb({ url, retry }: { url: string; retry: boolean }) {
  const [n, setN] = useState(0);
  const [ok, setOk] = useState(false);
  const failed = () => { setOk(false); if (retry && n < 15) setTimeout(() => setN((x) => x + 1), 2500); };
  return <span className="thumb"><img key={n} src={n ? `${url}?${n}` : url} alt="" style={{ opacity: ok ? 1 : 0 }} onLoad={() => setOk(true)} onError={failed} /></span>;
}

function Name({ value, onSave }: { value: string; onSave(v: string): void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const done = () => { if (text.trim() && text !== value) onSave(text); else setText(value); };
  return <input value={text} maxLength={60} aria-label="Name" onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}
