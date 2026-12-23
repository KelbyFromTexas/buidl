import { useEffect, useRef, useState } from 'react';
import { DOES, PIECES } from '../../engine/layout.js';
import { mergeLayouts, sameLayout } from '../../engine/merge.js';
import { api, type Asset, type News } from './api.ts';
import type { EditLink } from './GameFrame.tsx';
import type { SceneInfo, Selected } from './protocol.ts';
import { applyLive } from './runs.ts';

type Layout = Record<string, unknown>;
const TOOLS = [['move', 'Move', 'W'], ['turn', 'Turn', 'E'], ['size', 'Size', 'R']] as const;
const BRUSHES = [['raise', 'Raise'], ['lower', 'Lower'], ['flatten', 'Flatten']] as const;
const DOING: Record<string, string> = { nothing: 'nothing (the genie can use it)', message: 'show a message', bounce: 'bounce the player', home: 'send to the start' };
const SAVE_AFTER = 3000;

/** The visual editor's panel. The game frame does the editing; this keeps the undo list and saves. */
export function Editor({ gameId, draft, link, locked, onSaved, onReload, place, onPlaced, news, others, onSelect }: {
  gameId: string; draft: number; link: EditLink; locked: boolean; onSaved(version: number, mine: boolean): void;
  /** The code changed too, so the game has to start again. */
  onReload(): void;
  /** A version somebody else saved, and what the others have selected. */
  news: News | null; others: { name: string; on: string }[]; onSelect(key: string): void;
  /** Something from the library to add as soon as the editor is ready. */
  place: Asset | null; onPlaced(): void;
}) {
  const [mine, setMine] = useState<Asset[]>([]);
  useEffect(() => { api.library().then((l) => setMine(l.assets.filter((a) => a.kind !== 'sound')), () => {}); }, []);
  const [scene, setScene] = useState<SceneInfo | null>(null);
  const [state, setState] = useState<'saved' | 'unsaved' | 'saving'>('saved');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [radius, setRadius] = useState(4);
  const [, redraw] = useState(0);
  // `synced` is the layout of version `base`; `shown` the last one the game frame said it has on screen
  const now = useRef<{ layout: Layout; base: number; synced: Layout; shown: Layout; past: Layout[]; future: Layout[]; dirty: boolean; timer: number; saving: Promise<void> | null } | null>(null);
  const send = (command: Record<string, unknown>) => link.send?.(command);

  const addMine = (a: Asset) => send({ do: 'add', what: `asset:${a.id}`, text: a.name });

  const save = async (): Promise<void> => {
    const n = now.current;
    if (!n || !n.dirty) return;
    clearTimeout(n.timer);
    if (n.saving) return n.saving.then(save);
    n.dirty = false;
    setState('saving');
    const sent = n.layout;
    n.saving = api.putLayout(gameId, sent, n.base).then(
      ({ version, tweaks, layout, sameCode }) => {
        setError('');
        adopt(sent, layout, version);
        if (sameCode) applyLive(gameId, version, tweaks); // the running game already shows this version
        setState(n.dirty ? 'unsaved' : 'saved');
        if (sameCode) onSaved(version, true);
        else onReload();
      },
      (e) => {
        n.dirty = true;
        setState('unsaved');
        setError(e instanceof Error ? e.message : String(e));
      },
    ).finally(() => { n.saving = null; });
    return n.saving;
  };
  /** Takes in what others saved: my unsaved edits stay on top of it, and undo takes back only mine. */
  const adopt = (from: Layout, theirs: Layout, version: number) => {
    const n = now.current!;
    n.base = version;
    n.synced = theirs;
    if (sameLayout(from, theirs)) return;
    const on = (mine: Layout) => mergeLayouts(from, mine, theirs) ?? mine;
    n.past = n.past.map(on);
    n.future = n.future.map(on);
    const next = on(n.layout);
    if (sameLayout(next, n.layout)) return;
    n.layout = next;
    send({ do: 'load', layout: next });
    redraw((x) => x + 1);
  };
  const touch = () => {
    const n = now.current!;
    n.dirty = true;
    setState('unsaved');
    clearTimeout(n.timer);
    n.timer = window.setTimeout(() => void save(), SAVE_AFTER);
    redraw((x) => x + 1);
  };
  const step = (redo: boolean) => {
    const n = now.current;
    const to = n && (redo ? n.future : n.past).pop();
    if (!n || !to) return;
    (redo ? n.past : n.future).push(n.layout);
    n.layout = to;
    send({ do: 'load', layout: to });
    touch();
  };

  useEffect(() => {
    let gone = false;
    api.layout(gameId).then(({ version, layout }) => {
      if (!gone) now.current = { layout, base: version, synced: layout, shown: layout, past: [], future: [], dirty: false, timer: 0, saving: null };
      redraw((x) => x + 1);
    }, (e) => setError(e.message));
    link.onScene = setScene;
    link.onLayout = (layout) => {
      const n = now.current;
      if (!n) return;
      // the frame may not have had somebody else's edits yet when this one was made
      const next = mergeLayouts(n.shown, layout, n.layout) ?? layout;
      n.shown = layout;
      if (sameLayout(next, n.layout)) return;
      n.past = [...n.past, n.layout].slice(-100);
      n.future = [];
      n.layout = next;
      if (!sameLayout(next, layout)) send({ do: 'load', layout: next });
      touch();
    };
    link.onUndo = step;
    return () => {
      gone = true;
      link.onScene = link.onLayout = link.onUndo = () => {};
      void save();
    };
  }, [gameId, link]);
  const ready = !!scene && !!now.current && !locked;
  useEffect(() => {
    if (!ready || !place) return;
    addMine(place);
    onPlaced();
  }, [ready, place]);
  // the game on screen can be older than the version just opened
  useEffect(() => { if (ready && now.current!.base !== draft) send({ do: 'load', layout: now.current!.layout }); }, [ready]);
  useEffect(() => {
    const n = now.current;
    if (!ready || !n || !news?.sameCode || !news.layout || n.saving) return; // a save in progress brings it along
    if (news.draft !== n.base) adopt(n.synced, news.layout, news.draft);
    applyLive(gameId, news.draft, news.tweaks ?? {});
    onSaved(news.draft, false);
  }, [ready, news]);
  const picked = scene?.selected?.key ?? '';
  useEffect(() => { onSelect(picked); return () => onSelect(''); }, [picked]);
  // closing the tab with unsaved edits asks first
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (now.current?.dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);

  if (locked) return <p className="muted">The genie is working. The editor opens again when it is done.</p>;
  if (!scene || !now.current) return <p className={error ? 'bad' : 'muted'}>{error || 'Opening the editor…'}</p>;
  const { selected } = scene;
  const groups = [...new Set(scene.items.map((i) => i.group))];
  const set = (patch: Partial<Selected>) => send({ do: 'set', patch });
  return (
    <div className="edit">
      <div className="row wrap">
        {TOOLS.map(([tool, name, key]) => <button key={tool} title={key} aria-pressed={scene.tool === tool} onClick={() => send({ do: 'tool', tool })}>{name}</button>)}
        <button aria-pressed={scene.snap} onClick={() => send({ do: 'snap', snap: !scene.snap })}>Snap</button>
        <button disabled={!now.current.past.length} onClick={() => step(false)}>Undo</button>
        <button disabled={!now.current.future.length} onClick={() => step(true)}>Redo</button>
      </div>
      <small aria-live="polite">{error ? <span className="bad">Not saved: {error} <button className="quiet" onClick={() => void save()}>Try again</button></span> : { saved: 'All changes saved', unsaved: 'Saving soon…', saving: 'Saving…' }[state]}</small>
      {scene.lost > 0 && <p className="bad">{scene.lost} earlier edits no longer match anything, because the code around them changed.</p>}

      {selected && others.filter((p) => p.on === selected.key).map((p) => <p key={p.name} className="muted">{p.name} has this selected too. The last change to it wins.</p>)}
      {selected && <Properties key={selected.key} it={selected} set={set} send={send} />}

      <h3>Add</h3>
      <div className="row wrap pieces">
        {[...Object.keys(PIECES), ...scene.prefabs.map((p) => `prefab:${p}`)].map((what) => (
          <button key={what} onClick={() => send({ do: 'add', what })}>{what.replace('prefab:', '')}</button>
        ))}
        <button onClick={() => send({ do: 'add', what: 'zone' })}>zone</button>
        <button onClick={() => send({ do: 'add', what: 'spawn' })}>start point</button>
      </div>

      {mine.length > 0 && (
        <>
          <h3>From your library</h3>
          <div className="row wrap pieces">{mine.slice(0, 40).map((a) => <button key={a.id} onClick={() => addMine(a)}>{a.name}</button>)}</div>
        </>
      )}

      {scene.land && (
        <>
          <h3>Land</h3>
          <div className="row wrap">
            {BRUSHES.map(([tool, name]) => <button key={tool} aria-pressed={scene.tool === tool} onClick={() => send({ do: 'tool', tool: scene.tool === tool ? 'move' : tool })}>{name}</button>)}
          </div>
          <label>Brush size <input type="range" min={1} max={20} value={radius} onChange={(e) => { setRadius(Number(e.target.value)); send({ do: 'radius', radius: Number(e.target.value) }); }} /></label>
        </>
      )}

      <h3>In this world</h3>
      <input type="search" value={filter} placeholder="Filter" aria-label="Filter the list" onChange={(e) => setFilter(e.target.value)} />
      <div className="tree">
        {groups.map((group) => (
          <details key={group} open>
            <summary>{group}</summary>
            <ul>
              {scene.items.filter((i) => i.group === group && i.label.toLowerCase().includes(filter.toLowerCase())).map((i) => (
                <li key={i.key}>
                  <button className="quiet" aria-pressed={selected?.key === i.key} onClick={() => { send({ do: 'select', key: i.key }); send({ do: 'focus' }); }}>{i.label}</button>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </div>
  );
}

function Properties({ it, set, send }: { it: Selected; set(patch: Partial<Selected>): void; send(c: Record<string, unknown>): void }) {
  const zone = it.key.startsWith('z:');
  const added = it.key.startsWith('a:');
  const number = (name: string, value: number, field: keyof Selected, step = 0.5, scale = 1) => (
    <label key={field}>{name}<Field type="number" step={step} value={String(Math.round(value * scale * 100) / 100)} onSave={(v) => Number.isFinite(Number(v)) && v !== '' && set({ [field]: Number(v) / scale })} /></label>
  );
  return (
    <div className="props">
      <h3>{it.key === 'spawn' ? 'Start point' : zone ? 'Zone' : (it.what.startsWith('asset:') ? it.text : it.what.replace('prefab:', '')) || 'Selected'}</h3>
      {zone && <label>Name<Field value={it.name} maxLength={24} onSave={(name) => set({ name })} /></label>}
      <div className="numbers">
        {number('X', it.x, 'x')}{number('Z', it.z, 'z')}
        {!zone && number('Turn°', it.r, 'r', 15, 180 / Math.PI)}
        {zone ? number('Radius', it.radius, 'radius') : it.key !== 'spawn' && <>{number('Height', it.h, 'h')}{number('Size', it.s, 's', 0.1)}</>}
      </div>
      {zone && (
        <label>When a player walks in
          <select value={it.does} onChange={(e) => set({ does: e.target.value })}>{DOES.map((d) => <option key={d} value={d}>{DOING[d]}</option>)}</select>
        </label>
      )}
      {((zone && it.does === 'message') || it.what === 'sign') && <label>Text<Field value={it.text} maxLength={zone ? 100 : 48} onSave={(text) => set({ text })} /></label>}
      {(it.what === 'block' || it.what === 'ramp') && <label>Colour<Field type="color" value={`#${(it.color || 0x5fa8ff).toString(16).padStart(6, '0')}`} onSave={(v) => set({ color: parseInt(v.slice(1), 16) })} /></label>}
      <div className="row">
        {added && <button onClick={() => send({ do: 'copy' })}>Copy</button>}
        <button onClick={() => send({ do: 'focus' })}>Look at it</button>
        <button className="quiet bad" onClick={() => send({ do: 'remove' })}>Delete</button>
      </div>
    </div>
  );
}

/** Saves when you leave it or press Enter, so typing is one edit and one undo step. */
function Field({ value, onSave, ...rest }: { value: string; onSave(v: string): void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const done = () => { if (text !== value) onSave(text); };
  return <input {...rest} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); }} />;
}
