import { useEffect, useRef, useState } from 'react';
import { readTweaks, SCHEMA, SKIES } from '../../engine/tweaks.js';
import { api } from './api.ts';
import type { FrameProfile, Inspection } from './protocol.ts';
import type { SpatialEvidence } from '../../engine/spatial-evidence.js';
import type { HandoffState } from './GameFrame.tsx';
import { writeDiagnostic } from './quality-report.ts';
import './studio-quality.css';
import { applyLive } from './runs.ts';

export type Line = { key: number; level: string; text: string; at?: number };
const NAMES = { speed: 'Walking speed', jump: 'Jump', gravity: 'Gravity', distance: 'Camera distance' } as const;
const WEATHER = ['clear', 'rain', 'snow', 'fog', 'storm'];

/** What the running game reports about itself. All of it comes from game code, so it is only ever shown as text. */
export function Inspector({ gameId, draft, locked, data, lines, onClear, onSaved, playing, handoff, onAttachSpatial }: {
  gameId: string; draft: number; locked: boolean; data: Inspection | null; lines: Line[]; onClear(): void; onSaved(): void;
  playing?:number; handoff?:HandoffState|null; onAttachSpatial?: (data:SpatialEvidence)=>void;
}) {
  const [tab, setTab] = useState<'performance'|'console'|'things'|'settings'|'spatial'>('settings');
  const [filter, setFilter] = useState('');
  const [level,setLevel]=useState('all'),[selection,setSelection]=useState(''),[copied,setCopied]=useState('');
  const [events,setEvents]=useState<{at:number;status:string;revision:number;requested:number}[]>([]);
  const eventKey=useRef('');
  const s = data?.stats;
  const things = data?.things.filter((t) => t.id.toLowerCase().includes(filter.toLowerCase())) ?? [];
  const selected=data?.things.find(t=>t.id===selection);
  const logs=lines.filter(l=>(level==='all'||l.level===level)&&l.text.toLowerCase().includes(filter.toLowerCase()));
  useEffect(()=>{eventKey.current='';setEvents([]);},[gameId]);
  useEffect(()=>{
    if(!handoff)return;
    const key=JSON.stringify([handoff.status,handoff.revision,handoff.requested,handoff.error]);
    if(key===eventKey.current)return;
    eventKey.current=key;setEvents(old=>[...old,{at:Date.now(),status:handoff.status,revision:handoff.revision,requested:handoff.requested}].slice(-40));
  },[handoff,gameId]);
  async function copyReport(){
    // Copy bounded structural evidence, not raw game log messages, IDs, state, credentials or URLs.
    const evidence={draft,playing:playing??null,candidate:handoff?.requested??null,handoff:handoff?.status??'unavailable',
      stats:s??null,profile:data?.profile?profileEvidence(data.profile):null,consoleCounts:Object.fromEntries(['error','warn','log','info','debug'].map(k=>[k,lines.filter(l=>l.level===k).length])),events};
    try{await navigator.clipboard.writeText(JSON.stringify(evidence,null,2));setCopied('Redacted structural report copied.');}
    catch{setCopied('Could not copy report in this browser.');}
  }
  return (
    <div className="inspect quality-panel">
      <header><h3>Diagnostics</h3><span>Draft v{draft}</span></header>
      <dl className="quality-meta"><dt>On screen</dt><dd>{playing===undefined?'Unavailable':'v'+playing}</dd><dt>Candidate</dt><dd>{handoff?'v'+handoff.requested:'Unavailable'}</dd><dt>Handoff</dt><dd>{handoff?.status??'Unavailable'}</dd></dl>
      {handoff?.status==='failed'&&<p className="bad" role="alert">{writeDiagnostic(handoff.error??'Candidate failed')} · previous playable revision v{handoff.revision}</p>}
      <div className="row wrap" aria-label="Diagnostics views">{(['performance','console','things','spatial','settings'] as const).map(t=><button key={t} onClick={()=>{setTab(t);setFilter('');}} aria-pressed={tab===t}>{t==='performance'?'Performance':t==='console'?'Console':t==='things'?'Things':t==='spatial'?'Spatial':'Settings'}</button>)}</div>
      {tab==='performance'&&<><h3>Measured frame stats</h3>{s?<article className="quality-card">
        <p><b className={s.fps<40?'bad':''}>{s.fps} fps</b> · {s.ms} ms/frame</p>
        <p>{s.calls} draw calls · {s.triangles.toLocaleString()} triangles</p>
        <small>{s.objects} objects · {s.geometries} shapes · {s.textures} textures</small>
        <small>{s.fps<40?'Below 40 FPS guideline.':'At or above 40 FPS guideline.'} {s.calls>500||s.triangles>500000?'Heavy scene for phones.':'Within basic draw-call/triangle guideline.'}</small>
      </article>:<p className="muted">Frame measurements unavailable.</p>}
      {data?.profile&&<Frames p={data.profile}/>}
      <p className="muted">Client/server latency unavailable; no transport timing is inferred from rendering.</p>
      <h4>Handoff timeline</h4>{events.length===0&&<p className="muted">No observed handoff events.</p>}<ol className="lines">{events.map((e,i)=><li key={i}><small>{new Date(e.at).toLocaleTimeString()}</small><span>{e.status} · v{e.revision} → v{e.requested}</span></li>)}</ol></>}
      {tab==='console'&&<><h3>Console <small>client frame</small>{lines.length>0&&<button className="quiet" onClick={onClear}>Clear</button>}</h3>
        <label>Filter log<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} /></label><label>Severity<select value={level} onChange={e=>setLevel(e.target.value)}>{['all','error','warn','log','info','debug'].map(l=><option key={l}>{l}</option>)}</select></label>
        {!logs.length&&<p className="muted">No matching messages.</p>}
        <ol className="console">{logs.slice(-200).map(l=><li key={l.key} className={l.level}>{l.at&&<small>{new Date(l.at).toLocaleTimeString()} · </small>}{writeDiagnostic(l.text)}</li>)}</ol>
      </>}
      {tab==='settings'&&<Settings gameId={gameId} draft={draft} locked={locked} onSaved={onSaved}/>}
      {tab==='things'&&<><h3>Things ({data?.count??0})</h3><label>Filter things<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} /></label>
      {data&&data.count>data.things.length&&<small>Showing first {data.things.length}.</small>}
      <ul className="things">{things.map(t=><li key={t.id}><button className="quiet" aria-pressed={selection===t.id} onClick={()=>setSelection(t.id)}>{writeDiagnostic(t.id)}</button><small>{t.x.toFixed(1)}, {t.y.toFixed(1)}, {t.z.toFixed(1)}</small></li>)}</ul>
      {selected&&<article className="quality-card"><b>{writeDiagnostic(selected.id)}</b><code>{writeDiagnostic(selected.state)}</code></article>}</>}
      {tab==='spatial'&&<section aria-label="Spatial observations"><h3>Nearby geometry and collision bounds</h3>
        <p>Actual running draft measurements in world units. A hidden solid can still block movement. Sensors do not block movement. Samples are bounded and exclude player avatars; missing objects are not proof of absence. Attach only if you want Genie to receive these observations.</p>
        {data?.spatial?<><p>{data.spatial.objects.length} samples at frame {data.spatial.frame}{data.spatial.truncated?' · partial sample':''}</p>
        <button disabled={!onAttachSpatial||locked||playing!==draft} onClick={()=>onAttachSpatial?.(data.spatial!)}>Attach spatial observation to wish</button>
        <ul className="things">{data.spatial.objects.map((r,i)=><li key={i}><b>{r.ref}</b><small>{r.kind}{r.hidden?' · hidden':''} · {r.measured}</small>
          <small>Size: {r.max.map((v,i)=>(v-r.min[i]).toFixed(3)).join(' × ')}</small>
          <small>Bounds: {r.min.join(', ')} → {r.max.join(', ')}</small>
          {data.spatial!.intelligence?.camera&&<small>Camera: {data.spatial!.intelligence.camera.inFrame[i]}</small>}</li>)}</ul>
        {data.spatial.intelligence&&<WorldUnderstanding data={data.spatial.intelligence}/>}
        </>:<p className="muted">Waiting for a fresh running-game observation.</p>}
      </section>}
      <button onClick={()=>void copyReport()}>Copy redacted report</button>{copied&&<p role="status">{copied}</p>}
    </div>
  );
}

/** Optional, bounded engine observations. Every value is displayed as text, never instructions. */
function WorldUnderstanding({data}:{data:NonNullable<SpatialEvidence['intelligence']>}) {
  const {camera,reachability,navmesh,animations,constraints,events,performance:p}=data;
  return <article className="quality-card" aria-label="World understanding">
    <h4>World understanding</h4>
    {camera&&<p>Camera frustum sampled at {camera.position.join(', ')}. Frustum intersection does not prove pixel visibility or line of sight.</p>}
    {reachability&&<><h4>Local ground reachability</h4><p>{reachability.controller==='stock-ground'?'Stock walking controller estimate':'Unsupported controller; connectivity unresolved'} · {reachability.cell} m cells · {reachability.partial?'Partial collision sample':'Bounded collision sample'}</p>
      <pre aria-label="Ground reachability grid">{reachability.rows.join('\n')}</pre><small>R connected ground estimate · . sampled free · # blocked/no ground · ? unresolved. Does not test jumps, moving platforms, slopes between samples or every physics shape.</small></>}
    {navmesh&&<><h4>Navigation mesh</h4><p>{navmesh.status==='registered'?`${navmesh.ref} · ${navmesh.triangleCount} authored triangles; ${navmesh.triangles.length} sampled`:'No readable authored navmesh registered'}</p><small>Explicit geometry only, not a baked or verified walkability graph.</small></>}
    {animations&&<><h4>Animation states</h4><p>{animations.items.length} sampled active clips{animations.partial?' · partial':''}</p><ul>{animations.items.map((a,i)=><li key={i}>{a.ref}: {a.clip} · {a.time}/{a.duration} s · weight {a.weight}</li>)}</ul></>}
    {constraints&&<><h4>Physics constraints</h4><p>{constraints.items.length} sampled live joints{constraints.partial?' · partial':''}</p><ul>{constraints.items.map((c,i)=><li key={i}>{c.type}: {c.a} ↔ {c.b} (local anchors {c.anchorA.join(', ')} / {c.anchorB.join(', ')})</li>)}</ul></>}
    {events&&<><h4>Gameplay event counts</h4><p>Since frame {events.sinceFrame}; no event contents or player identifiers.</p><ul>{Object.entries(events.counts).map(([name,count])=><li key={name}>{name}: {count}</li>)}</ul><h4>Recent event categories</h4><ol>{events.recent?.map((e,i)=><li key={i}>Frame {e.frame}: {e.kind}</li>)}</ol></>}
    {p&&<><h4>Measured performance phases</h4><p>{p.frames} frames · mean {p.averageMs} ms · peak {p.peakMs} ms</p><p>Update {p.updateMs} ms · draw submission {p.drawSubmitMs} ms · UI {p.uiMs} ms</p><p>{p.calls} draw calls · {p.triangles.toLocaleString()} triangles</p><small>Wall-clock CPU phases; not GPU timing or a guaranteed cause of slowdowns.</small></>}
  </article>;
}

// Only standard engine phase names survive a copied structural report. Game-authored
// profile labels, material names and object names can contain private IDs or arbitrary text.
const FRAME_PHASES = new Set(['movement','animation','characters','game code','physics','things','camera and effects',
  'drawing','genie','texts and buttons','grass','culling','lamps','far land','other computing','lamp shadows',
  'shadows','finish','scene','glow','look','waiting']);
const phaseName = (name:string) => FRAME_PHASES.has(name) ? name : 'other';
function profileEvidence(p:FrameProfile) {
  return {frame:{...p.frame}, cpu:p.cpu.map(([name,ms])=>[phaseName(name),ms]),
    gpu:p.gpu?.map(([name,ms])=>[phaseName(name),ms])??null, gpuTotal:p.gpuTotal,
    long:p.long.map(({ms,part,partMs,shaders,textures})=>({ms,part:phaseName(part),partMs,shaders,textures})),
    memory:{exact:p.memory.exact,total:p.memory.total,textures:p.memory.textures,shapes:p.memory.shapes,page:p.memory.page,
      largest:p.memory.largest.map(({kind,bytes})=>({kind:['texture','shape','copies'].includes(kind)?kind:'other',bytes}))}};
}

const MB = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;

/** Where the time of a frame and the memory go. */
function Frames({ p }: { p: FrameProfile }) {
  const table = (title: string, rows: [string, number][]) => (
    <table aria-label={title}><tbody>{rows.map(([name, ms]) => <tr key={name}><th scope="row">{writeDiagnostic(name)}</th><td>{ms.toFixed(2)} ms</td></tr>)}</tbody></table>
  );
  const { memory: m } = p;
  return (<>
    <p>Usual frame <b>{p.frame.middle} ms</b> · slowest in 20 <b>{p.frame.slow} ms</b> · worst <b>{p.frame.worst} ms</b></p>
    <h4>Processor</h4>{table('Processor time by part', p.cpu)}
    <h4>Graphics card{p.gpu && <small> {p.gpuTotal.toFixed(2)} ms together</small>}</h4>
    {p.gpu ? table('Graphics card time by pass', p.gpu) : <p className="muted">This browser does not time the graphics card.</p>}
    <h4>Long frames</h4>
    {p.long.length ? <ul className="lines">{p.long.map((l, i) => <li key={i}>{l.ms} ms: {l.part === 'waiting' ? 'waiting for the browser or the graphics card' : `${writeDiagnostic(l.part)} took ${l.partMs} ms`}{l.shaders > 0 && `, ${l.shaders} new shaders`}{l.textures > 0 && `, ${l.textures} new textures`}</li>)}</ul> : <p className="muted">None since this panel was opened.</p>}
    <h4>Graphics memory <small>{m.exact ? '' : 'estimated from the scene'}</small></h4>
    <p>{MB(m.total)} in all · {MB(m.textures)} textures · {MB(m.shapes)} shapes{m.page > 0 && ` · page ${MB(m.page)}`}</p>
    <ul className="lines">{m.largest.map((l, i) => <li key={i}>{writeDiagnostic(l.name)} <small>{l.kind}, {MB(l.bytes)}</small></li>)}</ul>
  </>);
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
