import { useEffect, useRef, useState } from 'react';
import { api, playPath, type Game, type Playtest, type Version, type Multiplayer, type PlayerProblems } from './api.ts';
import { auth, getToken } from './auth.ts';
import { ShareLink } from './ui.tsx';
import { writeDiagnostic } from './quality-report.ts';
import { BLURB_MAX, GO_BACK, NAME_MAX, NAME_NEEDED, PLAYERS_KEEP, blockerWords, changedDetails, nameMissing, playingWords, testFailedWords, testedWords, unpublishedWords, FIX_HELP, FIX_LABEL, NOT_A_PHONE, TEST_NAMES, notPassedWords, outcomeWords, phoneKeyNote, totalWords, type Outcome } from './release-words.ts';
import './studio-quality.css';

type Mode = 'solo'|'duo'|'mobile';
type Receipt = { version:number; mode:Mode; seed:number; digest:string; status:'passed'|'failed'|'skipped'; at:number; durationMs:number; gameplayContract?:boolean };
type Result = Playtest & Receipt & { players?:number; messages?:Record<string,number> };
type Summary = { revision:number; digest:string; note?:string; receipts:Receipt[] };
type Historical = { version:number; digest:string; code:string; layout:unknown };
const title:Record<Mode,string>={solo:'Alone',duo:'Two players',mobile:'Phone screen'};
const MODES:Mode[]=['solo','duo','mobile'];
const statusOf=(error:unknown)=>(error as {status?:number}|null)?.status;
const readable=(error:unknown)=>error instanceof Error?error.message:String(error);
async function quality<T>(game:string, endpoint:string, body?:object, signal?:AbortSignal):Promise<T>{
  const session=auth.get().session, token=await getToken();
  if(session!==auth.get().session)throw new Error('Your session changed');
  const r=await fetch('/api/games/'+encodeURIComponent(game)+'/'+endpoint,{
    headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},
    method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{}),signal,
  });
  const data=await r.json().catch(e=>{if(r.ok)throw e;return {};});
  if(!r.ok)throw Object.assign(new Error(typeof data.error==='string'?data.error:'Request failed ('+r.status+')'),{status:r.status});
  if(session!==auth.get().session)throw new Error('Your session changed');
  return data as T;
}
/** Who is playing the published game, asked again while the panel is in view. A failed ask keeps the last number. */
function useRooms(game:Game){
  const [state,setState]=useState<{id:string;rooms:Multiplayer|null;error:string;at:number|null}>({id:game.id,rooms:null,error:'',at:null});
  const live=game.live!==null;
  useEffect(()=>{
    let gone=false,asking=false;
    const ask=async()=>{
      if(asking)return;
      asking=true;
      try{const rooms=await api.multiplayer(game.id);if(!gone)setState({id:game.id,rooms,error:'',at:Date.now()});}
      catch(e){if(!gone)setState(s=>s.id===game.id?{...s,error:readable(e)}:{id:game.id,rooms:null,error:readable(e),at:null});}
      finally{asking=false;}
    };
    const look=()=>{if(!document.hidden)void ask();};
    void ask();
    if(!live)return()=>{gone=true;};
    const timer=setInterval(look,10_000);
    window.addEventListener('focus',look);document.addEventListener('visibilitychange',look);
    return()=>{gone=true;clearInterval(timer);window.removeEventListener('focus',look);document.removeEventListener('visibilitychange',look);};
  },[game.id,game.live,live]);
  return state.id===game.id?state:{id:game.id,rooms:null,error:'',at:null};
}
function useEvidence(game:Game){
  const [summary,setSummary]=useState<Summary|null>(null),[error,setError]=useState(''),[refresh,again]=useState(0);
  useEffect(()=>{const c=new AbortController();setSummary(null);setError('');void quality<Summary>(game.id,'quality',undefined,c.signal).then(s=>{if(!c.signal.aborted)setSummary(s);},e=>{if(!c.signal.aborted)setError(readable(e));});return()=>c.abort();},[game.id,game.draft,refresh]);
  useEffect(()=>{const changed=(e:Event)=>{if((e as CustomEvent).detail===game.id)again(n=>n+1);};window.addEventListener('buidl:test-receipt',changed);return()=>window.removeEventListener('buidl:test-receipt',changed);},[game.id]);
  return {summary,error,refresh:()=>again(n=>n+1)};
}
/** Problems players had in the published version, asked for when the panel opens and when you come back to the page. */
function usePlayerProblems(game:Game){
  const [state,setState]=useState<{id:string;found:PlayerProblems}|null>(null),[refresh,again]=useState(0);
  useEffect(()=>{
    let gone=false;
    const ask=()=>{if(game.live!==null&&!document.hidden)void api.problems(game.id).then(found=>{if(!gone)setState({id:game.id,found});},()=>{});};
    const changed=(e:Event)=>{if((e as CustomEvent).detail===game.id)again(n=>n+1);};
    ask();
    window.addEventListener('focus',ask);window.addEventListener('buidl:problems',changed);
    return()=>{gone=true;window.removeEventListener('focus',ask);window.removeEventListener('buidl:problems',changed);};
  },[game.id,game.live,refresh]);
  // never another game's, or an older release's
  const found=state&&state.id===game.id&&state.found.version===game.live?state.found:null;
  return found&&found.problems.length?found:null;
}
function ago(at:number){
  const minutes=Math.floor((Date.now()-at)/60_000),say=(n:number,unit:string)=>n+' '+unit+(n===1?'':'s')+' ago';
  return minutes<1?'just now':minutes<60?say(minutes,'minute'):minutes<1440?say(Math.floor(minutes/60),'hour'):say(Math.floor(minutes/1440),'day');
}
const times=(n:number)=>n===1?'once':n+' times';
function PlayerTroubles({game,onFix}:{game:Game;onFix(errors:string[]):void}){
  const found=usePlayerProblems(game),[error,setError]=useState('');
  if(!found)return null;
  async function clear(){
    setError('');
    try{await api.clearProblems(game.id);window.dispatchEvent(new CustomEvent('buidl:problems',{detail:game.id}));}
    catch(e){setError(readable(e));}
  }
  return <section className="quality-problems" aria-label="Problems players had">
    <h4>Problems players had in v{found.version}</h4>
    <small>These words came from players' browsers. Read them before you use them.</small>
    <ul>{found.problems.map(p=><li key={p.message}><span>“<bdi>{p.message}</bdi>”</span><small>Reported {times(p.count)}, last {ago(p.last)}</small></li>)}</ul>
    {found.others>0&&<small>Other problems were reported {times(found.others)}.</small>}
    {game.draft>found.version!&&<p>Your draft v{game.draft} may already fix this. Players get it when you publish.</p>}
    <div className="row wrap">{found.canFix&&<button type="button" onClick={()=>onFix(found.problems.map(p=>p.message))}>Ask the genie to fix it</button>}<button type="button" onClick={()=>void clear()}>Clear the list</button></div>
    {error&&<p className="bad" role="alert">{error}</p>}
  </section>;
}
type Sequence = { game:string; version:number; lines:Record<Mode,Outcome>; fix:string[]; keys:string; unchecked:boolean; done:boolean; stopped:boolean };
/** What one finished run means. A run that could not happen is never a pass, and never the game's fault. */
function outcomeOf(result:Result):Outcome{
  if(result.status==='passed')return {state:'works'};
  if(result.status==='failed')return {state:'problem',why:writeDiagnostic(result.errors[0]??'no details').slice(0,300)};
  return {state:'untested',why:'the test browser could not run this game. Try again in a moment.'};
}
function FixOffer({onFix}:{onFix():void}){
  return <div className="quality-fix"><button type="button" onClick={onFix}>{FIX_LABEL}</button><small>{FIX_HELP}</small></div>;
}
export function PlaytestLab({game,onFix,onCompleted}:{game:Game;onFix(errors:string[]):void;onCompleted?:(report:Playtest)=>void}){
  const [mode,setMode]=useState<Mode>('solo'),[seed,setSeed]=useState('1'),[report,setReport]=useState<Result|null>(null),[running,setRunning]=useState<{version:number;all:boolean}|null>(null),[note,setNote]=useState(''),[sequence,setSequence]=useState<Sequence|null>(null);
  // One controller for both buttons: the server lets a person run one bot at a time.
  const controller=useRef<{abort:AbortController;all:boolean}|null>(null),draft=useRef(game.draft);
  draft.current=game.draft;
  const evidence=useEvidence(game);
  useEffect(()=>()=>{controller.current?.abort.abort();controller.current=null;setRunning(null);},[game.id]);
  useEffect(()=>{if(controller.current?.all){controller.current.abort.abort();controller.current=null;setRunning(null);}},[game.draft]);
  async function one(version:number,mode:Mode,seed:number,signal:AbortSignal){
    const result=await quality<Result>(game.id,'quality-test',{version,mode,seed},signal);
    if(!signal.aborted)window.dispatchEvent(new CustomEvent('buidl:test-receipt',{detail:game.id}));
    return result;
  }
  async function testGame(){
    if(controller.current)return;
    const job={abort:new AbortController(),all:true},signal=job.abort.signal,version=game.draft;controller.current=job;
    let next:Sequence={game:game.id,version,lines:{solo:{state:'waiting'},duo:{state:'waiting'},mobile:{state:'waiting'}},fix:[],keys:'',unchecked:false,done:false,stopped:false};
    const show=(mode:Mode,line:Outcome)=>{next={...next,lines:{...next.lines,[mode]:line}};setSequence(next);};
    const current=()=>!signal.aborted&&controller.current===job&&draft.current===version;
    setRunning({version,all:true});setSequence(next);setReport(null);setNote('');
    let resting='',failed=false;
    for(const mode of MODES){
      if(!current())break;
      if(resting){show(mode,{state:'untested',why:resting});continue;}
      show(mode,{state:'testing'});
      try{
        const result=await one(version,mode,1,signal);
        if(!current())break;
        if(result.status==='failed')next={...next,fix:[...next.fix,...result.errors.slice(0,1).map(e=>(mode==='solo'?'':title[mode]+': ')+writeDiagnostic(e))]};
        const phone=mode==='mobile'?result.gameplay?.checks.find(c=>c.name==='Phone controls'):undefined;
        if(phone)next={...next,keys:phoneKeyNote(writeDiagnostic(phone.detail))};
        if(result.gameplay&&!result.gameplay.contract)next={...next,unchecked:true};
        // The studio keeps the last report it is given, so nothing may cover up a failure.
        if(!failed&&result.status!=='skipped')onCompleted?.(result);
        failed||=result.status==='failed';
        show(mode,outcomeOf(result));
      }catch(e){
        if(!current())break;
        if(statusOf(e)===503)resting=readable(e);
        show(mode,{state:'untested',why:readable(e)});
      }
    }
    if(controller.current!==job)return; // stopped, or the panel moved on
    controller.current=null;setRunning(null);setSequence({...next,done:true});
  }
  async function start(){
    if(controller.current)return;
    const n=Number(seed);
    if(!Number.isSafeInteger(n)||n<1||n>2147483646){setNote('Seed must be an integer between 1 and 2147483646.');return;}
    const job={abort:new AbortController(),all:false},signal=job.abort.signal,version=game.draft;controller.current=job;setRunning({version,all:false});setNote('');setReport(null);
    try{
      const result=await one(version,mode,n,signal);
      if(signal.aborted||controller.current!==job)return;
      setReport(result);onCompleted?.(result);
    }catch(e){if(!signal.aborted)setNote(readable(e));}
    finally{if(controller.current===job){controller.current=null;setRunning(null);}}
  }
  /** Ends the request, which also ends the run on the server. Nothing is recorded for it. */
  function stop(){
    const job=controller.current;
    if(!job)return;
    job.abort.abort();controller.current=null;setRunning(null);
    if(!job.all){setNote('Cancelled. No passing receipt is recorded.');return;}
    setSequence(s=>s&&{...s,done:true,stopped:true,lines:Object.fromEntries(MODES.map(m=>[m,s.lines[m].state==='waiting'||s.lines[m].state==='testing'?{state:'untested',why:'you pressed Stop.'}:s.lines[m]])) as Record<Mode,Outcome>});
  }
  // Results belong to the version they tested, and are not shown for any other.
  const shown=sequence&&sequence.game===game.id&&sequence.version===game.draft?sequence:null;
  return <section className="quality-panel">
    <header><h3>Test my game</h3><span>Draft v{game.draft}</span></header>
    <p className="muted">A test robot plays your game alone, with two players and on a phone screen. Public rooms and player saves are not touched.</p>
    <PlayerTroubles game={game} onFix={onFix}/>
    <div className="row wrap"><button type="button" className="primary" disabled={running!==null} onClick={()=>void testGame()}>Test my game</button>{running?.all&&<button type="button" onClick={stop}>Stop</button>}</div>
    {shown&&<>
      <ul className="quality-results">{MODES.map(m=><li key={m} data-state={shown.lines[m].state}><strong>{title[m]}</strong><span className={shown.lines[m].state==='problem'?'bad':shown.lines[m].state==='works'?'quality-pass':'muted'}>{outcomeWords(shown.lines[m])}</span>
        {m==='mobile'&&<small>{NOT_A_PHONE}</small>}
        {m==='mobile'&&shown.keys&&<small>{shown.keys}</small>}
      </li>)}</ul>
      <p role="status">{totalWords(MODES.map(m=>shown.lines[m]),shown.version,shown.done,shown.stopped)}</p>
      {shown.done&&shown.unchecked&&<small>Whether the game can be won: Not checked.</small>}
      {shown.done&&shown.fix.length>0&&<FixOffer onFix={()=>onFix(shown.fix.slice(0,3))}/>}
    </>}
    {sequence&&sequence.game===game.id&&!shown&&<p role="status">Your game changed, so these results are gone. Press Test my game to test v{game.draft}.</p>}
    <details className="quality-tech"><summary>Technical details</summary>
    <label>Test mode <select value={mode} disabled={running!==null} onChange={e=>setMode(e.target.value as Mode)}>{Object.entries(title).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>Input seed <input min={1} max={2147483646} type="number" value={seed} disabled={running!==null||mode==='duo'} onChange={e=>setSeed(e.target.value)}/></label>
    <small className="muted">{mode==='duo'?'Two isolated copies exchange simulated room messages; this is not a production-network test.':mode==='mobile'?NOT_A_PHONE:'Repeats seeded input choices; elapsed timing and game randomness may differ.'}</small>
    <div className="row wrap">{running&&!running.all?<button type="button" onClick={stop}>Cancel test</button>:<button type="button" disabled={running!==null} onClick={()=>void start()}>Run v{game.draft}</button>}</div>
    {running&&!running.all&&<p role="status">Testing immutable v{running.version}…</p>}
    {note&&<p role="status">{note}</p>}
    {report&&<article className="quality-card">
      <h4>{report.status==='passed'?'Passed':report.status==='failed'?'Failed':'Skipped'} · v{report.version}{report.version!==game.draft?' (older draft)':''}</h4>
      <small>{title[report.mode]} · {(report.durationMs/1000).toFixed(1)} s · digest {report.digest.slice(0,12)}</small>
      {report.stats&&<p>{report.stats.fps} fps · {report.stats.calls} draw calls · {report.stats.triangles.toLocaleString()} triangles</p>}
      {report.players!==undefined&&<p>{report.players} simulated clients · {Object.values(report.messages??{}).reduce((n,v)=>n+v,0)} simulated messages</p>}
      {report.gameplay?<section aria-label="Gameplay evidence" className="quality-gameplay">
        <h5>Gameplay evidence</h5>
        <p className="muted">{report.gameplay.contract?'Game-defined scenarios were checked with real browser input.':'No game-defined objective checks. Input observations do not establish that the game is winnable.'} {report.gameplay.samples} samples. This is not a full playthrough or artwork review.</p>
        <ul className="quality-checks">{report.gameplay.checks.map((check,i)=><li key={i}><div><strong>{writeDiagnostic(check.name)}</strong><span className={check.status==='failed'?'bad':check.status==='passed'?'quality-pass':'muted'}>{check.status==='passed'?'Observed':check.status==='failed'?'Failed':'Not checked'}</span></div><small>{writeDiagnostic(check.detail)}</small></li>)}</ul>
      </section>:report.mode!=='duo'&&<p className="muted">No gameplay evidence available. Only the reported browser checks were assessed.</p>}
      {report.autonomousQA&&<section aria-label="Autonomous QA evidence" className="quality-gameplay">
        <h5>Autonomous QA evidence</h5>
        <p className="muted">{report.autonomousQA.actions} input actions · {report.autonomousQA.samples} samples. {report.autonomousQA.contract?'Checks target declared obstacle, reach, or jump expectations.':'Exploration observations are advisory.'} Not a complete playthrough.</p>
        <ul className="quality-checks">{report.autonomousQA.checks.map((check,i)=><li key={i}><div><strong>{writeDiagnostic(check.name)}</strong><span className={check.status==='failed'?'bad':check.status==='passed'?'quality-pass':'muted'}>{check.status==='passed'?'Observed':check.status==='failed'?'Failed':'Not checked'}</span></div><small>{writeDiagnostic(check.detail)}</small></li>)}</ul>
      </section>}
      {report.sync&&<section aria-label="Synchronization evidence" className="quality-gameplay"><h5>Synchronization evidence</h5><p className={report.sync.status==='failed'?'bad':'muted'}>{report.sync.status==='passed'?'Observed':report.sync.status==='failed'?'Failed':'Not checked'} · {report.sync.samples} samples. {writeDiagnostic(report.sync.detail)} Isolated simulated room, not a production-network guarantee.</p></section>}
      {report.errors.map((r,i)=><p key={i} className={report.status==='failed'?'bad':'muted'}>{writeDiagnostic(r)}</p>)}
      {report.screenshot&&<img className="quality-shot" src={'data:image/png;base64,'+report.screenshot} alt={'Test screenshot for revision '+report.version}/>}
      {report.status==='failed'&&report.version===game.draft&&<FixOffer onFix={()=>onFix(report.errors.slice(0,3).map(writeDiagnostic))}/>}
    </article>}
    <h4>Tests since the server last started</h4>{evidence.error&&<p className="bad">{evidence.error}</p>}
    {evidence.summary&&!evidence.summary.receipts.length&&<p className="muted">No tests since the server last started.</p>}
    <ul className="lines">{evidence.summary?.receipts.slice(0,12).map(r=><li key={r.version+':'+r.mode}><span>v{r.version} · {title[r.mode]}{r.gameplayContract===true?' · scenario checks':r.gameplayContract===false?' · objective not checked':''}</span><b className={r.status==='failed'?'bad':''}>{r.status}</b></li>)}</ul>
    </details>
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
    if(!confirm('Bring back version '+n+' as your new draft? The published game does not change.'))return;
    setWorking(true);setError('');try{const g=await quality<Game>(game.id,'quality-restore',{version:n,base:game.draft});onRestored(g.draft);}catch(e){setError(readable(e));}finally{setWorking(false);}
  }
  const d=diff&&codeDifference(diff.before.code,diff.after.code);
  const layoutBefore=diff&&knownLayout(diff.before.layout),layoutAfter=diff&&knownLayout(diff.after.layout);
  const knownAssetsAdded=layoutBefore&&layoutAfter?[...layoutAfter.assets].filter(x=>!layoutBefore.assets.has(x)):[];
  const knownAssetsRemoved=layoutBefore&&layoutAfter?[...layoutBefore.assets].filter(x=>!layoutAfter.assets.has(x)):[];
  return <section className="quality-panel">
    <header><h3>Versions of your game</h3><span>{versions.length} {versions.length===1?'version':'versions'}</span></header>
    <label>Find a version<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Version, author, note"/></label>
    {error&&<p className="bad" role="alert">{error}</p>}
    <ul className="history">{[...versions].reverse().filter(v=>('v'+v.n+' '+v.note+' '+(v.by??'')).toLowerCase().includes(filter.toLowerCase())).map(v=><li className={game.draft===v.n?'current':''} key={v.n}><div><b>v{v.n} · {v.note}</b><small>{v.parent?'From v'+v.parent+' · ':''}{v.by??'Owner'} · {new Date(v.at).toLocaleString()}</small><small>{[v.n===game.draft?'Draft':null,v.n===playing?'On screen':null,v.n===game.live?'Published':null].filter(Boolean).join(' · ')}</small><small>{evidence.summary?.receipts.filter(r=>r.version===v.n).map(r=>title[r.mode]+': '+r.status).join(' · ')}</small></div><div className="quality-actions"><button onClick={()=>setSelected(v.n)} aria-pressed={selected===v.n}>Compare</button>{v.n!==game.draft&&<button disabled={busy||working} onClick={()=>void restore(v.n)}>Restore as new</button>}</div></li>)}</ul>
    {diff&&d&&<article className="quality-card"><h4>v{diff.before.version} compared to draft v{diff.after.version}</h4><small>{diff.before.digest.slice(0,12)} → {diff.after.digest.slice(0,12)}</small><p>{JSON.stringify(diff.before.layout)===JSON.stringify(diff.after.layout)?'Editor layout identical':'Editor layout changed'} · {d.equal?'Source identical':'Source changed at line '+d.from}</p>{!d.equal&&<div className="quality-diff"><pre aria-label="Historical source">{d.before.map(x=>'- '+x).join('\n')}</pre><pre aria-label="Current source">{d.after.map(x=>'+ '+x).join('\n')}</pre></div>}{d.omitted&&<small>Changed excerpt truncated.</small>}{layoutBefore&&layoutAfter&&<><h4>Editor layout</h4><ul className="lines">{layoutBefore.counts.map((v,i)=><li key={v.key}><span>{v.key}</span><span>{v.count} → {layoutAfter.counts[i]?.count??0}</span></li>)}<li><span>Spawn</span><span>{layoutBefore.spawn?'Set':'Default'} → {layoutAfter.spawn?'Set':'Default'}</span></li></ul><p>Known editor asset references: +{knownAssetsAdded.length} / −{knownAssetsRemoved.length}</p>{knownAssetsAdded.map(x=><small key={x}>+ {writeDiagnostic(x)}</small>)}{knownAssetsRemoved.map(x=><small key={x}>− {writeDiagnostic(x)}</small>)}</>}<p className="muted">Dynamic asset references cannot be inferred reliably from source alone.</p></article>}
  </section>;
}
export function ReleaseDesk({game,owner,playing,ready,busy,onChanged,onFix}:{game:Game;owner:boolean;playing?:number;ready:boolean;busy:boolean;onChanged():void;onFix?:(errors:string[])=>void}){
  const evidence=useEvidence(game),{rooms,error:roomError,at:checkedAt}=useRooms(game),[failed,setFailed]=useState<{id:string;version:number;errors:string[]}|null>(null),[error,setError]=useState(''),[working,setWorking]=useState(false),[testing,setTesting]=useState<Mode|null>(null);
  const troubles=usePlayerProblems(game);
  const run=useRef<AbortController|null>(null),going=useRef(false),nameField=useRef<HTMLInputElement>(null);
  // Only what was typed is kept: an untouched field follows the game, and typed words outlast its refreshes.
  const [typed,setTyped]=useState<{id:string;name?:string;blurb?:string}>({id:game.id}),[noName,setNoName]=useState(false);
  const mine=typed.id===game.id?typed:{id:game.id},name=mine.name??game.title,blurb=mine.blurb??game.blurb??'';
  const naming=owner&&!game.slug;
  useEffect(()=>()=>run.current?.abort(),[game.id]);
  const summary=evidence.summary;
  const exact=summary?.revision===game.draft?summary.receipts.filter(r=>r.version===game.draft&&r.digest===summary.digest):[];
  const passed=exact.some(r=>r.status==='passed')&&!exact.some(r=>r.status!=='passed');
  const blockers=blockerWords(owner,ready&&playing===game.draft),notYet=unpublishedWords(game.live,game.draft);
  const stuck=exact.filter(r=>r.status!=='passed');
  async function publish(){
    if(!summary||blockers.length||busy||working||going.current)return;
    if(naming&&nameMissing(name)){setNoName(true);setError('');nameField.current?.focus();return;}
    if(!confirm('Publish v'+game.draft+' for new players?'+(passed?'':' It is tested first, which takes up to a minute.')+' People already playing keep their version.'))return;
    const c=new AbortController(),version=game.draft;run.current=c;going.current=true;setWorking(true);setError('');setFailed(null);
    try{
      // The link is made from the name, so the name is saved before the first publish. It makes no new version.
      const details=naming?changedDetails(game,name,blurb):null;
      if(details){
        try{await api.details(game.id,details);}catch(e){throw new Error('Not published. The name could not be saved: '+readable(e));}
        onChanged();
        if(c.signal.aborted)return;
      }
      let digest=summary.digest;
      // The server only publishes a revision with a passing test, so run what is missing or did not pass.
      const again=exact.filter(r=>r.status!=='passed').map(r=>r.mode);
      for(const mode of passed?[]:again.length?again:['solo' as const]){
        setTesting(mode);
        const result=await quality<Result>(game.id,'quality-test',{version,mode,seed:1},c.signal);
        window.dispatchEvent(new CustomEvent('buidl:test-receipt',{detail:game.id}));
        if(result.status!=='passed'){
          const errors=result.errors.slice(0,3).map(writeDiagnostic);
          if(result.status==='failed')setFailed({id:game.id,version,errors});
          throw new Error(testFailedWords(result.status,errors,!!onFix,TEST_NAMES[mode]));
        }
        digest=result.digest;
      }
      setTesting(null);
      try{await quality<Game>(game.id,'publish',{version,verifiedDigest:digest});}
      catch(e){
        if(statusOf(e)!==409)throw e;
        // A test that did not pass since the panel last looked, say on another screen: name it.
        const now=await quality<Summary>(game.id,'quality',undefined,c.signal);
        const bad=now.receipts.find(r=>r.version===version&&r.digest===digest&&r.status!=='passed');
        if(!bad)throw e;
        throw new Error('Not published. '+notPassedWords(TEST_NAMES[bad.mode],bad.status,version));
      }
      onChanged();
    }catch(e){if(!c.signal.aborted){setError(readable(e));evidence.refresh();}}
    finally{if(run.current===c)run.current=null;going.current=false;setTesting(null);setWorking(false);}
  }
  async function offline(){if(!owner||!confirm('Unpublish the live game? New players will no longer be able to join.'))return;setWorking(true);setError('');try{await api.unpublish(game.id);onChanged();}catch(e){setError(readable(e));}finally{setWorking(false);}}
  return <section className="quality-panel" data-tour-release={testing?'running':error&&game.live!==game.draft?'failed':'none'}>
    <header><h3>Release & Share</h3><span>{game.live===null?'Not published':'Live v'+game.live}</span></header>
    <dl className="quality-meta"><dt>Your version</dt><dd>v{game.draft}</dd><dt>On screen</dt><dd>{playing===undefined?'Still loading':'v'+playing}</dd><dt>Tested</dt><dd>{testedWords(summary,game.draft,!!evidence.error)}</dd></dl>{summary?.note&&<article className="quality-card"><h4>What changed</h4><p>{writeDiagnostic(summary.note)}</p></article>}
    {troubles&&<p className="bad">Players had problems in v{troubles.version}. Look in Test my game.</p>}
    {blockers.length>0&&<ul>{blockers.map(b=><li key={b}>{b}</li>)}</ul>}
    {evidence.error&&<p className="bad">{evidence.error}</p>}
    {naming?<>
      <label>Name<input ref={nameField} value={name} maxLength={NAME_MAX} disabled={working} aria-invalid={noName} onChange={e=>{setNoName(false);setTyped({...mine,name:e.target.value});}}/></label>
      {noName&&<p className="bad" role="alert">{NAME_NEEDED}</p>}
      <label>What is it? (optional)<textarea rows={2} value={blurb} maxLength={BLURB_MAX} disabled={working} onChange={e=>setTyped({...mine,blurb:e.target.value})}/></label>
      <small>The link is made from the name.</small>
    </>:owner&&<p>Name: <b>{game.title}</b><br/><small>You can change it in Details. The link stays the same unless you change it there too.</small></p>}
    {owner&&<button className="primary" data-tour="go" disabled={!!blockers.length||!summary||busy||working||game.live===game.draft} onClick={()=>void publish()}>{testing?'Testing v'+game.draft+'…':working?'Publishing…':game.live===game.draft?'v'+game.draft+' is published':(passed?'Publish v':'Test and publish v')+game.draft}</button>}
    {!working&&!error&&game.live!==game.draft&&stuck.map(r=><p key={r.mode} className="bad">{notPassedWords(TEST_NAMES[r.mode],r.status,r.version)} Publishing runs it again first.</p>)}
    {error&&<p className="bad" role="alert">{error}</p>}
    {onFix&&failed&&failed.id===game.id&&failed.version===game.draft&&<FixOffer onFix={()=>onFix(failed.errors)}/>}
    {testing&&<p role="status">A bot is playing v{game.draft} ({TEST_NAMES[testing]}). It is published as soon as it passes. Keep this panel open.</p>}
    {game.live!==null&&<article className="quality-card" data-tour="share"><h4>Player link</h4><ShareLink path={playPath(game)}/><p>{game.unlisted?'Link-only listing':'Listed publicly'} · {game.hosting?.access==='invite'?'Invite-only rooms':'Open rooms'}</p><p>{rooms?playingWords(rooms.online):roomError?'We could not check who is playing.':'Checking who is playing…'}</p><small>{PLAYERS_KEEP}</small>{owner&&<button className="bad" disabled={working||busy} onClick={()=>void offline()}>Take offline</button>}</article>}
    {owner&&notYet&&<p className="muted">{notYet}</p>}
    <p className="muted">{GO_BACK}</p>
    <details className="quality-tech"><summary>Technical details</summary>
      <dl className="quality-meta"><dt>Test digest</dt><dd>{summary?.digest.slice(0,16)??'Unavailable'}</dd>{game.live!==null&&<><dt>Rooms checked</dt><dd>{checkedAt?new Date(checkedAt).toLocaleTimeString():'Not yet'}</dd></>}</dl>
      {exact.length?<ul className="lines">{exact.map(r=><li key={r.mode}><span>v{r.version} · {title[r.mode]} · {new Date(r.at).toLocaleTimeString()}</span><b className={r.status==='failed'?'bad':''}>{r.status}</b></li>)}</ul>:<p className="muted">No test receipt for v{game.draft}.</p>}
    </details>
  </section>;
}
