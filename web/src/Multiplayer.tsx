// The lobby players see, and the hosting panel the owner sees.
import { useEffect, useState } from 'react';
import { api, type Hosting, type Multiplayer } from './api.ts';

const EVERY = 4000;

/** Who is in the game, refreshed while the panel is open. */
function useMultiplayer(gameId: string, here = 0) {
  const [data, setData] = useState<Multiplayer | null>(null);
  const [error, setError] = useState('');
  const [checkedAt,setCheckedAt]=useState<number|null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      // A slow server must not accumulate overlapping lobby requests, and a
      // background tab need not keep refreshing a list nobody can see.
      if (!document.hidden) await api.multiplayer(gameId).then(
        (m) => { if (!gone) { setData(m); setError(''); setCheckedAt(Date.now()); } },
        (e) => { if (!gone) setError(e.message); },
      );
      if (!gone) timer = setTimeout(look, EVERY);
    };
    void look();
    return () => { gone = true; clearTimeout(timer); };
  }, [gameId, again, here]);
  return { data, error, checkedAt, refresh: () => setAgain((n) => n + 1) };
}

export function Lobby({ gameId, here, onJoin, onPrivate }: { gameId: string; here: number; onJoin(seat?: number): void; onPrivate(): void }) {
  const { data, error } = useMultiplayer(gameId, here); // looks again as people come and go
  if (!data) return <p className={error ? 'bad' : 'muted'}>{error || 'Looking for players…'}</p>;
  const max = data.manifest.maxPlayers;
  // Private rooms are counted but never listed.
  const unlisted = data.online > data.rooms.reduce((n, r) => n + r.players, 0);
  return (
    <div className="token">
      <h3>{data.online} playing now</h3>
      <small className="muted">{error ? 'Could not refresh. Showing who was here a moment ago.' : 'Pick a room below, or press Quick join.'}{unlisted && ' Some are in private rooms.'}</small>
      <div className="row">
        {data.manifest.access!=='invite'&&<button className="primary" onClick={() => onJoin()}>Quick join</button>}
        <button onClick={onPrivate}>New private room</button>
      </div>
      {data.manifest.access==='invite'?<p className="muted">Private rooms only. Start your own room and share its link with friends.</p>:!data.rooms.length&&<p className="muted">No public rooms are open. Quick join starts one.</p>}
      <ul className="lines">
        {data.rooms.map((r) => (
          <li key={r.seat}>
            <span>Room {r.seat} <small className="muted">{r.players} of {max}{r.reserved ? ` · ${r.reserved} reconnecting` : ''}</small></span>
            <button disabled={r.players + (r.reserved ?? 0) >= max} onClick={() => onJoin(r.seat)}>{r.players + (r.reserved ?? 0) >= max ? 'Full' : `Join room ${r.seat}`}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HostingPanel({ gameId }: { gameId: string }) {
  const { data, error, checkedAt, refresh } = useMultiplayer(gameId);
  const [form, setForm] = useState<Hosting | null>(null);
  const [note, setNote] = useState<{ bad?: boolean; text: string } | null>(null);
  useEffect(() => {
    if (data && !form) setForm({ maxPlayers: data.manifest.maxPlayers, access: data.manifest.access });
  }, [data, form]);
  if (!data || !form) return <p className={error ? 'bad' : 'muted'}>{error || 'Looking for players…'}</p>;
  const s = data.owner;
  const save = () => api.setHosting(gameId, form).then(
    () => { setNote({ text: 'Saved. It applies to players who join from now on.' }); refresh(); },
    (e) => setNote({ bad: true, text: e.message }),
  );
  return (
    <div className="token">
      <h3>Hosting</h3>
      <p className="muted">Every game is hosted on shared rooms: no server to set up, and nothing to pay while nobody plays.</p>
      <form className="token" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>Players per room<input type="number" min={1} max={24} value={form.maxPlayers} onChange={(e) => setForm({ ...form, maxPlayers: Number(e.target.value) })} /></label>
        <label>Room visibility
          <select value={form.access} onChange={(e) => setForm({ ...form, access: e.target.value as Hosting['access'] })}>
            <option value="open">Public and private rooms</option>
            <option value="invite">Private rooms only</option>
          </select>
        </label>
        <p className="muted">Private rooms only means no public room list. Eligible visitors can start their own rooms; invitations let others join the same room. Game access and token gates are separate.</p>
        <button className="primary">Save hosting</button>
        {note && <p className={note.bad ? 'bad' : ''} role="status">{note.text}</p>}
      </form>
      <h3>Observed room activity</h3>
      <small className="muted">{error?'Connection unavailable; values below may be stale.':'Last checked '+(checkedAt?new Date(checkedAt).toLocaleTimeString():'unknown')}</small>
      <ul className="lines">
        <li><span>Playing now</span><span className="sum">{data.online}</span></li>
        {s && <>
          <li><span>Private rooms</span><span className="sum">{s.privateRooms} ({s.privatePlayers} players)</span></li>
          <li><span>Watching</span><span className="sum">{s.watching}</span></li>
          <li><span>Most at once</span><span className="sum">{s.peak}</span></li>
          <li><span>Messages received</span><span className="sum">{s.messages.toLocaleString()}</span></li>
          <li><span>Data received</span><span className="sum">{(s.bytes / 1024).toFixed(1)} KB</span></li>
        </>}
      </ul>
      {s && <small className="muted">Traffic counters include draft activity and are counted since the server started, {new Date(s.since).toLocaleString()}.</small>}
      <h3>genie.config.json</h3>
      <pre className="manifest">{JSON.stringify(data.manifest, null, 2)}</pre>
    </div>
  );
}
