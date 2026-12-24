import { useEffect, useState } from 'react';
import { auth } from './auth.ts';
import type { RunReceipt } from '../../genie/run-contract.ts';

export type Plan = { goal:string; steps:string[]; next:number; base:number; criteria:string; scope:string; runId?:string };
const key = (gameId: string) => `genie-plan-v2:${auth.get().user?.id??'guest'}:${gameId}`;

/** The plan outlives a reload of the page. */
export function usePlan(gameId: string) {
  const [plan, setPlan] = useState<Plan | null>(() => {
    try { const p=JSON.parse(localStorage.getItem(key(gameId)) ?? 'null'); return p&&typeof p.goal==='string'&&Array.isArray(p.steps)&&p.steps.length<=6&&p.steps.every((s:unknown)=>typeof s==='string')&&Number.isSafeInteger(p.next)&&p.next>=0&&p.next<=p.steps.length&&Number.isSafeInteger(p.base)&&typeof p.criteria==='string'&&typeof p.scope==='string'?p:null; } catch { return null; }
  });
  useEffect(() => {
    try{if (plan) localStorage.setItem(key(gameId), JSON.stringify(plan));else localStorage.removeItem(key(gameId));}catch{}
  }, [gameId, plan]);
  return [plan, setPlan] as const;
}

/** Nothing is built until the owner says so, step by step. */
export function Steps({ plan, running, receipts, draft, onBuild, onChange }: {
  plan: Plan; running: boolean; receipts:RunReceipt[]; draft:number; onBuild(step: string,scope:string): string|undefined; onChange(plan: Plan | null): void;
}) {
  const receipt=receipts.find(r=>r.id===plan.runId);
  const unresolved=!!plan.runId&&(!receipt||['working','review','applying'].includes(receipt.status));
  const done=plan.next;
  const over=done>=plan.steps.length;
  // Only the exact approved/applied run can advance this step, never an unrelated wish.
  useEffect(()=>{if(receipt?.status==='done'&&receipt.version&&receipt.id===plan.runId)onChange({...plan,next:plan.next+1,base:receipt.version,runId:undefined});},[receipt?.status,receipt?.version,receipt?.id,plan.runId]);
  const blocked=running||unresolved||!!(receipt?.status==='done');
  const stale=plan.base!==draft;
  return (
    <div className="steps">
      <h3>Plan · based on v{plan.base}</h3><p>{plan.goal}</p>
      <label className="creator-field">Scope / out of scope<textarea rows={2} maxLength={400} value={plan.scope} disabled={blocked} onChange={e=>onChange({...plan,scope:e.target.value,runId:undefined})}/></label>
      <label className="creator-field">Done looks like<textarea rows={2} maxLength={300} value={plan.criteria} disabled={blocked} onChange={e=>onChange({...plan,criteria:e.target.value,runId:undefined})}/></label>
      <ol>
        {plan.steps.map((step, i) => (
          <li key={i} className={i < done ? 'done' : i === done ? 'now' : ''}>{i<done?step:<textarea aria-label={`Plan step ${i+1}`} rows={2} value={step} disabled={blocked} maxLength={400} onChange={e=>onChange({...plan,steps:plan.steps.map((s,n)=>n===i?e.target.value:s),runId:undefined})}/>}</li>
        ))}
      </ol>
      {unresolved&&<p>Step {done+1}: {receipt?.status==='review'?'Check the changes under Your wishes, then choose whether to use them.':receipt?.status??'Waiting for the run receipt.'}</p>}
      {stale&&!over&&!unresolved&&<p className="bad">Draft moved to v{draft}. Review the plan again. <button type="button" disabled={blocked} onClick={()=>onChange({...plan,base:draft,runId:undefined})}>Rebase plan to current draft</button></p>}
      {!over && (
        <>
          <button type="button" className="primary" disabled={blocked||stale||!plan.steps[done]?.trim()}
            onClick={() => { const runId=onBuild(plan.steps[done]!,`Plan scope: ${plan.scope}\nDone looks like: ${plan.criteria}`);if(runId)onChange({...plan,runId}); }}>
            {running ? 'Building…' : receipt&&['failed','cancelled','interrupted','rejected'].includes(receipt.status) ? 'Retry step' : `Approve step ${done + 1} for review`}
          </button>
          <button type="button" disabled={blocked} onClick={() => onChange({ ...plan, next: done + 1, runId:undefined })}>Skip</button>
        </>
      )}
      {!!plan.runId&&!receipt&&!running&&<button type="button" onClick={()=>{if(window.confirm('Detach the missing run receipt? The server may still have completed it. Check history before retrying.'))onChange({...plan,runId:undefined});}}>Detach missing receipt</button>}
      <button type="button" className="quiet" disabled={blocked} onClick={() => onChange(null)}>{over ? 'Finished' : 'Drop plan'}</button>
    </div>
  );
}
