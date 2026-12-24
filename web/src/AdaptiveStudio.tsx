import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Budget } from './api.ts';
import { Link } from './router.tsx';
import {
  answerStudioQuestion, emptyStudioBrief, STUDIO_BRIEF_FIELDS, STUDIO_BRIEF_MAX,
  studioMentor, studioQuestion, validateStudioBrief,
} from '../../genie/studio-interview.ts';
import type {
  StudioAutonomy, StudioBrief, StudioRoadmap, StudioRoadmapAction, StudioStageSpec,
} from '../../genie/studio-contract.ts';
import './adaptive-studio.css';

const MAX_GOAL=1200, MAX_TITLE=80, MAX_STAGE_GOAL=1000, MAX_ACCEPTANCE=800, MAX_STAGES=12;
const FIELD_LABELS:Record<Exclude<keyof StudioBrief,'version'>,string>={
  vision:'Player fantasy & vision', genre:'Game genre', coreLoop:'Core gameplay loop',
  controls:'Controls', artDirection:'Art direction', scope:'Scope & first release', constraints:'Constraints',
};
const PHASE_LABELS:Record<StudioRoadmap['status'],string>={
  draft:'Unapproved proposal',ready:'Approved · ready',running:'Building',paused:'Paused',
  'budget-wait':'Daily cap reached',done:'Completed',failed:'Failed',cancelled:'Cancelled',interrupted:'Interrupted',
};
const STAGE_LABELS={pending:'Pending',running:'Working',done:'Verified',failed:'Needs attention',interrupted:'Interrupted'} as const;
const terminal=(r:StudioRoadmap)=>r.status==='done'||r.status==='cancelled';
const description=(err:unknown)=>err instanceof Error?err.message:String(err);
const clean=(value:string,max:number)=>value.trim().slice(0,max);
function mergeRoadmaps(previous:StudioRoadmap[],incoming:StudioRoadmap[]){
  const all=new Map(previous.map(r=>[r.id,r]));
  for(const r of incoming)if(!all.has(r.id)||all.get(r.id)!.revision<=r.revision)all.set(r.id,r);
  return [...all.values()].sort((a,b)=>b.created-a.created||b.updated-a.updated);
}
function remainingDaily(b:Budget){return Math.max(0,Number(b.dayLimit)-Number(b.usedToday)-Number(b.held));}
function money(value:number){return Number.isFinite(value)?'$'+Math.max(0,value).toFixed(2):'Unknown';}

/** Offline starter plan. The creator sees and can edit every proposed goal and
 * measurable outcome before any model call is even possible. */
export function proposeStudioStages(goal:string,brief:StudioBrief):StudioStageSpec[]{
  const core=brief.coreLoop||goal;
  return [
    {title:'Playable core loop',goal:clean('Build a small playable slice for '+core+'. Connect player input to a real objective, feedback, and a finish/retry sequence.',MAX_STAGE_GOAL),
      acceptance:'A player can start, perform the primary action, make objective progress, finish and retry. Gameplay test observes each outcome.'},
    {title:'Controls & game feel',goal:clean('Refine movement, action response, collision and readable feedback. '+(brief.controls?'Controls: '+brief.controls: 'Support the declared input devices.'),MAX_STAGE_GOAL),
      acceptance:'Controls respond predictably; no clipping, stuck input or duplicate actions on retry. Test keyboard and touch where supported.'},
    {title:'World & progression',goal:clean('Build meaningful level or scenario content around the existing core. '+(brief.scope?'Scope: '+brief.scope:'Add one complete challenge before expanding.'),MAX_STAGE_GOAL),
      acceptance:'The objective and progression are clear from an actual playthrough. Keep prior controls, compatible saves and working game rules.'},
    {title:'Art direction & usability',goal:clean('Polish visuals, materials, lighting, animation, accessibility and readable UI. '+(brief.artDirection||'Keep one coherent visual identity.'),MAX_STAGE_GOAL),
      acceptance:'Real preview images and input evidence show a readable scene and functioning gameplay. Check small and large display layouts.'},
    {title:'Reliability & release checks',goal:'Repair only demonstrated issues, verify the end-to-end objective and restart, check performance and multiplayer continuity if present. Leave publication to the creator.',
      acceptance:'Playable fresh start, progress, finish and retry are verified; no unresolved runtime errors. Explain remaining test limits and preserve the last good draft.'},
  ];
}

export function AdaptiveStudio({gameId,draft,off,locked,initialGoal,initiallyOpen=false,finished,onBudget,onRefreshReceipts}:{
  gameId:string;draft:number;off:boolean;locked:boolean;initialGoal:string;initiallyOpen?:boolean;finished:number;
  onBudget():void;onRefreshReceipts():void;
}){
  const [expanded,setExpanded]=useState(initiallyOpen);
  const [brief,setBrief]=useState<StudioBrief>(()=>emptyStudioBrief(initialGoal));
  const [storedBrief,setStoredBrief]=useState<StudioBrief|null>(null);
  const [briefLoaded,setBriefLoaded]=useState(false);
  const [interview,setInterview]=useState(false),[answer,setAnswer]=useState('');
  const [goal,setGoal]=useState(()=>clean(initialGoal,MAX_GOAL));
  const [autonomy,setAutonomy]=useState<StudioAutonomy>('guided');
  const [autoResume,setAutoResume]=useState(false),[mentor,setMentor]=useState(false);
  const [stages,setStages]=useState<StudioStageSpec[]>([]);
  const [roadmaps,setRoadmaps]=useState<StudioRoadmap[]>([]);
  const [selected,setSelected]=useState('');
  const [roadmapsLoaded,setRoadmapsLoaded]=useState(false);
  const [budget,setBudget]=useState<Budget|null>(null);
  const [budgetIssue,setBudgetIssue]=useState('');
  const [error,setError]=useState('');
  const [briefIssue,setBriefIssue]=useState(''),[roadmapIssue,setRoadmapIssue]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState('');
  const [consent,setConsent]=useState(false);
  const active=useRef(true),busyRef=useRef(false);
  const briefSeed=useRef(initialGoal);
  const latestRefresh=useRef(onRefreshReceipts);latestRefresh.current=onRefreshReceipts;
  const budgetRequest=useRef(0);
  // A project/account switch remounts this bounded controller. Never let a late
  // response from another owner's project update local form or roadmap state.
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[gameId]);
  const refreshBudget=async()=>{
    const seq=++budgetRequest.current;
    try{const b=await api.budget(gameId);if(active.current&&seq===budgetRequest.current){setBudget(b);setBudgetIssue('');}}
    catch(e){if(active.current&&seq===budgetRequest.current){setBudget(null);setBudgetIssue(description(e));}}
  };
  useEffect(()=>{
    let timer=0;
    void refreshBudget();
    if(expanded)timer=window.setInterval(()=>{if(!document.hidden)void refreshBudget();},10_000);
    return()=>clearInterval(timer);
  },[gameId,finished,expanded]);
  useEffect(()=>{
    let gone=false;
    api.studioBrief(gameId).then(b=>{
      if(gone)return;
      const next=b??emptyStudioBrief(briefSeed.current);
      setStoredBrief(b);setBrief(next);if(next.vision)setGoal(previous=>previous.trim()?previous:next.vision);setBriefLoaded(true);setBriefIssue('');
    },e=>{if(!gone)setBriefIssue(description(e));});
    return()=>{gone=true;};
  },[gameId]);
  useEffect(()=>{
    let gone=false,timer=0;
    const poll=async()=>{
      let running=false;
      if(!document.hidden)try{
        const list=await api.studioRoadmaps(gameId);
        running=list.some(r=>r.status==='running'||r.stages.some(s=>s.status==='running'));
        if(!gone){setRoadmaps(old=>mergeRoadmaps(old,list));setRoadmapsLoaded(true);setRoadmapIssue('');}
      }catch(e){if(!gone)setRoadmapIssue(description(e));}
      if(!gone){timer=window.setTimeout(poll,running?2000:5000);}
    };
    void poll();return()=>{gone=true;clearTimeout(timer);};
  },[gameId]);
  const current=roadmaps.find(r=>!terminal(r));
  const roadmap=roadmaps.find(r=>r.id===selected)??current??roadmaps[0];
  const currentVersion=roadmap?.revision,currentId=roadmap?.id;
  // Consent is for one specific immutable proposal, not a future or altered plan.
  useEffect(()=>{setConsent(false);},[currentVersion,currentId]);
  const receiptStamp=roadmaps.map(r=>r.stages.map(s=>s.runId?String(s.runId)+':'+s.status+':'+(s.version??''):'').join('|')).join(';');
  const seenReceipts=useRef('');
  useEffect(()=>{
    if(receiptStamp===seenReceipts.current)return;
    seenReceipts.current=receiptStamp;
    if(roadmaps.some(r=>r.stages.some(s=>s.runId))){
      latestRefresh.current(); void refreshBudget();
    }
  },[receiptStamp]);
  const perform=async(label:string,work:()=>Promise<void>)=>{
    if(busyRef.current)return;busyRef.current=true;setBusy(label);setError('');setNotice('');
    try{await work();}
    catch(e){
      if(active.current){
        setError(description(e));
        // Another tab or scheduler may have advanced the revision. Read the
        // actual server state instead of retrying a stale approval automatically.
        try{const list=await api.studioRoadmaps(gameId);if(active.current){setRoadmaps(old=>mergeRoadmaps(old,list));setRoadmapsLoaded(true);}}catch{/* next poll can recover */}
      }
    }
    finally{busyRef.current=false;if(active.current)setBusy('');}
  };
  const dirty=JSON.stringify(brief)!==JSON.stringify(storedBrief??emptyStudioBrief());
  const safeBrief=useMemo(()=>{try{return validateStudioBrief(brief);}catch{return null;}},[brief]);
  const question=safeBrief&&studioQuestion(safeBrief);
  const currentMentorId=useRef('');
  useEffect(()=>{if(current&&current.id!==currentMentorId.current){currentMentorId.current=current.id;setMentor(current.mentor);}else if(!current){currentMentorId.current='';}},[current?.id]);
  const mentorGoal=current?.goal??goal, mentorBrief=current?.brief??safeBrief;
  const tips=useMemo(()=>mentor&&mentorBrief?studioMentor(mentorGoal,mentorBrief):[],[mentor,mentorGoal,mentorBrief]);
  const funded=(cap:number)=>!off&&!!budget?.on&&Number.isFinite(cap)&&cap>0&&
    Number(budget.free)>=Math.min(.02,cap)&&remainingDaily(budget)>=Math.min(.02,cap);
  const paidReady=funded(Number(budget?.dayLimit));
  const plannerReady=funded(Number(budget?.jobLimit));
  const readyToCreate=briefLoaded&&roadmapsLoaded&&!!safeBrief&&!current&&goal.trim().length>0&&stages.length>0&&
    stages.every(s=>!!s.title.trim()&&!!s.goal.trim()&&!!s.acceptance.trim()&&s.title.length<=MAX_TITLE&&s.goal.length<=MAX_STAGE_GOAL&&s.acceptance.length<=MAX_ACCEPTANCE);
  const pickAnswer=(value:string)=>{
    if(!question||!safeBrief)return;
    try{setBrief(answerStudioQuestion(safeBrief,question.field,value));setAnswer('');setError('');}catch(e){setError(description(e));}
  };
  const saveBrief=()=>void perform('Saving brief…',async()=>{
    const saved=await api.putStudioBrief(gameId,validateStudioBrief(brief));
    if(active.current){setStoredBrief(saved);setBrief(saved);setNotice('Brief saved. No AI request was made.');}
  });
  const createRoadmap=()=>void perform('Saving proposal…',async()=>{
    if(!readyToCreate||!safeBrief)return;
    const r=await api.createStudioRoadmap(gameId,{
      goal:clean(goal,MAX_GOAL),brief:safeBrief,autonomy,autoResume:autonomy==='automatic'&&autoResume,mentor,
      base:draft,stages:stages.map(s=>({title:s.title.trim(),goal:s.goal.trim(),acceptance:s.acceptance.trim()})),
    });
    if(active.current){setRoadmaps(old=>mergeRoadmaps(old,[r]));setSelected(r.id);setConsent(false);setNotice('Roadmap saved as an unapproved proposal. No AI request was made.');}
  });
  const loadProposal=()=>{if(safeBrief&&goal.trim()){setStages(proposeStudioStages(goal,safeBrief));setNotice('Free local proposal created. Edit every stage before saving.');setError('');}};
  const paidPlan=()=>void perform('Planning with Genie…',async()=>{
    if(!plannerReady||locked||!goal.trim())return;
    // A separate, explicitly labelled model request. Creating or opening the
    // panel never calls this planner.
    const p=await api.plan(gameId,goal.trim());
    if(!p.steps.length)throw Error('The planner returned no steps.');
    if(active.current){setStages(p.steps.slice(0,MAX_STAGES).map((s,i)=>({title:'Stage '+(i+1),goal:clean(s,MAX_STAGE_GOAL),
      acceptance:'Verify the requested change in a real playable preview, preserve unrelated systems, and report any failures.'})));setNotice('Planner proposal is editable. No build stage has been approved.');}
    await refreshBudget();
  });
  const action=(r:StudioRoadmap,a:StudioRoadmapAction)=>void perform('Updating roadmap…',async()=>{
    const updated=await api.studioRoadmapAction(gameId,r.id,r.revision,a);
    if(active.current){setRoadmaps(old=>mergeRoadmaps(old,[updated]));setConsent(false);
      setNotice(a==='cancel'?'Cancellation requested. Work already performed may still count toward cost.':
        a==='pause'?'Pause requested. The current stage may finish before work stops.':
        a==='approve'&&r.autonomy==='guided'?'Roadmap approved. Each guided stage still requires your permission.':'Roadmap updated. Follow its recorded stage status below.');}
    latestRefresh.current();await refreshBudget();
  });
  const stageRunning=(r:StudioRoadmap)=>r.stages.some(s=>s.status==='running');
  const stale=!!roadmap&&!terminal(roadmap)&&roadmap.base!==draft&&!stageRunning(roadmap);
  const blockPaid=!!busy||!paidReady||locked||stale;
  const editStage=(i:number,key:keyof StudioStageSpec,value:string)=>setStages(old=>old.map((s,n)=>n===i?{...s,[key]:value}:s));
  return <section className="adaptive-studio" aria-label="Adaptive Genie Studio">
    <details open={expanded} onToggle={e=>setExpanded(e.currentTarget.open)}>
      <summary className="adaptive-summary"><span><small className="adaptive-kicker">BUILD WITH A PLAN</small><strong>Adaptive Studio</strong><span className="adaptive-subtitle">Design a game, then approve a playable-first roadmap.</span></span><b className="adaptive-summary-state">{current?PHASE_LABELS[current.status]:'Optional'}</b></summary>
      <div className="adaptive-body">
        <p className="adaptive-intro">Start with a free brief and roadmap. Choose how Genie builds it, and stay in control of the budget. Manual wishes remain available below.</p>
        {error&&<p role="alert" className="adaptive-alert">{error}</p>}
        {notice&&<p role="status" className="adaptive-notice">{notice}</p>}
        {!!busy&&<p role="status" className="muted">{busy}</p>}
        <section className="adaptive-block" aria-label="Project budget">
          <div className="adaptive-block-head"><h3>Project budget</h3><div className="adaptive-actions"><button type="button" disabled={!!busy} onClick={()=>void refreshBudget()}>Refresh budget</button><button type="button" onClick={onBudget}>Budget &amp; caps</button></div></div>
          {budget?<><dl className="adaptive-budget"><div><dt>Available balance</dt><dd>${budget.free}</dd></div>
              <div><dt>Remaining daily cap</dt><dd>{money(remainingDaily(budget))}</dd></div>
              <div><dt>Daily limit</dt><dd>${budget.dayLimit}</dd></div>
              <div><dt>Per job cap (manual)</dt><dd>${budget.jobLimit}</dd></div>
              <div><dt>Used today</dt><dd>${budget.usedToday}</dd></div>
              <div><dt>Reserved</dt><dd>${budget.held}</dd></div></dl>
            <small className="muted">{budget.test?'Includes test credits. ':''}Remaining daily cap accounts for reserved work. Approved roadmap stages use that daily allowance and available balance; ordinary wishes and paid planning retain the manual per-job cap. Actual cost depends on work performed.</small>
            {!paidReady&&<p className="adaptive-alert">{off?'Genie is unavailable. You can still design and save your roadmap.':!budget.on?'Project spending is off. Enable and fund the project before starting paid stages.':'No available budget under the current limits. You can design and save a proposal while you wait.'}</p>}
          </>:<p className="muted">{budgetIssue?'Budget unavailable; paid controls are disabled.':'Loading budget…'} <button type="button" disabled={!!busy} onClick={()=>void refreshBudget()}>Refresh</button></p>}
        </section>

        <section className="adaptive-block" aria-label="Editable game brief">
          <div className="adaptive-block-head"><h3>1. Game brief</h3><button type="button" disabled={!briefLoaded||!!busy} aria-expanded={interview} onClick={()=>{setInterview(v=>!v);setAnswer('');}}>{interview?'Close interview':'Grill Me'}</button></div>
          {!briefLoaded?<p className="muted">{briefIssue?'Could not load the saved brief. Refresh this page to retry before editing.':'Loading brief…'}</p>:<>
            <small className="muted">All fields are optional. Save anytime; the interview asks only one unanswered question at a time.</small>
            {interview&&<div className="adaptive-question">
              {question?<><small>Question {question.index} of {question.total} · {FIELD_LABELS[question.field]}</small><h4>{question.prompt}</h4><p>{question.description}</p>
                <div className="adaptive-choices">{question.choices.map(choice=><button type="button" key={choice} disabled={!!busy} onClick={()=>pickAnswer(choice)}>{choice}{choice===question.recommended&&<span className="adaptive-recommended">Recommended</span>}</button>)}</div>
                <label>Or write your own answer<textarea maxLength={STUDIO_BRIEF_MAX} rows={2} value={answer} disabled={!!busy} onChange={e=>setAnswer(e.target.value)}/></label>
                <button type="button" className="primary" disabled={!!busy||!answer.trim()} onClick={()=>pickAnswer(answer)}>Use my answer</button></>:<p role="status">{safeBrief?'Interview complete. Review and edit the brief below, then save it.':'A brief field contains invalid text. Edit the field below to continue.'}</p>}
            </div>}
            <details className="adaptive-brief-fields" open={!interview}><summary>Edit brief fields</summary>
              {STUDIO_BRIEF_FIELDS.map(key=><label key={key}>{FIELD_LABELS[key]}<textarea maxLength={STUDIO_BRIEF_MAX} rows={2} value={brief[key]} disabled={!!busy}
                onChange={e=>setBrief(old=>({...old,[key]:e.target.value}))}/></label>)}
            </details>
            <div className="adaptive-actions"><button type="button" className="primary" disabled={!!busy||!dirty||!safeBrief} onClick={saveBrief}>Save brief</button>
              {storedBrief&&<button type="button" disabled={!!busy||!dirty} onClick={()=>{setBrief(storedBrief);setAnswer('');}}>Restore saved brief</button>}</div>
            {dirty&&<small className="muted">Unsaved brief edits. A saved roadmap retains its own brief and cannot change silently.</small>}
          </>}
        </section>

        <section className="adaptive-block" aria-label="Build roadmap">
          <div className="adaptive-block-head"><h3>2. Build roadmap</h3>{roadmaps.length>1&&<label className="adaptive-history-select"><span>History</span><select aria-label="Choose roadmap" value={roadmap?.id??''} onChange={e=>setSelected(e.target.value)}><option value="">Latest</option>{roadmaps.map(r=><option key={r.id} value={r.id}>{r.goal.slice(0,30)} · {PHASE_LABELS[r.status]}</option>)}</select></label>}</div>
          {!roadmapsLoaded?<p className="muted">{roadmapIssue?'Roadmap service unavailable. Retrying on this page.':'Loading roadmaps…'}</p>:<>
          {roadmap&&<div className="adaptive-roadmap" aria-label="Roadmap progress">
            <div className="adaptive-roadmap-title"><strong>{roadmap.goal}</strong><span className={'adaptive-phase phase-'+roadmap.status}>{PHASE_LABELS[roadmap.status]}</span></div>
            <small>Based on draft v{roadmap.base} · {roadmap.autonomy==='guided'?'Guided (approve each stage)':'Automatic (approved stages only)'}</small>
            <progress value={roadmap.stages.filter(s=>s.status==='done').length} max={roadmap.stages.length} aria-label="Roadmap progress"/>
            <p>{roadmap.stages.filter(s=>s.status==='done').length} / {roadmap.stages.length} stages verified.</p>
            {roadmap.reason&&<p className="adaptive-alert">{roadmap.reason}</p>}
            {roadmap.status==='budget-wait'&&<p className="muted">{roadmap.autonomy==='automatic'&&roadmap.autoResume?'This approved roadmap may resume on the next UTC day only if authorization and covered budget are still available.':'Work is waiting. Resume deliberately when budget is available.'}</p>}
            {stale&&!terminal(roadmap)&&<p role="alert" className="adaptive-alert">Current draft v{draft} does not match roadmap base v{roadmap.base}. Review the project and create a fresh proposal instead of launching stale work.</p>}
            <ol className="adaptive-stage-list">
              {roadmap.stages.map((s,i)=><li key={s.id} className={'stage-'+s.status}><div><strong>{i+1}. {s.title}</strong><span>{STAGE_LABELS[s.status]}{s.version?(' · v'+s.version):''}</span></div>
                <details><summary>Goal &amp; acceptance</summary><p>{s.goal}</p><p><b>Done when:</b> {s.acceptance}</p>{s.summary&&<p>{s.summary}</p>}{s.runId&&<small>Tracked run {s.runId.slice(0,8)} · see Work log below.</small>}</details></li>)}
            </ol>
            {roadmap.status==='draft'&&<div className="adaptive-approval">
              <label className="adaptive-check"><input type="checkbox" checked={consent} disabled={!!busy} onChange={e=>setConsent(e.target.checked)}/><span>I approve this exact {roadmap.stages.length}-stage proposal{roadmap.autonomy==='automatic'?', including automatic stage execution under the project spending caps':'. Guided stages still need individual approval'}.</span></label>
              <button type="button" className="primary" disabled={blockPaid||!consent} onClick={()=>action(roadmap,'approve')}>{roadmap.autonomy==='automatic'?'Approve & start automatic build':'Approve guided roadmap'}</button>
            </div>}
            {roadmap.status==='ready'&&roadmap.autonomy==='guided'&&<button type="button" className="primary" disabled={blockPaid} onClick={()=>action(roadmap,'advance')}>Approve &amp; build stage {roadmap.next+1}</button>}
            {['paused','budget-wait','failed','interrupted'].includes(roadmap.status)&&<button type="button" className="primary" disabled={!!busy||stageRunning(roadmap)||stale||locked||(roadmap.autonomy==='automatic'&&!paidReady)}
              onClick={()=>action(roadmap,'resume')}>{roadmap.autonomy==='automatic'?'Resume approved automatic build':'Resume guided roadmap'}</button>}
            {!terminal(roadmap)&&<div className="adaptive-actions">
              {['ready','running','budget-wait'].includes(roadmap.status)&&<button type="button" disabled={!!busy} onClick={()=>action(roadmap,'pause')}>{stageRunning(roadmap)?'Pause after current stage':'Pause roadmap'}</button>}
              <button type="button" className="quiet" disabled={!!busy} onClick={()=>action(roadmap,'cancel')}>{roadmap.status==='draft'?'Discard unapproved proposal':'Cancel roadmap'}</button>
            </div>}
            {roadmap.status==='draft'&&<small className="muted">To change these saved stages, discard this unapproved proposal and edit a fresh one. No work is started by discarding.</small>}
          </div>}
          {!current&&<div className="adaptive-proposal">
            <label>Build goal<textarea aria-label="Roadmap goal" maxLength={MAX_GOAL} rows={3} value={goal} disabled={!!busy} onChange={e=>setGoal(e.target.value)}/><small>{goal.length}/{MAX_GOAL}</small></label>
            {initialGoal.trim()&&goal!==clean(initialGoal,MAX_GOAL)&&<button type="button" disabled={!!busy} onClick={()=>setGoal(clean(initialGoal,MAX_GOAL))}>Use current manual wish as goal</button>}
            <fieldset className="adaptive-mode"><legend>How should Genie work?</legend>
              <label><input type="radio" name="studio-autonomy" checked={autonomy==='guided'} disabled={!!busy} onChange={()=>{setAutonomy('guided');setAutoResume(false);}}/><span><b>Guided</b><small>Approve and start each paid stage yourself.</small></span></label>
              <label><input type="radio" name="studio-autonomy" checked={autonomy==='automatic'} disabled={!!busy} onChange={()=>setAutonomy('automatic')}/><span><b>Automatic</b><small>Once approved, run the exact stage list without another approval between stages, within project caps.</small></span></label>
            </fieldset>
            {autonomy==='automatic'&&<label className="adaptive-check"><input type="checkbox" checked={autoResume} disabled={!!busy} onChange={e=>setAutoResume(e.target.checked)}/><span>Opt in to resume approved work next UTC day after a daily cap pause, only with existing authorization and available budget.</span></label>}
            <div className="adaptive-actions"><button type="button" disabled={!!busy||!goal.trim()||!safeBrief} onClick={loadProposal}>{stages.length?'Reset to free proposal':'Propose stages (free)'}</button><button type="button" disabled={!!busy||!plannerReady||locked||!goal.trim()} onClick={paidPlan}>{stages.length?'Replace stages with AI plan (paid)':'Ask Genie to plan (paid)'}</button></div>
            <small className="muted">Free proposal uses no model. The paid planner sends the goal to Genie, uses the manual per-job cap, and does not build any stage.</small>
            {!!stages.length&&<ol className="adaptive-edit-stages">
              {stages.map((s,i)=><li key={i}><div className="adaptive-block-head"><strong>Stage {i+1}</strong><button type="button" disabled={!!busy||stages.length===1} onClick={()=>setStages(old=>old.filter((_,n)=>n!==i))}>Remove</button></div>
                <label>Title<input aria-label={'Stage '+(i+1)+' title'} value={s.title} maxLength={MAX_TITLE} disabled={!!busy} onChange={e=>editStage(i,'title',e.target.value)}/></label>
                <label>Goal<textarea aria-label={'Stage '+(i+1)+' goal'} rows={3} value={s.goal} maxLength={MAX_STAGE_GOAL} disabled={!!busy} onChange={e=>editStage(i,'goal',e.target.value)}/></label>
                <label>Acceptance test<textarea aria-label={'Stage '+(i+1)+' acceptance'} rows={2} value={s.acceptance} maxLength={MAX_ACCEPTANCE} disabled={!!busy} onChange={e=>editStage(i,'acceptance',e.target.value)}/></label>
                <div className="adaptive-actions"><button type="button" disabled={!!busy||i===0} onClick={()=>setStages(old=>{const n=[...old];[n[i-1],n[i]]=[n[i]!,n[i-1]!];return n;})}>Move up</button><button type="button" disabled={!!busy||i===stages.length-1} onClick={()=>setStages(old=>{const n=[...old];[n[i+1],n[i]]=[n[i]!,n[i+1]!];return n;})}>Move down</button></div>
              </li>)}
            </ol>}
            {!!stages.length&&<div className="adaptive-actions"><button type="button" disabled={!!busy||stages.length>=MAX_STAGES} onClick={()=>setStages(old=>[...old,{title:'',goal:'',acceptance:''}])}>Add stage</button><button type="button" className="primary" disabled={!!busy||!readyToCreate} onClick={createRoadmap}>Save unapproved roadmap</button></div>}
          </div>}
          </>}
        </section>
        <section className="adaptive-block" aria-label="Game development mentor">
          <h3>Optional mentor</h3><label className="adaptive-check"><input type="checkbox" checked={mentor} disabled={!!busy} onChange={e=>setMentor(e.target.checked)}/><span>Suggest relevant Academy lessons privately, without a model request.</span></label>
          {mentor&&<ul className="adaptive-mentor">{tips.map(t=><li key={t.lessonId}><Link href={t.path}>{t.title}</Link><small>{t.why}</small></li>)}</ul>}
          {roadmap?.mentor&&<small className="muted">Mentor was included in this saved roadmap’s design preferences. Changing this switch affects new proposals only.</small>}
        </section>
        <p className="muted adaptive-footer">Tracked work appears in the Work log. Successful code updates prepare a new preview without intentionally restarting the playing world. Failed candidates keep the last good preview; publishing is always your decision.</p>
      </div>
    </details>
  </section>;
}
