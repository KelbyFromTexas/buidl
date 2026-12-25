import { useEffect, useRef, useState } from 'react';
import { DOES, PIECES } from '../../engine/layout.js';
import { mergeLayouts, sameLayout } from '../../engine/merge.js';
import { api, type Asset, type News } from './api.ts';
import type { EditLink } from './GameFrame.tsx';
import type { SceneInfo, Selected } from './protocol.ts';
import { applyLive } from './runs.ts';
import './world-authoring.css';

type Layout = Record<string, unknown>;
const TOOLS = [['move', 'Move', 'W'], ['turn', 'Turn', 'E'], ['size', 'Size', 'R']] as const;
const BRUSHES = [['raise', 'Raise'], ['lower', 'Lower'], ['flatten', 'Flatten']] as const;
const DOING: Record<string, string> = { nothing: 'nothing (the genie can use it)', message: 'show a message', bounce: 'bounce the player', home: 'send to the start' };
const SAVE_AFTER = 3000;

/** The visual editor's panel. The game frame does the editing; this keeps the undo list and saves. */
export function Editor({ gameId, link, locked, onSaved, onReload, place, onPlaced, news, others, onSelect, onSelection, isolated = true }: {
  gameId: string; draft: number; link: EditLink; locked: boolean; isolated?: boolean; onSaved(version: number, mine: boolean): void;
  /** The code changed too, so the game has to start again. */
  /** `layoutOnly` is the version, when only the arrangement changed and the code did not. */
  onReload(layoutOnly?: number): void;
  /** A version somebody else saved, and what the others have selected. */
  news: News | null; others: { name: string; on: string }[]; onSelect(key: string): void; onSelection?(object: { key: string; label: string; kind?: string } | null): void;
  /** Something from the library to add as soon as the editor is ready. */
  place: Asset | null; onPlaced(): void;
}) {
  const [mine, setMine] = useState<Asset[]>([]);
  useEffect(() => { api.library().then((l) => setMine(l.assets.filter((a) => a.kind !== 'sound')), () => {}); }, []);
  const [scene, setScene] = useState<SceneInfo | null>(null);
  const [state, setState] = useState<'saved' | 'unsaved' | 'saving'>('saved');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [assetFilter, setAssetFilter] = useState('');
  const [assetPage, setAssetPage] = useState(0);
  const [treePage, setTreePage] = useState(0);
  const [multi, setMulti] = useState(false);
  const [propertiesFilter, setPropertiesFilter] = useState('');
  // The frame that has been given the layout and my view, told apart by its own link.send. `echoed` is set
  // once it has answered; only scenes after that are kept, so a new frame's empty selection never replaces mine.
  const restored = useRef<{ send: EditLink['send']; echoed: boolean }>({ send: undefined, echoed: false });
  const keepable = useRef(new WeakSet<SceneInfo>());
  const pendingKey = 'buidl.edit.pending.' + gameId;
  const prefsKey = 'buidl.edit.prefs.' + gameId;
  const readStored = (key: string, local = false) => {
    try { return JSON.parse((local ? localStorage : sessionStorage).getItem(key) ?? 'null'); } catch { return null; }
  };
  const writeStored = (key: string, value: unknown, local = false) => {
    try { const storage = local ? localStorage : sessionStorage; if (value === null) storage.removeItem(key); else storage.setItem(key, JSON.stringify(value)); } catch { /* editing still works without browser storage */ }
  };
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
        if (n.dirty) writeStored(pendingKey, { layout: n.layout, synced: n.synced });
        else writeStored(pendingKey, null);
        setState(n.dirty ? 'unsaved' : 'saved');
        if (sameCode && !isolated) {
          applyLive(gameId, version, tweaks);
          onSaved(version, true);
        } else onReload(sameCode ? version : undefined); // authoring renderer is isolated: require real revision activation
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
    writeStored(pendingKey, { layout: n.layout, synced: n.synced });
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
      if (!gone) {
        now.current = { layout, base: version, synced: layout, shown: layout, past: [], future: [], dirty: false, timer: 0, saving: null };
        const backup = readStored(pendingKey);
        if (backup?.layout && backup?.synced) {
          const next = mergeLayouts(backup.synced, backup.layout, layout);
          if (next && !sameLayout(next, layout)) { now.current.layout = next; touch(); }
          else if (next) writeStored(pendingKey, null);
          else setError('Your unsaved edits conflict with the latest scene; they remain in the temporary recovery cache.');
        }
      }
      redraw((x) => x + 1);
    }, (e) => setError(e.message));
    link.onScene = (data) => {
      if (restored.current.echoed && restored.current.send === link.send) keepable.current.add(data);
      setScene(data);
    };
    restored.current = { send: undefined, echoed: false };
    link.onLayout = (layout) => {
      const n = now.current;
      if (!n) return;
      if (restored.current.send === link.send) restored.current.echoed = true;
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
  // The isolated preview may be pinned to an older code revision. Give each new
  // frame (the first, or one that replaced it) the layout with my unsaved edits,
  // BEFORE restoring selection/camera preferences. Connection-only edits never touch the room.
  useEffect(() => {
    if (!ready || !link.send || restored.current.send === link.send) return;
    restored.current = { send: link.send, echoed: false };
    const prefs = readStored(prefsKey, true);
    now.current!.shown = now.current!.layout;
    send({ do: 'load', layout: now.current!.layout });
    if (prefs && typeof prefs === 'object') send({ do: 'prefs', ...prefs });
  }, [ready, scene]);
  // Only into a frame that has the layout already (so after the effect above): a load sent later would take it out again.
  useEffect(() => {
    if (!ready || !place || !link.send || restored.current.send !== link.send) return;
    addMine(place);
    onPlaced();
  }, [ready, place, scene]);
  useEffect(() => {
    if (!ready || !scene?.camera || !keepable.current.has(scene)) return;
    const selected = scene.selection?.length ? scene.selection : scene.selected ? [scene.selected] : [];
    writeStored(prefsKey, { camera: scene.camera, snap:scene.snap, snapSettings:scene.snapSettings, space:scene.space, selection: selected.map(s => s.key), locked: scene.items.filter(i => i.locked).map(i => i.key), hidden: scene.items.filter(i => i.hidden).map(i => i.key) }, true);
  }, [scene, ready]);
  useEffect(() => {
    const n = now.current;
    if (!ready || !n || !news?.sameCode || !news.layout || n.saving) return; // a save in progress brings it along
    if (news.draft !== n.base) adopt(n.synced, news.layout, news.draft);
    if (isolated) onReload(news.draft);
    else { applyLive(gameId, news.draft, news.tweaks ?? {}); onSaved(news.draft, false); }
  }, [ready, news]);
  const picked = scene?.selected?.key ?? '';
  useEffect(() => {
    onSelect(picked);
    const item=scene?.items.find(i=>i.key===picked);
    onSelection?.(item ? { key:item.key, label:item.label, kind:item.kind } : null);
    return () => { onSelect(''); onSelection?.(null); };
  }, [picked]);
  // closing the tab with unsaved edits asks first
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (now.current?.dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);

  if (locked) return <p className="muted">The genie is working. The editor opens again when it is done.</p>;
  if (!scene || !now.current) return <p className={error ? 'bad' : 'muted'}>{error || 'Opening the editor…'}</p>;
  const { selected } = scene;
  const selection = scene.selection?.length ? scene.selection : selected ? [selected] : [];
  const keys = new Set(selection.map(s => s.key));
  const matches = scene.items.filter(i => (i.label + ' ' + i.kind + ' ' + i.group).toLowerCase().includes(filter.toLowerCase()));
  const shown = matches.slice(treePage * 120, (treePage + 1) * 120);
  const groups = [...new Set(shown.map(i => i.group + (i.kind ? ' / ' + i.kind : '')))];
  const assets: { what: string; label: string; asset?: Asset }[] = [...Object.keys(PIECES).map(what => ({ what, label: what })), ...scene.prefabs.map(p => ({ what: 'prefab:' + p, label: p + ' · prefab' })), ...mine.map(a => ({ what: 'asset:' + a.id, label: a.name, asset: a }))].filter(a => a.label.toLowerCase().includes(assetFilter.toLowerCase()));
  const set = (patch: Partial<Selected>) => send({ do: 'set', patch });
  return (
    <div className="edit world-authoring">
      <div className="row wrap">
        {TOOLS.map(([tool, name, key]) => <button key={tool} title={key} aria-pressed={scene.tool === tool} onClick={() => send({ do: 'tool', tool })}>{name}</button>)}
        <button aria-pressed={scene.snap} onClick={() => send({ do: 'snap', snap: !scene.snap })}>Snap</button>
        <button disabled={!now.current.past.length} onClick={() => step(false)}>Undo</button>
        <button disabled={!now.current.future.length} onClick={() => step(true)}>Redo</button>
      </div>
      <div className="world-mode"><span>You are editing the world</span><small>Your changes save by themselves. Players see them after you publish.</small></div>
      <details className="authoring-group">
        <summary>Camera views</summary>
        <div className="authoring-more">
        <div className="row wrap">
          {['perspective','top','front','side','fit','world','fly'].map(view => <button key={view} onClick={() => send({ do: 'navigate', view })}>{view === 'fit' ? 'Frame selection' : view === 'world' ? 'Frame world' : view === 'fly' ? 'Fly / orbit' : view}</button>)}
          <button onClick={() => { const c = scene.camera; if (c) writeStored(prefsKey + '.bookmark', c, true); }}>Bookmark</button>
          <button onClick={() => { const c = readStored(prefsKey + '.bookmark', true); if (c) send({ do: 'camera', camera: c }); }}>Go to bookmark</button>
        </div>
        <small>Drag to orbit · wheel / pinch to zoom · Shift-drag to select · Fly: drag to look, WASD + Q/E · F frames.</small>
        </div>
      </details>
      <details className="authoring-group">
        <summary>Exact steps</summary>
        <div className="authoring-more row wrap">
          <button aria-pressed={scene.space === 'local'} onClick={() => send({ do: 'space', space: scene.space === 'local' ? 'world' : 'local' })}>{scene.space === 'local' ? 'Local axes' : 'World axes'}</button>
          <label>Move (m)<Field type="number" min=".01" max="100" step=".01" value={String(scene.snapSettings?.move ?? .5)} onSave={v => send({ do: 'snap-settings', move: Number(v) })} /></label>
          <label>Turn (°)<Field type="number" min="1" max="180" value={String(scene.snapSettings?.turn ?? 15)} onSave={v => send({ do: 'snap-settings', turn: Number(v) })} /></label>
          <label>Scale step<Field type="number" min=".01" max="10" step=".01" value={String(scene.snapSettings?.size ?? .1)} onSave={v => send({ do: 'snap-settings', size: Number(v) })} /></label>
        </div>
      </details>
      {scene.editError && <p className="bad" role="alert">{scene.editError}</p>}
      <small aria-live="polite">{error ? <span className="bad">Not saved: {error} <button className="quiet" onClick={() => void save()}>Try again</button></span> : { saved: 'All changes saved', unsaved: 'Saving soon…', saving: 'Saving…' }[state]}</small>
      {scene.lost > 0 && <p className="bad">{scene.lost} earlier edits no longer match anything, because the code around them changed.</p>}

      {selected && others.filter((p) => p.on === selected.key).map((p) => <p key={p.name} className="muted">{p.name} has this selected too. The last change to it wins.</p>)}
      {selection.length > 0 && <Properties key={selection.map(s=>s.key).join('|')} items={selection} set={set} send={send} filter={propertiesFilter} onFilter={setPropertiesFilter} canReset={selection.every(s => scene.items.find(i=>i.key===s.key)?.changed)} />}

      <section className="authoring-group">
        <h3>Add things</h3>
        <input type="search" value={assetFilter} placeholder="Search primitives, prefabs, assets" aria-label="Search insertable assets" onChange={e=>{setAssetFilter(e.target.value);setAssetPage(0);}} />
        <div className="asset-grid">{assets.slice(assetPage * 48,(assetPage+1)*48).map(a=><button key={a.what} data-tour={a.what==='sheep'?'sheep':undefined} onClick={()=>a.asset ? addMine(a.asset) : send({do:'add',what:a.what})}>{a.label}</button>)}</div>
        <div className="row wrap"><button onClick={()=>send({do:'add',what:'zone'})}>+ Zone</button><button onClick={()=>send({do:'add',what:'spawn'})}>+ Start point</button><button disabled={assetPage===0} onClick={()=>setAssetPage(p=>p-1)}>Previous</button><button disabled={(assetPage+1)*48>=assets.length} onClick={()=>setAssetPage(p=>p+1)}>Next</button><small>{assets.length} insertable</small></div>
      </section>
      {scene.land && (
        <>
          <h3>Land</h3>
          <div className="row wrap">
            {BRUSHES.map(([tool, name]) => <button key={tool} aria-pressed={scene.tool === tool} onClick={() => send({ do: 'tool', tool: scene.tool === tool ? 'move' : tool })}>{name}</button>)}
          </div>
          <label>Brush size <input type="range" min={1} max={20} value={radius} onChange={(e) => { setRadius(Number(e.target.value)); send({ do: 'radius', radius: Number(e.target.value) }); }} /></label>
        </>
      )}

      <section className="authoring-group">
        <h3>Scene explorer <small>{scene.total || scene.items.length} objects</small></h3>
        <div className="row wrap"><button aria-pressed={multi} onClick={()=>setMulti(v=>!v)}>Multi-select</button><button onClick={()=>send({do:'select',keys:[]})}>Clear</button><button onClick={()=>send({do:'focus'})} disabled={!selection.length}>Frame</button></div>
        <input type="search" value={filter} placeholder="Search name/type/group" aria-label="Filter the scene" onChange={e=>{setFilter(e.target.value);setTreePage(0);}} />
        <div className="tree world-tree">
          {groups.map(group=><details key={group} open><summary>{group}</summary><ul>
            {shown.filter(i=>i.group+(i.kind?' / '+i.kind:'')===group).map(i=><li key={i.key} className={keys.has(i.key)?'selected':''}>
              <button className="quiet scene-name" disabled={i.ambiguous||i.locked||i.hidden} aria-pressed={keys.has(i.key)} onClick={e=>send({do:'select',key:i.key,add:e.shiftKey||multi})} onDoubleClick={()=>send({do:'focus'})} title={i.ambiguous?'Ambiguous generated object: give it a stable editorId.':i.label}>{i.label}{i.changed?' · edited':''}{i.ambiguous?' · ambiguous':''}</button>
              <button className="quiet" aria-pressed={!!i.locked} aria-label={(i.locked?'Unlock ':'Lock ')+i.label} onClick={()=>send({do:'lock',key:i.key})}>{i.locked?'🔒':'🔓'}</button>
              <button className="quiet" aria-pressed={!!i.hidden} aria-label={(i.hidden?'Show ':'Hide ')+i.label} onClick={()=>send({do:'hide',key:i.key})}>{i.hidden?'Show':'Hide'}</button>
            </li>)}
          </ul></details>)}
          {!shown.length&&<p className="muted">No matching objects.</p>}
        </div>
        <div className="row"><button disabled={treePage===0} onClick={()=>setTreePage(p=>p-1)}>Previous</button><small>{matches.length} matches · {selection.length} selected</small><button disabled={(treePage+1)*120>=matches.length} onClick={()=>setTreePage(p=>p+1)}>Next</button></div>
        {(scene.total??0)>scene.items.length && <small>Showing {scene.items.length} objects; scene reporting is bounded.</small>}
      </section>
    </div>
  );
}

function Properties({ items, set, send, filter, onFilter, canReset }: { items: Selected[]; set(patch: Partial<Selected>): void; send(c: Record<string, unknown>): void; filter: string; onFilter(v:string):void; canReset:boolean }) {
  const it=items.at(-1)!;
  const sameKind=items.every(i=>i.key.startsWith('z:')===it.key.startsWith('z:') && (i.key==='spawn')===(it.key==='spawn'));
  const zone=it.key.startsWith('z:'), spawn=it.key==='spawn', added=items.every(i=>i.key.startsWith('a:'));
  const matches=(name:string)=>name.toLowerCase().includes(filter.toLowerCase());
  const mixed=(field:keyof Selected)=>items.some(i=>i[field]!==it[field]);
  const number = (name:string, field:'x'|'z'|'r'|'s'|'h'|'radius', lo:number, hi:number, scale=1) => matches(name) && (
    <label key={field}>{name}<Field type="number" step="any" min={lo*scale} max={hi*scale} value={mixed(field)?'':String(Math.round(it[field]*scale*100)/100)} placeholder={mixed(field)?'Mixed':undefined} onSave={v=>{const n=Number(v)/scale; if(v.trim() && Number.isFinite(n) && n>=lo && n<=hi)set({[field]:n});}} /></label>
  );
  return <section className="props authoring-group">
    <h3>Properties <small>{items.length===1?(spawn?'Start point':zone?it.name:it.what||'Authored object'):items.length+' selected'}</small></h3>
    <input type="search" value={filter} onChange={e=>onFilter(e.target.value)} placeholder="Filter properties" aria-label="Filter properties"/>
    <details open><summary>Transform</summary><div className="numbers">
      {number('X (m)','x',-2000,2000)}{number('Z (m)','z',-2000,2000)}
      {sameKind&&!zone&&number('Yaw (°)','r',-7,7,180/Math.PI)}
      {sameKind&&zone&&number('Radius (m)','radius',.5,60)}
      {sameKind&&!zone&&!spawn&&number('Height above ground (m)','h',-500,500)}
      {sameKind&&!zone&&!spawn&&number('Uniform scale','s',.1,20)}
    </div></details>
    {sameKind&&zone&&items.length===1&&<details open><summary>Behavior</summary>
      {matches('Name')&&<label>Zone name<Field maxLength={24} value={it.name} onSave={name=>set({name})}/></label>}
      {matches('Action')&&<label>When a player walks in<select value={it.does} onChange={e=>set({does:e.target.value})}>{DOES.map(d=><option key={d} value={d}>{DOING[d]}</option>)}</select></label>}
      {it.does==='message'&&matches('Text')&&<label>Message<Field value={it.text} maxLength={100} onSave={text=>set({text})}/></label>}
    </details>}
    {items.every(i=>i.what==='block'||i.what==='ramp')&&matches('Color')&&<details open><summary>Appearance</summary><label>Color<Field type="color" value={'#'+it.color.toString(16).padStart(6,'0')} onSave={v=>set({color:parseInt(v.slice(1),16)})}/>{mixed('color')&&<small>Mixed colors</small>}</label></details>}
    {items.every(i=>i.what==='sign')&&matches('Text')&&<label>Sign text<Field value={mixed('text')?'':it.text} maxLength={48} onSave={text=>set({text})}/></label>}
    <div className="row wrap">
      {added&&<button onClick={()=>send({do:'copy'})}>Duplicate {items.length>1?items.length:''}</button>}
      <button onClick={()=>send({do:'focus'})}>Frame</button>
      {items.length>1&&<><button onClick={()=>send({do:'align',axis:'x'})}>Align X</button><button onClick={()=>send({do:'align',axis:'z'})}>Align Z</button></>}
      {sameKind&&!zone&&!spawn&&<button onClick={()=>send({do:'ground'})}>Place on ground</button>}
      {canReset&&<button onClick={()=>send({do:'reset'})}>Reset override</button>}
      <button className="quiet bad" onClick={()=>send({do:'remove'})}>Delete {items.length>1?items.length:''}</button>
    </div>
  </section>;
}

/** Saves when you leave it or press Enter, so typing is one edit and one undo step. */
function Field({ value, onSave, ...rest }: { value: string; onSave(v: string): void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const sent=useRef(value);
  useEffect(()=>{sent.current=value;},[value]);
  const done = (input:HTMLInputElement) => { if (!input.checkValidity()) {input.reportValidity();setText(value);return;} if(text!==value&&text!==sent.current){sent.current=text;onSave(text);} };
  return <input {...rest} value={text} onChange={e=>setText(e.target.value)} onBlur={e=>done(e.currentTarget)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();done(e.currentTarget);e.currentTarget.blur();}else if(e.key==='Escape'){setText(value);}}} />;
}
