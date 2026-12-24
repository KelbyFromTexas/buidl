import { useEffect, useRef, useState } from 'react';
import { api, playPath, type Game, type Playtest, type Version, type Multiplayer } from './api.ts';
import { auth, getToken } from './auth.ts';
import { ShareLink } from './ui.tsx';
import { writeDiagnostic } from './quality-report.ts';
import './studio-quality.css';

type Mode = 'solo'|'duo'|'mobile';
type Receipt = { version:number; mode:Mode; seed:number; digest:string; status:'passed'|'failed'|'skipped'; at:number; durationMs:number; gameplayContract?:boolean };
type Result = Playtest & Receipt & { players?:number; messages?:Record<string,number> };
type Summary = { revision:number; digest:string; note?:string; receipts:Receipt[] };
type Historical = { version:number; digest:string; code:string; layout:unknown };
const title:Record<Mode,string>={solo:'Seeded solo bot',duo:'Two simulated clients',mobile:'390 × 844 viewport'};
const readable=(error:unknown)=>error instanceof Error?error.message:String(error);
async function quality<T>(game:string, endpoint:string, body?:object, signal?:AbortSignal):Promise<T>{
  const session=auth.get().session, token=await getToken();
  if(session!==auth.get().session)throw new Error('Your session changed');
  const r=await fetch('/api/games/'+encodeURIComponent(game)+'/'+endpoint,{
    headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},
    method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),signal,
  });
  const data=await r.json();
  if(!r.ok)throw new Error(typeof data.error==='string'?data.error:'Request failed ('+r.status+')');
  if(session!==auth.get().session)throw new Error('Your session changed');
  return data as T;
}
function useEvidence(game:Game){
  const [summary,setSummary]=useState<Summary|null>(null),[error,setError]=useState(''),[refresh,again]=useState(0);
  useEffect(()=>{const c=new AbortController();setSummary(null);setError('');void quality<Summary>(game.id,'quality',undefined,c.signal).then(s=>{if(!c.signal.aborted)setSummary(s);},e=>{if(!c.signal.aborted)setError(readable(e));});return()=>c.abort();},[game.id,game.draft,refresh]);
  useEffect(()=>{const changed=(e:Event)=>{if((e as CustomEvent).detail===game.id)again(n=>n+1);};window.addEventListener('buidl:test-receipt',changed);return()=>window.removeEventListener('buidl:test-receipt',changed);},[game.id]);
  return {summary,error,refresh:()=>again(n=>n+1)};
}
export function PlaytestLab({game,onFix,onCompleted}:{game:Game;onFix(errors:string[]):void;onCompleted?:(report:Playtest)=>void}){
  const [mode,setMode]=useState<Mode>('solo'),[seed,setSeed]=useState('1'),[report,setReport]=useState<Result|null>(null),[running,setRunning]=useState<number|null>(null),[note,setNote]=useState('');
  const controller=useRef<AbortController|null>(null);
  const evidence=useEvidence(game);
  useEffect(()=>()=>{controller.current?.abort();controller.current=null;},[game.id]);
  async function start(){
    if(controller.current)return;
    const n=Number(seed);
    if(!Number.isSafeInteger(n)||n<1||n>2147483646){setNote('Seed must be an integer between 1 and 2147483646.');return;}
    const c=new AbortController(),revision=game.draft;controller.current=c;setRunning(revision);setNote('');setReport(null);
    try{
      const result=await quality<Result>(game.id,'quality-test',{version:revision,mode,seed:n},c.signal);
      if(c.signal.aborted||controller.current!==c)return;
      setReport(result);window.dispatchEvent(new CustomEvent('buidl:test-receipt',{detail:game.id}));onCompleted?.(result);
    }catch(e){if(!c.signal.aborted)setNote(readable(e));}
    finally{if(controller.current===c){controller.current=null;setRunning(null);}}
  }
  function stop(){controller.current?.abort();controller.current=null;setRunning(null);setNote('Cancelled. No passing receipt is recorded.');}
  return <section className="quality-panel">
    <header><h3>Playtest Lab</h3><span>Draft v{game.draft}</span></header>
    <p className="muted">Tests run isolated source in a real browser, without touching public rooms or player saves.</p>
    <label>Test mode <select value={mode} disabled={running!==null} onChange={e=>setMode(e.target.value as Mode)}>{Object.entries(title).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>Input seed <input min={1} max={2147483646} type="number" value={seed} disabled={running!==null||mode==='duo'} onChange={e=>setSeed(e.target.value)}/></label>
    <small className="muted">{mode==='duo'?'Two isolated copies exchange simulated room messages; this is not a production-network test.':mode==='mobile'?'Desktop input bot at a mobile-sized viewport; does not certify touch-device behavior.':'Repeats seeded input choices; elapsed timing and game randomness may differ.'}</small>
    <div className="row wrap">{running===null?<button className="primary" onClick={()=>void start()}>Run v{game.draft}</button>:<button onClick={stop}>Cancel test</button>}</div>
    {running!==null&&<p role="status">Testing immutable v{running}…</p>}
    {note&&<p role="status">{note}</p>}
    {report&&<article className="quality-card">
      <h4>{report.status==='passed'?'Passed':report.status==='failed'?'Failed':'Skipped'} · v{report.version}{report.version!==game.draft?' (older draft)':''}</h4>
      <small>{title[report.mode]} · {(report.durationMs/1000).toFixed(1)} s · digest {report.digest.slice(0,12)}</small>
      {report.stats&&<p>{report.stats.fps} fps · {report.stats.calls} draw calls · {report.stats.triangles.toLocaleString()} triangles</p>}
      {report.players!==undefined&&<p>{report.players} simulated clients · {Object.values(report.messages??{}).reduce((n,v)=>n+v,0)} simulated messages</p>}
      {report.gameplay?<section aria-label="Gameplay evidence" className="quality-gameplay">
        <h5>Gameplay evidence</h5>
        <p className="muted">{report.gameplay.contract?'Game-defined scenarios were checked with real browser input.':'No game-defined objective checks. Input observations do not establish that the game is winnable.'} {report.gameplay.samples} samples. This is not a full playthrough or artwork review.</p>
        <ul className="quality-checks">{report.gameplay.checks.map((check,i)=><li key={i}><div><strong>{writeDiagnostic(check.name)}</strong><span className={check.status==='failed'?'bad':check.status==='passed'?'quality-pass':'muted'}>{check.status==='passed'?'Observed':check.status==='failed'?'Failed':'Unverified'}</span></div><small>{writeDiagnostic(check.detail)}</small></li>)}</ul>
      </section>:report.mode!=='duo'&&<p className="muted">No gameplay evidence available. Only the reported browser checks were assessed.</p>}
      {report.errors.map((r,i)=><p key={i} className={report.status==='failed'?'bad':'muted'}>{writeDiagnostic(r)}</p>)}
      {report.screenshot&&<img className="quality-shot" src={'data:image/png;base64,'+report.screenshot} alt={'Test screenshot for revision '+report.version}/>}
      {report.status==='failed'&&report.version===game.draft&&<button onClick={()=>onFix(report.errors.slice(0,3).map(writeDiagnostic))}>Send failure to Genie</button>}
    </article>}
    <h4>Current-process receipts</h4>{evidence.error&&<p className="bad">{evidence.error}</p>}
    {evidence.summary&&!evidence.summary.receipts.length&&<p className="muted">No tests recorded on this server process.</p>}
    <ul className="lines">{evidence.summary?.receipts.slice(0,12).map(r=><li key={r.version+':'+r.mode}><span>v{r.version} · {title[r.mode]}{r.gameplayContract===true?' · scenario checks':r.gameplayContract===false?' · objective unverified':''}</span><b className={r.status==='failed'?'bad':''}>{r.status}</b></li>)}</ul>
  </section>;
}
type HistoryVersion=Version&{parent?:number};
function codeDifference(old:string,next:string){
  if(old===next)return {before:[],after:[],from:1,equal:true,omitted:false};
  const a=old.split('\n'),b=next.split('\n');let first=0,endA=a.length,endB=b.length;
  while(first<endA&&first<endB&&a[first]===b[first])first++;
  while(endA>first&&endB>first&&a[endA-1]===b[endB-1]){endA--;endB--;}
  return {before:a.slice(first,Math.min(endA,first+25)).map(x=>writeDiagnostic(x).slice(0,500)),after:b.slice(first,Math.min(endB,first+25)).map(x=>writeDiagnostic(x).slice(0,500)),from:first+1,equal:false,omitted:endA-first>25||endB-first>25};
}
function knownLayout(layout:unknown){
  const value=typeof layout==='object'&&layout!==null?layout as Record<string,unknown>:{};
  const counts=['added','moved','land','zones'].map(key=>({key,count:Array.isArray(value[key])?(value[key] as unknown[]).length:0}));
  const assets=(Array.isArray(value.added)?value.added:[]).flatMap(item=>item&&typeof item==='object'&&'what' in item&&typeof item.what==='string'&&item.what.startsWith('asset:')?[item.what.slice(6)]:[]);
  return {counts,assets:new Set(assets),spawn:!!value.spawn};
}
export function RevisionExplorer({game,versions,playing,busy,onRestored}:{game:Game;versions:HistoryVersion[];playing?:number;busy:boolean;onRestored(version?:number):void}){
  const [filter,setFilter]=useState(''),[selected,setSelected]=useState<number|null>(null),[diff,setDiff]=useState<{before:Historical;after:Historical}|null>(null),[error,setError]=useState(''),[working,setWorking]=useState(false);
  const evidence=useEvidence(game);
  useEffect(()=>{setSelected(null);setDiff(null);setError('');},[game.id]);
  useEffect(()=>{
    if(selected===null)return;
    const c=new AbortController();setDiff(null);setError('');
    Promise.all([quality<Historical>(game.id,'quality-version?version='+selected,undefined,c.signal),quality<Historical>(game.id,'quality-version?version='+game.draft,undefined,c.signal)]).then(([before,after])=>{if(!c.signal.aborted)setDiff({before,after});},e=>{if(!c.signal.aborted)setError(readable(e));});
    return()=>c.abort();
  },[selected,game.id,game.draft]);
  async function restore(n:number){
    if(!confirm('Create a new draft checkpoint using revision '+n+'? Published games are unchanged.'))return;
    setWorking(true);setError('');try{const g=await quality<Game>(game.id,'quality-restore',{version:n,base:game.draft});onRestored(g.draft);}catch(e){setError(readable(e));}finally{setWorking(false);}
  }
  const d=diff&&codeDifference(diff.before.code,diff.after.code);
  const layoutBefore=diff&&knownLayout(diff.before.layout),layoutAfter=diff&&knownLayout(diff.after.layout);
  const knownAssetsAdded=layoutBefore&&layoutAfter?[...layoutAfter.assets].filter(x=>!layoutBefore.assets.has(x)):[];
  const knownAssetsRemoved=layoutBefore&&layoutAfter?[...layoutBefore.assets].filter(x=>!layoutAfter.assets.has(x)):[];
  return <section className="quality-panel">
    <header><h3>Revision Explorer</h3><span>{versions.length} revisions</span></header>
    <label>Search checkpoints<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Version, author, note"/></label>
    {error&&<p className="bad" role="alert">{error}</p>}
    <ul className="history">{[...versions].reverse().filter(v=>('v'+v.n+' '+v.note+' '+(v.by??'')).toLowerCase().includes(filter.toLowerCase())).map(v=><li className={game.draft===v.n?'current':''} key={v.n}><div><b>v{v.n} · {v.note}</b><small>{v.parent?'From v'+v.parent+' · ':''}{v.by??'Owner'} · {new Date(v.at).toLocaleString()}</small><small>{[v.n===game.draft?'Draft':null,v.n===playing?'On screen':null,v.n===game.live?'Published':null].filter(Boolean).join(' · ')}</small><small>{evidence.summary?.receipts.filter(r=>r.version===v.n).map(r=>title[r.mode]+': '+r.status).join(' · ')}</small></div><div className="quality-actions"><button onClick={()=>setSelected(v.n)} aria-pressed={selected===v.n}>Compare</button>{v.n!==game.draft&&<button disabled={busy||working} onClick={()=>void restore(v.n)}>Restore as new</button>}</div></li>)}</ul>
    {diff&&d&&<article className="quality-card"><h4>v{diff.before.version} compared to draft v{diff.after.version}</h4><small>{diff.before.digest.slice(0,12)} → {diff.after.digest.slice(0,12)}</small><p>{JSON.stringify(diff.before.layout)===JSON.stringify(diff.after.layout)?'Editor layout identical':'Editor layout changed'} · {d.equal?'Source identical':'Source changed at line '+d.from}</p>{!d.equal&&<div className="quality-diff"><pre aria-label="Historical source">{d.before.map(x=>'- '+x).join('\n')}</pre><pre aria-label="Current source">{d.after.map(x=>'+ '+x).join('\n')}</pre></div>}{d.omitted&&<small>Changed excerpt truncated.</small>}{layoutBefore&&layoutAfter&&<><h4>Editor layout</h4><ul className="lines">{layoutBefore.counts.map((v,i)=><li key={v.key}><span>{v.key}</span><span>{v.count} → {layoutAfter.counts[i]?.count??0}</span></li>)}<li><span>Spawn</span><span>{layoutBefore.spawn?'Set':'Default'} → {layoutAfter.spawn?'Set':'Default'}</span></li></ul><p>Known editor asset references: +{knownAssetsAdded.length} / −{knownAssetsRemoved.length}</p>{knownAssetsAdded.map(x=><small key={x}>+ {writeDiagnostic(x)}</small>)}{knownAssetsRemoved.map(x=><small key={x}>− {writeDiagnostic(x)}</small>)}</>}<p className="muted">Dynamic asset references cannot be inferred reliably from source alone.</p></article>}
  </section>;
}
export function ReleaseDesk({game,owner,playing,ready,busy,onChanged}:{game:Game;owner:boolean;playing?:number;ready:boolean;busy:boolean;onChanged():void}){
  const evidence=useEvidence(game),[rooms,setRooms]=useState<Multiplayer|null>(null),[roomError,setRoomError]=useState(''),[checkedAt,setCheckedAt]=useState<number|null>(null),[error,setError]=useState(''),[working,setWorking]=useState(false),[testing,setTesting]=useState<Mode|null>(null);
  const run=useRef<AbortController|null>(null);
  useEffect(()=>()=>run.current?.abort(),[game.id]);
  useEffect(()=>{let gone=false;setRooms(null);setRoomError('');void api.multiplayer(game.id).then(r=>{if(!gone){setRooms(r);setCheckedAt(Date.now());}},e=>{if(!gone)setRoomError(readable(e));});return()=>{gone=true;};},[game.id,game.live]);
  const summary=evidence.summary;
  const exact=summary?.revision===game.draft?summary.receipts.filter(r=>r.version===game.draft&&r.digest===summary.digest):[];
  const passed=exact.some(r=>r.status==='passed')&&!exact.some(r=>r.status!=='passed');
  const blockers=[!owner?'Only the owner may publish':null,!ready||playing!==game.draft?'Exact draft is not ready on screen':null].filter(Boolean);
  async function publish(){
    if(!summary||blockers.length||busy||working)return;
    if(!confirm('Publish v'+game.draft+' for new players?'+(passed?'':' It is tested first, which takes up to a minute.')+' People already playing keep their version.'))return;
    const c=new AbortController(),version=game.draft;run.current=c;setWorking(true);setError('');
    try{
      let digest=summary.digest;
      // The server only publishes a revision with a passing test, so run what is missing or did not pass.
      const again=exact.filter(r=>r.status!=='passed').map(r=>r.mode);
      for(const mode of passed?[]:again.length?again:['solo' as const]){
        setTesting(mode);
        const result=await quality<Result>(game.id,'quality-test',{version,mode,seed:1},c.signal);
        window.dispatchEvent(new CustomEvent('buidl:test-receipt',{detail:game.id}));
        if(result.status!=='passed')throw new Error('Not published. The test '+(result.status==='failed'?'found a problem':'could not run')+': '+(result.errors.slice(0,3).map(writeDiagnostic).join(' · ')||'no details')+(result.status==='failed'?' Ask Genie to fix it, then publish again.':' Try again in a moment.'));
        digest=result.digest;
      }
      setTesting(null);
      await quality<Game>(game.id,'publish',{version,verifiedDigest:digest});onChanged();
    }catch(e){if(!c.signal.aborted){setError(readable(e));evidence.refresh();}}
    finally{if(run.current===c)run.current=null;setTesting(null);setWorking(false);}
  }
  async function offline(){if(!owner||!confirm('Unpublish the live game? New players will no longer be able to join.'))return;setWorking(true);setError('');try{await api.unpublish(game.id);onChanged();}catch(e){setError(readable(e));}finally{setWorking(false);}}
  return <section className="quality-panel" data-tour-release={testing?'running':error&&game.live!==game.draft?'failed':'none'}>
    <header><h3>Release & Share</h3><span>{game.live===null?'Not published':'Live v'+game.live}</span></header>
    <dl className="quality-meta"><dt>Draft</dt><dd>v{game.draft}</dd><dt>On screen</dt><dd>{playing===undefined?'Unavailable':'v'+playing}</dd><dt>Test digest</dt><dd>{summary?.digest.slice(0,16)??'Unavailable'}</dd><dt>Gate</dt><dd>{passed?'Passing browser evidence':'Not verified'}</dd></dl>{summary?.note&&<article className="quality-card"><h4>Revision note</h4><p>{writeDiagnostic(summary.note)}</p></article>}
    {blockers.length>0&&<ul>{blockers.map(b=><li key={b}>{b}</li>)}</ul>}
    {evidence.error&&<p className="bad">{evidence.error}</p>}{error&&<p className="bad" role="alert">{error}</p>}
    {owner&&<button className="primary" data-tour="go" disabled={!!blockers.length||!summary||busy||working||game.live===game.draft} onClick={()=>void publish()}>{testing?'Testing v'+game.draft+'…':working?'Publishing…':game.live===game.draft?'v'+game.draft+' is published':(passed?'Publish v':'Test and publish v')+game.draft}</button>}
    {testing&&<p role="status">A bot is playing v{game.draft} ({title[testing].toLowerCase()}). It is published as soon as it passes. Keep this panel open.</p>}
    {game.live!==null&&<article className="quality-card" data-tour="share"><h4>Player link</h4><ShareLink path={playPath(game)}/><p>{game.unlisted?'Link-only listing':'Listed publicly'} · {game.hosting?.access==='invite'?'Invite-only rooms':'Open rooms'}</p><p>{rooms?rooms.online+' in published-version rooms · checked '+(checkedAt?new Date(checkedAt).toLocaleTimeString():'unknown'):roomError?'Room activity unavailable':'Loading real room activity…'}</p><small>Connected rooms stay on their release and may reconnect during the 30-second grace period. New players use the current release; finish your session before switching.</small>{owner&&<button className="bad" disabled={working||busy} onClick={()=>void offline()}>Take offline</button>}</article>}
    <p className="muted">To roll back, restore a known-good version as a new checkpoint in History, preview and test it, then publish it. No draft hot-handoff is applied to public players.</p>
    <p className="muted">Private draft preview is for authorized builders only. Play-only draft invitations are not available yet.</p>
  </section>;
}
