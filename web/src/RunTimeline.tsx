import { useState } from 'react';
import { api } from './api.ts';
import { resolveCandidate, syncWishRuns, type Run } from './runs.ts';
import { friendlyRunStatus } from './run-status.ts';
import { describeRunEvent, plainSteps, secondsUsed, serverWords, statusWords, technicalEvent, timeWords, workSeconds } from './run-words.ts';
import type { CandidateReview, RunReceipt } from '../../genie/run-contract.ts';

/** One contiguous comparison with common unchanged head/tail omitted. No source truncation. */
export function compareCode(before:string,after:string) {
  const a=before.split('\n'),b=after.split('\n'); let head=0,tail=0;
  while(head<a.length&&head<b.length&&a[head]===b[head]) head++;
  while(tail<a.length-head&&tail<b.length-head&&a[a.length-1-tail]===b[b.length-1-tail]) tail++;
  return {line:head+1,removed:a.slice(head,a.length-tail),added:b.slice(head,b.length-tail),unchanged:head+tail};
}
const short=(wish:string)=>wish.length>70?`${wish.slice(0,70)}…`:wish;
function TryAgain({disabled,onClick}:{disabled:boolean;onClick():void}) {
  return <div><button type="button" disabled={disabled} onClick={onClick}>Try this wish again</button> <small>Puts it back in the wish box. You press the button to send it.</small></div>;
}
/** The changes waiting for a yes or a no: what they do first, the code only for who opens it. */
export function CandidateCheck({candidate,draft,busy,running,onUse,onRefuse,onLater,onRetry}:{candidate:CandidateReview;draft:number;busy:string;running:boolean;onUse():void;onRefuse():void;onLater():void;onRetry?():void}) {
  const diff=compareCode(candidate.before,candidate.after);
  const moved=candidate.base!==draft;
  return <section className="creator-candidate" aria-label="Check these changes"><h4>Check these changes</h4><p>{candidate.summary}</p>
    {moved&&!busy&&<p className="bad">Your game changed after this wish started, so these changes cannot be used. Try the wish again.</p>}
    <div className="creator-composer-actions"><button type="button" className="primary" disabled={!!busy||running||moved} onClick={onUse}>Use these changes</button><button type="button" disabled={!!busy} onClick={onRefuse}>No thanks</button><button type="button" disabled={!!busy} onClick={onLater}>Decide later</button></div>
    {busy&&<p role="status">{busy}</p>}
    {moved&&!busy&&onRetry&&<TryAgain disabled={running} onClick={onRetry}/>}
    <small>This changes your draft only. Players see it after you publish.</small>
    <details><summary>Show the code</summary>
      {candidate.tweaks&&<><p>Settings</p><pre>{JSON.stringify(candidate.tweaks,null,2)}</pre></>}
      <p className="muted">The part that differs starts at line {diff.line}. Lines before: {diff.removed.length}. Lines after: {diff.added.length}. Lines that stay the same and are not shown: {diff.unchanged}.</p>
      <p>Before</p><pre className="creator-diff-before">{diff.removed.join('\n')||'(no lines)'}</pre><p>After</p><pre className="creator-diff-after">{diff.added.join('\n')||'(no lines)'}</pre>
    </details>
  </section>;
}
export function RunTimeline({gameId,draft,playing,run,onRetry}:{gameId:string;draft:number;playing?:number;run:Run;onRetry(r:RunReceipt):void}) {
  const [candidate,setCandidate]=useState<CandidateReview|null>(null);
  const [busy,setBusy]=useState<{id:string;doing:string}|null>(null); const [error,setError]=useState('');
  const act=async(id:string,doing:string,call:()=>Promise<void>)=>{setBusy({id,doing});setError('');try{await call();}catch(e){setError(serverWords(e instanceof Error?e.message:String(e)));}finally{setBusy(null);}};
  const refuse=(id:string)=>void act(id,'Saying no thanks…',async()=>{await resolveCandidate(gameId,id,false);if(candidate?.id===id)setCandidate(null);});
  const receipts=run.receipts??[];
  const asked=candidate&&receipts.find(r=>r.id===candidate.id);
  return <section className="creator-run-timeline" aria-label="Your wishes" style={{overflowWrap:'anywhere'}}>
    <h3>Your wishes</h3>
    <p className="muted">A wish keeps going if you close this page. If the server restarts, a wish can be cut off, and you can send it again.</p>
    {error&&<p className="bad" role="alert">{error}</p>}
    {run.running&&<p role="status">{serverWords(friendlyRunStatus(run.status))||'Working…'}</p>}
    {candidate&&<CandidateCheck candidate={candidate} draft={draft} busy={busy?(busy.id===candidate.id?busy.doing:'Please wait…'):''} running={run.running}
      onUse={()=>void act(candidate.id,'Using these changes…',async()=>{document.querySelector('.creator-viewport')?.scrollIntoView({block:'nearest'});/* browsers rest a game that is off screen, and then the update never starts */await resolveCandidate(gameId,candidate.id,true);setCandidate(null);})}
      onRefuse={()=>refuse(candidate.id)} onLater={()=>setCandidate(null)} onRetry={asked?()=>onRetry(asked):undefined}/>}
    {!receipts.length&&<p className="muted">No wishes yet. Type one in the wish box to start.</p>}
    {receipts.slice(0,20).map((r,index)=>{const worked=workSeconds(r);return <details key={r.id} open={index===0||r.status==='working'||r.status==='review'} className="creator-run-item"><summary><b>{statusWords(r.status)}</b> · {short(r.prompt)}</summary>
      <p>{r.prompt}</p>
      <small>Made {new Date(r.started).toLocaleString()}{worked===undefined?'':` · took ${timeWords(worked)}`}{r.version?` · saved as version ${r.version}`:''}</small>
      <ol className="creator-events">{plainSteps(r.events).map(e=>{const words=describeRunEvent(e.event);return <li key={e.seq} className={e.event.type==='error'?'bad':''}><small>{new Date(e.at).toLocaleTimeString()}</small><div>{words.what}</div>{words.said&&<div>{words.said}</div>}{!!words.more.length&&<details><summary>More problems ({words.more.length})</summary>{words.more.map((m,i)=><div key={i}>{m}</div>)}</details>}</li>;})}</ol>
      {r.status==='working'&&<button type="button" disabled={!!busy} onClick={()=>void act(r.id,'Stopping this wish…',async()=>{await api.cancelWishRun(gameId,r.id);await syncWishRuns(gameId);})}>Stop this wish</button>}
      {r.status==='review'&&<div className="creator-composer-actions"><button type="button" disabled={!!busy} onClick={()=>void act(r.id,'Getting the changes…',async()=>setCandidate(await api.wishCandidate(gameId,r.id)))}>See what changes</button><button type="button" disabled={!!busy} onClick={()=>refuse(r.id)}>No thanks</button></div>}
      {busy?.id===r.id&&candidate?.id!==r.id&&<p role="status">{busy.doing}</p>}
      {['failed','cancelled','interrupted','rejected'].includes(r.status)&&<TryAgain disabled={run.running} onClick={()=>onRetry(r)}/>}
    </details>;})}
    <details className="creator-technical"><summary>Technical details</summary>
      <p>A wish you grant from the wish board stops if you close this page.</p>
      <p>Wishes are not repeated by themselves. Only an Adaptive Studio roadmap you approved can continue within your project limits, and going on the next day needs your yes.</p>
      <p>Current draft v{draft}; playing {playing?`v${playing}`:'not ready'}.{candidate?` Open candidate ${candidate.id} from base v${candidate.base}.`:''}</p>
      {receipts.slice(0,20).map(r=><details key={r.id}><summary>{short(r.prompt)}</summary>
        <small>Run {r.id} · {r.status} · base v{r.base} · {secondsUsed(r.started,r.updated)} s recorded</small>
        <ol className="creator-events">{r.events.map(e=><li key={e.seq}><small>{new Date(e.at).toLocaleTimeString()} · {e.event.type}</small><div>{technicalEvent(e.event)}</div></li>)}</ol>
      </details>)}
      {!!run.items.length&&<><p>Current tab stream (including legacy grants)</p><ol className="creator-events">{run.items.slice(-30).map(i=><li key={i.key} className={i.kind==='error'?'bad':''}><small>{i.kind}</small><div>{i.text}</div></li>)}</ol></>}
    </details>
  </section>;
}
