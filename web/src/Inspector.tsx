import { useEffect, useRef, useState } from 'react';
import { readTweaks, SCHEMA, SKIES } from '../../engine/tweaks.js';
import { api } from './api.ts';
import type { Inspection } from './protocol.ts';
import { applyLive } from './runs.ts';

export type Line = { key: number; level: string; text: string };
const NAMES = { speed: 'Walking speed', jump: 'Jump', gravity: 'Gravity', distance: 'Camera distance' } as const;
const WEATHER = ['clear', 'rain', 'snow', 'fog', 'storm'];

/** What the running game reports about itself. All of it comes from game code, so it is only ever shown as text. */
export function Inspector({ gameId, draft, locked, data, lines, onClear, onSaved }: {
  gameId: string; draft: number; locked: boolean; data: Inspection | null; lines: Line[]; onClear(): void; onSaved(): void;
}) {
  const [filter, setFilter] = useState('');
  const s = data?.stats;
  const things = data?.things.filter((t) => t.id.toLowerCase().includes(filter.toLowerCase())) ?? [];
  return (
    <div className="inspect">
      <h3>Speed</h3>
      {s ? (
        <p>
          <b className={s.fps < 40 ? 'bad' : ''}>{s.fps} fps</b> · {s.ms} ms a frame · {s.calls} draw calls · {s.triangles.toLocaleString()} triangles
          <br /><small>{s.objects} objects · {s.geometries} shapes · {s.textures} textures in memory</small>
        </p>
      ) : <p className="muted">Waiting for the game…</p>}
      <h3>Settings</h3>
      <Settings gameId={gameId} draft={draft} locked={locked} onSaved={onSaved} />
      <h3>Console {lines.length > 0 && <button className="quiet" onClick={onClear}>Clear</button>}</h3>
      {lines.length === 0 && <p className="muted">Nothing logged.</p>}
      <ol className="console">
        {lines.map((l) => <li key={l.key} className={l.level}>{l.text}</li>)}
      </ol>
      <h3>Things ({data?.count ?? 0})</h3>
      {!!data?.count && <input type="search" value={filter} placeholder="Filter" aria-label="Filter things" onChange={(e) => setFilter(e.target.value)} />}
      {data && data.count > data.things.length && <small>Showing the first {data.things.length}.</small>}
      <ul className="things">
        {things.map((t) => (
          <li key={t.id}>
            <b>{t.id}</b> <small>{t.x.toFixed(1)}, {t.y.toFixed(1)}, {t.z.toFixed(1)}</small>
            <code>{t.state}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The same live settings the genie changes: the running game takes them without restarting. */
function Settings({ gameId, draft, locked, onSaved }: { gameId: string; draft: number; locked: boolean; onSaved(): void }) {
  const [now, setNow] = useState<Record<string, number | string>>({});
  const [error, setError] = useState('');
  const pending = useRef<Record<string, number | string>>({});
  const timer = useRef(0);
  const saving = useRef(false);
  useEffect(() => {
    if (saving.current || Object.keys(pending.current).length) return;
    api.code(gameId).then(({ code }) => setNow(readTweaks(code)), (e) => setError(e.message));
  }, [gameId, draft]);
  const flush = async () => {
    if (saving.current) return void (timer.current = window.setTimeout(flush, 200));
    const send = pending.current;
    pending.current = {};
    if (!Object.keys(send).length) return;
    saving.current = true;
    try {
      const r = await api.settings(gameId, send);
      applyLive(gameId, r.version, r.tweaks);
      setError('');
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    saving.current = false;
  };
  // one version for a whole drag, not one for every step
  const set = (key: string, value: number | string) => {
    setNow((n) => ({ ...n, [key]: value }));
    pending.current[key] = value;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 500);
  };
  return (
    <div className="settings">
      {error && <p className="bad">{error}</p>}
      {(Object.keys(NAMES) as (keyof typeof NAMES)[]).map((key) => (
        <label key={key}>
          {NAMES[key]} <small>{now[key] ?? 'set by the game'}</small>
          <input type="range" disabled={locked} min={SCHEMA[key].min} max={SCHEMA[key].max} step={0.5} value={Number(now[key] ?? SCHEMA[key].base)} onChange={(e) => set(key, Number(e.target.value))} />
        </label>
      ))}
      {([['sky', 'Sky', Object.keys(SKIES)], ['weather', 'Weather', WEATHER], ['view', 'Camera', ['third', 'first']]] as const).map(([key, name, values]) => (
        <label key={key}>
          {name}
          <select disabled={locked} value={String(now[key] ?? '')} onChange={(e) => set(key, e.target.value)}>
            <option value="" disabled>set by the game</option>
            {values.map((v) => <option key={v}>{v}</option>)}
          </select>
        </label>
      ))}
    </div>
  );
}
