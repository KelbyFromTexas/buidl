import {useEffect,useMemo,useState} from 'react';
import type {CollegeModule} from './types.ts';

import {readCollegeDraft,clearCollegeDrafts,emptyCollegeDraft,collegeDraftKey,type Draft} from './college-progress.ts';

export function CollegeSession({id,module,done,onReady,onReset}:{id:string;module:CollegeModule;done:boolean;onReady:(ready:boolean)=>void;onReset:()=>void}){
 const [draft,setDraft]=useState<Draft>(()=>readCollegeDraft(id,module));
 const [saveStatus,setSaveStatus]=useState('Saved on this device');
 const correct=module.assessment.filter((q,i)=>draft.checked[i]===q.answer).length;
 const ready=draft.steps.length===module.lab.steps.length&&correct===module.assessment.length;
 const agenda=useMemo(()=>[{title:'Opening',duration:5,id:'college-opening'},...module.units.map((u,i)=>({title:u.title,duration:u.minutes,id:'college-unit-'+i})),{title:'Worked case',duration:10,id:'college-case'},{title:'Applied lab',duration:15,id:'college-lab'},{title:'Assessment',duration:5,id:'college-assessment'}],[module]);
 useEffect(()=>{onReady(ready)},[ready,onReady]);
 useEffect(()=>{try{localStorage.setItem(collegeDraftKey(id),JSON.stringify(draft));setSaveStatus('Saved on this device');}catch{setSaveStatus('Current visit only; local storage unavailable.');}},[id,draft]);
 const setAnswer=(i:number,a:number)=>setDraft(old=>({...old,answers:old.answers.map((v,j)=>j===i?a:v),checked:old.checked.map((v,j)=>j===i?null:v)}));
 const check=(i:number)=>setDraft(old=>({...old,checked:old.checked.map((v,j)=>j===i?old.answers[i]!:v)}));
 function downloadWorksheet(){
  const text=['# '+module.lab.title,'','Lesson: '+id,'','## Lab brief',module.lab.brief,'','## Tasks',...module.lab.steps.map((s,i)=>'- ['+(draft.steps.includes(i)?'x':' ')+'] ('+s.minutes+' min) '+s.task),'','## Submission',module.lab.deliverable,'','[Attach your artifact or notes here]','','## Rubric',...module.lab.rubric.map(r=>'- **'+r.criterion+'**: '+r.meets),'','## Reflection',module.reflection,'',draft.reflection||'[Write your reflection]',''].join('\n');
  const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download=id+'-lab.md';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <>
  <section className="academy-study-section college-overview" aria-labelledby="college-plan-title">
    <div className="college-badge-row"><span className="college-badge">COLLEGE-STYLE SESSION</span><span>60 minutes · Self-paced</span></div>
    <h2 id="college-plan-title">Your study plan</h2>
    <p>Work through the explanation, retrieval prompts, example, and practical lab. Timings are suggested study time, not a timer or formal college credit. You can pause and resume on this device.</p>
    <ol className="college-agenda">{agenda.map(a=><li key={a.id}><a href={'#'+a.id}><span>{a.title}</span><small>{a.duration} min</small></a></li>)}</ol>
    <div className="college-progress"><span>Lab: {draft.steps.length}/{module.lab.steps.length}</span><span>Assessment: {correct}/{module.assessment.length}</span><small>{saveStatus}</small><button type="button" onClick={()=>{if(confirm(done?'Clear your college completion, lab, answers and reflection for this lesson? Your earlier foundations completion is preserved.':'Clear your saved lab, answers and reflection for this lesson?')){clearCollegeDrafts([id]);setDraft(emptyCollegeDraft(module));onReset();}}}>Reset study draft</button></div>
  </section>
  <section className="academy-study-section college-segment" id="college-opening">
    <p className="academy-section-number">00 / OPENING · 5 MIN</p><h2>Activate what you know</h2><p className="academy-lesson-body">{module.opening}</p>
  </section>
  {module.units.map((u,i)=><section key={u.title} className="academy-study-section college-segment" id={'college-unit-'+i}>
    <p className="academy-section-number">LECTURE {i+1} / {u.minutes} MIN</p><h2>{u.title}</h2><p className="academy-lesson-body">{u.body}</p>
    <div className="academy-example"><strong>Retrieval practice</strong><p>{u.checkpoint}</p><details className="college-reveal"><summary>Compare with a model answer</summary><p>{u.answer}</p></details></div>
  </section>)}
  <section className="academy-study-section college-segment" id="college-case"><p className="academy-section-number">WORKED CASE / 10 MIN</p><h2>{module.caseStudy.title}</h2>
   <h3>Scenario</h3><p>{module.caseStudy.scenario}</p><h3>Work through the decision</h3><p>{module.caseStudy.analysis}</p><div className="academy-example"><strong>Transferable takeaway</strong><p>{module.caseStudy.takeaway}</p></div>
  </section>
  <section className="academy-study-section college-segment academy-practice" id="college-lab">
   <p className="academy-section-number">APPLIED LAB / 15 MIN</p><h2>{module.lab.title}</h2><p>{module.lab.brief}</p><p className="academy-muted">Use paper, a free tool you know, or your existing project. Only check tasks after you complete them.</p>
   <ol className="academy-checklist college-lab-checklist">{module.lab.steps.map((s,i)=><li key={i}><label><input type="checkbox" checked={draft.steps.includes(i)} onChange={()=>setDraft(old=>({...old,steps:old.steps.includes(i)?old.steps.filter(x=>x!==i):[...old.steps,i]}))}/><span><small className="college-time">{s.minutes} MIN</small>{s.task}</span></label></li>)}</ol>
   <div className="academy-example"><strong>Submission artifact</strong><p>{module.lab.deliverable}</p></div>
   <button onClick={downloadWorksheet}>Download lab worksheet (.md)</button>
   <h3>Self-assessment rubric</h3><dl className="college-rubric">{module.lab.rubric.map(r=><div key={r.criterion}><dt>{r.criterion}</dt><dd>{r.meets}</dd></div>)}</dl>
   <details className="college-reveal"><summary>Optional extension</summary><p>{module.lab.extension}</p></details>
  </section>
  <section className="academy-study-section college-segment" id="college-assessment">
   <p className="academy-section-number">ASSESSMENT / 5 MIN</p><h2>Apply your understanding</h2><p className="academy-muted">Answer each scenario, check feedback, and correct any mistakes. {correct}/{module.assessment.length} correct.</p>
   {module.assessment.map((q,i)=><div className="college-question" key={i}><fieldset className="academy-quiz college-quiz"><legend>{i+1}. {q.question}</legend>{q.options.map((o,a)=><label key={a} className={draft.checked[i]===a?(a===q.answer?'correct':'incorrect'):''}><input type="radio" name={'college-'+id+'-'+i} checked={draft.answers[i]===a} onChange={()=>setAnswer(i,a)}/><span>{o}</span></label>)}</fieldset><button disabled={draft.answers[i]===null||draft.checked[i]===draft.answers[i]} onClick={()=>check(i)} aria-label={'Check assessment '+(i+1)}>Check assessment {i+1}</button>{draft.checked[i]!==null&&<div role="status" className={'academy-answer '+(draft.checked[i]===q.answer?'correct':'incorrect')}><strong>{draft.checked[i]===q.answer?'Correct':'Reconsider'}</strong><p>{q.explanation}</p></div>}</div>)}
   <h3>Reflect and transfer</h3><p>{module.reflection}</p><label className="college-reflection">Private reflection (optional)<textarea value={draft.reflection} maxLength={4000} onChange={e=>setDraft(old=>({...old,reflection:e.target.value}))} rows={4} placeholder="What will you do differently on your next game?"/></label><p className="academy-muted">{saveStatus}. Your reflection is not submitted or graded by a third party.</p>
  </section>
 </>;
}
