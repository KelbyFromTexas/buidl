import { useState } from 'react';
import { api } from './api.ts';
import { resolveCandidate, syncWishRuns, type Run } from './runs.ts';
import { friendlyRunStatus } from './run-status.ts';
import type { CandidateReview, RunEvent, RunReceipt } from '../../genie/run-contract.ts';

export function describeRunEvent(event: RunEvent): string {
  if (event.type==='route') return `Route: ${event.route}${event.model ? ` · ${event.model}` : ''}`;
  if (event.type==='test') return event.ok?'Playtest passed':`Playtest failed: ${event.errors.join('\n')}`;
  if (event.type==='done') return `${event.version ? `Saved v${event.version} · ` : ''}${event.summary}`;
  if (event.type==='review') return `Candidate ready for review · ${event.summary}`;
  if (event.type==='error') return event.message;
  return event.text;
}
/** One contiguous comparison with common unchanged head/tail omitted. No source truncation. */
export function compareCode(before:string,after:string) {
  const a=before.split('\n'),b=after.split('\n'); let head=0,tail=0;
  while(head<a.length&&head<b.length&&a[head]===b[head]) head++;
  while(tail<a.length-head&&tail<b.length-head&&a[a.length-1-tail]===b[b.length-1-tail]) tail++;
  return {line:head+1,removed:a.slice(head,a.length-tail),added:b.slice(head,b.length-tail),unchanged:head+tail};
}
export function RunTimeline({gameId,draft,playing,run,onRetry}:{gameId:string;draft:number;playing?:number;run:Run;onRetry(r:RunReceipt):void}) {
  const [candidate,setCandidate]=useState<CandidateReview|null>(null);
  const [busy,setBusy]=useState(''); const [error,setError]=useState('');
  const act=async(id:string,call:()=>Promise<void>)=>{setBusy(id);setError('');try{await call();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy('');}};
  const receipts=run.receipts??[];
  const diff=candidate&&compareCode(candidate.before,candidate.after);
  return <section className="creator-run-timeline" aria-label="Genie run timeline">
    <h3>Work log</h3>
    <p className="muted">Tracked wishes continue if the page closes. Restarted server jobs are marked interrupted, not automatically resumed. Wish-board grants may still stop on disconnect.</p>
    {error&&<p className="bad" role="alert">{error}</p>}
    {run.running&&<p role="status">{friendlyRunStatus(run.status)}</p>}
    {candidate&&diff&&<section className="creator-candidate" aria-label="Review proposed changes"><h4>Review candidate from v{candidate.base}</h4><p>{candidate.summary}</p>
      <p>Current draft v{draft}; playing {playing?`v${playing}`:'not ready'}. {candidate.base!==draft?'Base changed. This candidate cannot be applied.':''}</p>
      {candidate.tweaks&&<details open><summary>Settings payload</summary><pre>{JSON.stringify(candidate.tweaks,null,2)}</pre></details>}
      <p className="muted">Code lines from {diff.line}, {diff.unchanged} unchanged lines hidden. {diff.removed.length} previous / {diff.added.length} proposed lines.</p>
      <details open><summary>Before</summary><pre className="creator-diff-before">{diff.removed.join('\n')||'(no lines)'}</pre></details><details open><summary>After</summary><pre className="creator-diff-after">{diff.added.join('\n')||'(no lines)'}</pre></details>
      <div className="creator-composer-actions"><button className="primary" disabled={!!busy||run.running||candidate.base!==draft} onClick={()=>void act(candidate.id,async()=>{document.querySelector('.creator-viewport')?.scrollIntoView({block:'nearest'});/* browsers rest a game that is off screen, and then the update never starts */await resolveCandidate(gameId,candidate.id,true);setCandidate(null);})}>Apply candidate</button><button disabled={!!busy} onClick={()=>void act(candidate.id,async()=>{await resolveCandidate(gameId,candidate.id,false);setCandidate(null);})}>Reject</button><button onClick={()=>setCandidate(null)}>Close review</button></div>
      <small>Applying creates a draft only. The running game changes after its acknowledged update; nothing is published automatically.</small>
    </section>}
    {!receipts.length&&<p className="muted">No recorded wishes yet.</p>}
    {receipts.slice(0,20).map((r,index)=><details key={r.id} open={index===0||r.status==='working'||r.status==='review'} className="creator-run-item"><summary><b>{r.status==='done'?'Saved':r.status==='review'?'Needs review':r.status}</b> · {r.prompt.slice(0,70)}</summary><small>Base v{r.base} · {new Date(r.started).toLocaleString()} · {Math.max(0,Math.round((r.updated-r.started)/1000))} s recorded {r.version?`· saved v${r.version}`:''}</small>
      <ol className="creator-events">{r.events.map(e=><li key={e.seq} className={e.event.type==='error'?'bad':''}><small>{new Date(e.at).toLocaleTimeString()} · {e.event.type}</small><div>{describeRunEvent(e.event)}</div></li>)}</ol>
      {r.status==='working'&&<button disabled={!!busy} onClick={()=>void act(r.id,async()=>{await api.cancelWishRun(gameId,r.id);await syncWishRuns(gameId);})}>Cancel run</button>}
      {r.status==='review'&&<div className="creator-composer-actions"><button disabled={!!busy} onClick={()=>void act(r.id,async()=>setCandidate(await api.wishCandidate(gameId,r.id)))}>Review changes</button><button disabled={!!busy} onClick={()=>void act(r.id,async()=>{await resolveCandidate(gameId,r.id,false);if(candidate?.id===r.id)setCandidate(null);})}>Reject</button></div>}
      {['failed','cancelled','interrupted','rejected'].includes(r.status)&&<button disabled={run.running} onClick={()=>onRetry(r)}>Load prompt to retry at current draft</button>}
    </details>)}
    {!!run.items.length&&<details><summary>Current tab stream (including legacy grants)</summary><ol className="creator-events">{run.items.slice(-30).map(i=><li key={i.key} className={i.kind==='error'?'bad':''}><small>{i.kind}</small><div>{i.text}</div></li>)}</ol></details>}
    <p className="muted">Manual wishes are not automatically retried. Only an explicitly approved Adaptive Studio roadmap can continue within your project limits; next-day resumption requires opt-in.</p>
  </section>;
}
