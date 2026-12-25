// Durable, owner-approved orchestration of the existing wish pipeline.
// The scheduler never calls a model, applies source code or charges a ledger
// directly. A stage can advance only from an exact durable wish receipt.
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { dataDir } from './files.ts';
import { HttpError } from './errors.ts';
import { redactDiagnostic } from './wish-context.ts';
import type { StudioBrief, StudioRoadmap, StudioRoadmapAction, StudioRoadmapDraft, StudioStage, StudioStageSpec } from '../genie/studio-contract.ts';
import type { RunReceipt } from '../genie/run-contract.ts';
import type { StudioStageContext } from '../genie/studio-team.ts';
import { STUDIO_BRIEF_FIELDS, validateStudioBrief } from '../genie/studio-interview.ts';

export type StudioRoadmapRun = {
  gameId:string; ownerId:string; runId:string; base:number; text:string; constraints:string; ip:string;
  studioStage:StudioStageContext; brief:StudioBrief; mentor:boolean;
  /** Final synchronous approval check immediately before the adapter claims a wish. */
  canStart():boolean;
};
export type StudioRoadmapDeps = {
  // Both ownership and current allowlist/login policy are checked before each
  // paid stage; the adapter must reauthorize at actual wish dispatch as well.
  getGame(gameId:string): Promise<{ownerId:string;draft:number}|null>|{ownerId:string;draft:number}|null;
  authorize(gameId:string,ownerId:string):Promise<boolean>|boolean;
  budget(gameId:string):Promise<{on:boolean;free:string|number;usedToday:string|number;dayLimit:string|number;held:string|number;jobLimit?:string|number}>|
    {on:boolean;free:string|number;usedToday:string|number;dayLimit:string|number;held:string|number;jobLimit?:string|number};
  runDetached(job:StudioRoadmapRun):Promise<RunReceipt>;
  cancel(gameId:string,ownerId:string,runId:string):void|Promise<void>;
  getReceipt(gameId:string,ownerId:string,runId:string):RunReceipt|null|Promise<RunReceipt|null>;
  busy?(gameId:string):boolean|Promise<boolean>;
};
type Options={file?:string;now?:()=>number;tickMs?:number;concurrency?:number;closeMs?:number;deferStart?:boolean};
type Stored={roadmap:StudioRoadmap;queued:boolean;ip:string|null;activeRun:string|null};
const MAX_STAGES=12, MAX_DRAFTS=8, MAX_HISTORY=20, MAX_QUEUE_SCAN=64;
const MIN_CREDIT=20_000; // 2¢ in integer millionths, matching the detached daily ledger hold
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actions=new Set<StudioRoadmapAction>(['approve','advance','pause','resume','cancel']);
const terminal=new Set(['done','cancelled']);
const record=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const bad=(message:string)=>new HttpError(400,message);
const conflict=(message:string)=>new HttpError(409,message);
const missing=()=>new HttpError(404,'No such roadmap');
function boundedText(value:unknown,max:number,label:string,allowEmpty=false):string{
  if(typeof value!=='string'||value.length>max)throw bad(label+' is too long or invalid');
  const s=redactDiagnostic(value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu,' ').trim()).slice(0,max);
  if(!allowEmpty&&!s)throw bad(label+' is required');
  return s;
}
export function parseStudioRoadmapDraft(raw:unknown):StudioRoadmapDraft{
  if(!record(raw)||raw.autonomy!=='guided'&&raw.autonomy!=='automatic'||typeof raw.autoResume!=='boolean'||typeof raw.mentor!=='boolean'||
      !Number.isSafeInteger(raw.base)||Number(raw.base)<1||!Array.isArray(raw.stages)||!raw.stages.length||raw.stages.length>MAX_STAGES||
      !record(raw.brief)||raw.brief.version!==1)throw bad('Invalid roadmap draft');
  let brief:StudioBrief;
  try{brief=validateStudioBrief(raw.brief);}catch(e){throw bad(safeMessage(e,'Invalid studio brief'));}
  for(const key of STUDIO_BRIEF_FIELDS)brief[key]=redactDiagnostic(brief[key]).slice(0,400);
  const stages=raw.stages.map((r):StudioStageSpec=>{
    if(!record(r))throw bad('Invalid roadmap stage');
    return {title:boundedText(r.title,80,'Stage title'),goal:boundedText(r.goal,1000,'Stage goal'),acceptance:boundedText(r.acceptance,800,'Stage acceptance')};
  });
  return {goal:boundedText(raw.goal,1200,'Roadmap goal'),autonomy:raw.autonomy,autoResume:raw.autonomy==='automatic'&&raw.autoResume,mentor:raw.mentor,brief,stages,base:Number(raw.base)};
}
const safeMessage=(e:unknown,fallback='The stage could not be completed.')=>redactDiagnostic(String(e instanceof Error?e.message:e??'')).slice(0,420)||fallback;
const dayOf=(now:number)=>new Date(now).toISOString().slice(0,10);
const ipOk=(ip:unknown):ip is string=>typeof ip==='string'&&isIP(ip)!==0;
function credits(raw:string|number){
  // The ledger exposes exact decimal amounts; malformed values fail closed.
  const text=String(raw);
  if(!/^\d{1,7}(?:\.\d{1,6})?$/.test(text))return null;
  const [whole,frac='']=text.split('.');
  return Number(whole)*1_000_000+Number(frac.padEnd(6,'0'));
}
type BudgetGate={kind:'ok'}|{kind:'paused'|'budget-wait';reason:string};
function checkBudget(b:Awaited<ReturnType<StudioRoadmapDeps['budget']>>):BudgetGate{
  if(!b?.on)return {kind:'paused',reason:'Enable and fund the project’s daily budget before continuing.'};
  const free=credits(b.free),used=credits(b.usedToday),daily=credits(b.dayLimit),held=credits(b.held);
  if(free===null||used===null||daily===null||held===null)return {kind:'paused',reason:'Project budget could not be confirmed. Check it before resuming.'};
  if(daily<=0)return {kind:'paused',reason:'The daily budget is invalid. Check your project budget before resuming.'};
  const need=Math.min(MIN_CREDIT,daily); // same rule as the funded daily ledger hold
  if(free<need)return {kind:'paused',reason:'The project has insufficient available credits. Add funds and explicitly resume.'};
  if(daily-used-held<need){
    // A temporary reservation by some other job is not proof that daily
    // spending is exhausted; avoid scheduling a midnight wake from that alone.
    if(daily-used>=need)return {kind:'paused',reason:'Credits are reserved by other work. Check your daily budget before resuming.'};
    return {kind:'budget-wait',reason:'The project reached its daily budget. No additional stage will start today.'};
  }
  return {kind:'ok'};
}
function stagePrompt(r:StudioRoadmap,s:StudioStage):{text:string;constraints:string;studioStage:StudioStageContext}{
  // Explicitly separate the *approved current stage* from the destination
  // vision. The builder must not silently complete unrelated future stages.
  const text=['Stage '+(r.next+1)+'/'+r.stages.length+': '+s.title,
    'Goal: '+s.goal,'Acceptance: '+s.acceptance,
    'Only change this approved stage; preserve working systems and state.'].join('\n');
  // Maximum validated stage lengths + fixed labels are below 2,000 characters.
  if(text.length>2000)throw bad('Approved stage prompt exceeds the wish limit');
  const constraints=('Roadmap destination (context only; do not implement future stages): '+r.goal).slice(0,800);
  // The full immutable approved brief is carried separately in trusted studio
  // context; it is not squashed into the stage wish. The first approved
  // milestone explicitly approved as a first playable foundation receives
  // the full gate. A targeted existing-project stage zero does not.
  const firstPlayable=r.next===0&&/\b(first playable|playable (?:core loop|slice|foundation)|vertical slice|new game|from scratch|complete playable (?:game|slice))\b/i.test(s.title+' '+s.goal);
  return {text,constraints,studioStage:{index:r.next,total:r.stages.length,title:s.title,acceptance:s.acceptance,firstPlayable}};
}

export function createStudioRoadmaps(deps:StudioRoadmapDeps,options:Options={}){
  const file=options.file??path.join(dataDir(),'studio-roadmaps.sqlite');
  if(file!==':memory:')mkdirSync(path.dirname(file),{recursive:true});
  const db=new DatabaseSync(file);
  try { db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS studio_roadmaps (
      id TEXT PRIMARY KEY, game TEXT NOT NULL, owner TEXT NOT NULL, status TEXT NOT NULL,
      revision INTEGER NOT NULL, updated INTEGER NOT NULL, queued INTEGER NOT NULL,
      ip TEXT, budget_day TEXT, active_run TEXT, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS studio_by_owner ON studio_roadmaps(game,owner,updated);
    CREATE INDEX IF NOT EXISTS studio_queue ON studio_roadmaps(status,queued,budget_day,updated);
    CREATE INDEX IF NOT EXISTS studio_active ON studio_roadmaps(active_run) WHERE active_run IS NOT NULL;`); } catch(error) { db.close(); throw error; }
  let started=!options.deferStart,stopped=false,closed=false,ticking:Promise<void>|null=null,closing:Promise<void>|null=null;
  const jobs=new Map<string,Promise<void>>();
  const now=options.now??Date.now;
  const concurrency=Math.max(1,Math.min(4,Math.floor(Number.isFinite(options.concurrency)?options.concurrency!:2)));
  const decode=(row:Record<string,unknown>):Stored=>({roadmap:JSON.parse(String(row.body)),queued:!!row.queued,ip:row.ip===null?null:String(row.ip),activeRun:row.active_run===null?null:String(row.active_run)});
  function getStored(game:string,owner:string,id:string):Stored{
    if(typeof id!=='string'||!ID.test(id))throw missing();
    const row=db.prepare('SELECT body,queued,ip,active_run FROM studio_roadmaps WHERE id=? AND game=? AND owner=?').get(id,game,owner);
    if(!row)throw missing();
    return decode(row);
  }
  function byId(id:string):Stored|null{
    const row=db.prepare('SELECT body,queued,ip,active_run FROM studio_roadmaps WHERE id=?').get(id);
    return row?decode(row):null;
  }
  function save(previous:Stored,next:Stored){
    if(closed)throw new HttpError(503,'Roadmap service is stopping');
    const r=next.roadmap;
    r.revision=previous.roadmap.revision+1;r.updated=now();
    const change=db.prepare('UPDATE studio_roadmaps SET status=?,revision=?,updated=?,queued=?,ip=?,budget_day=?,active_run=?,body=? WHERE id=? AND revision=?')
      .run(r.status,r.revision,r.updated,next.queued?1:0,next.ip,r.budgetDay??null,next.activeRun,JSON.stringify(r),r.id,previous.roadmap.revision);
    if(!change.changes)throw conflict('The roadmap changed. Reload before continuing.');
    return next;
  }
  const copy=(current:Stored):Stored=>({roadmap:structuredClone(current.roadmap),queued:current.queued,ip:current.ip,activeRun:current.activeRun});
  function stageOf(r:StudioRoadmap){return r.stages[r.next];}
  function stopRoadmap(current:Stored,status:StudioRoadmap['status'],reason:string,budgetDay?:string){
    const next=copy(current);
    next.roadmap.status=status;next.roadmap.reason=reason;
    if(budgetDay)next.roadmap.budgetDay=budgetDay;else delete next.roadmap.budgetDay;
    next.queued=status==='budget-wait'&&next.roadmap.autonomy==='automatic'&&next.roadmap.autoResume;
    return save(current,next);
  }
  function clearReason(r:StudioRoadmap){delete r.reason;delete r.budgetDay;}
  function canAcceptApi(){if(stopped||closed)throw new HttpError(503,'Roadmap service is stopping');}
  async function owned(game:string,owner:string){
    const g=await deps.getGame(game);
    if(!g||g.ownerId!==owner)throw missing();
    return g;
  }
  function otherApproved(r:StudioRoadmap){
    return !!db.prepare("SELECT 1 FROM studio_roadmaps WHERE game=? AND owner=? AND id<>? AND (status NOT IN ('draft','done','cancelled') OR active_run IS NOT NULL)").get(r.gameId,r.ownerId,r.id);
  }
  function list(game:string,owner:string):StudioRoadmap[]{
    return db.prepare('SELECT body FROM studio_roadmaps WHERE game=? AND owner=? ORDER BY updated DESC, id DESC LIMIT 40').all(game,owner)
      .map(row=>JSON.parse(String(row.body)) as StudioRoadmap);
  }
  async function create(game:string,owner:string,raw:unknown):Promise<StudioRoadmap>{
    canAcceptApi();const draft=parseStudioRoadmapDraft(raw),g=await owned(game,owner);canAcceptApi();
    if(g.draft!==draft.base)throw conflict('The draft changed. Create a roadmap against the current revision.');
    const drafts=Number(db.prepare("SELECT COUNT(*) n FROM studio_roadmaps WHERE game=? AND owner=? AND status='draft'").get(game,owner)!.n);
    if(drafts>=MAX_DRAFTS)throw new HttpError(429,'Too many roadmap drafts. Cancel an old draft first.');
    const timestamp=now(),id=randomUUID();
    const r:StudioRoadmap={id,gameId:game,ownerId:owner,created:timestamp,updated:timestamp,revision:1,goal:draft.goal,autonomy:draft.autonomy,
      autoResume:draft.autoResume,mentor:draft.mentor,brief:draft.brief,status:'draft',stages:draft.stages.map((s,i)=>({...s,id:'stage-'+(i+1),status:'pending'})),
      next:0,base:draft.base};
    db.prepare('INSERT INTO studio_roadmaps VALUES(?,?,?,?,?,?,0,NULL,NULL,NULL,?)').run(id,game,owner,r.status,r.revision,timestamp,JSON.stringify(r));
    // Retain bounded history, never deleting a cancelled stage still settling.
    db.prepare("DELETE FROM studio_roadmaps WHERE id IN (SELECT id FROM studio_roadmaps WHERE game=? AND owner=? AND status IN ('done','cancelled') AND active_run IS NULL ORDER BY updated DESC LIMIT -1 OFFSET ?)").run(game,owner,MAX_HISTORY);
    return r;
  }
  function kick(){if(started&&!stopped&&!closed)queueMicrotask(()=>{void tick().catch(e=>console.error('Roadmap scheduler:',safeMessage(e)));});}
  async function action(game:string,owner:string,id:string,revision:number,what:StudioRoadmapAction,ip?:string):Promise<StudioRoadmap>{
    canAcceptApi();
    if(!Number.isSafeInteger(revision)||!actions.has(what))throw bad('Invalid roadmap action');
    await owned(game,owner);canAcceptApi();
    const spends=what==='approve'||what==='advance'||what==='resume';
    if(spends&&(!ipOk(ip)||!await deps.authorize(game,owner)))throw new HttpError(403,'Roadmap spending is not available to this owner');
    const latestGame=spends?await owned(game,owner):null;
    canAcceptApi();
    const current=getStored(game,owner,id),r=current.roadmap;
    if(r.revision!==revision)throw conflict('The roadmap changed. Reload before continuing.');
    const next=copy(current),n=next.roadmap,s=stageOf(n);
    if(spends){
      if(current.activeRun||s?.status==='running')throw conflict('The current stage is still settling.');
      if(otherApproved(r))throw conflict('Another approved roadmap for this game is still active.');
      if(latestGame?.draft!==r.base)throw conflict('The draft changed. Cancel this roadmap and create one against the current revision.');
      next.ip=ip!;
    }
    if(what==='approve'){
      if(r.status!=='draft')throw conflict('Only a draft roadmap can be approved.');
      n.status='ready';next.queued=r.autonomy==='automatic';clearReason(n);
    }else if(what==='advance'){
      if(r.status!=='ready'||r.autonomy!=='guided'||current.queued||!s||s.status!=='pending')throw conflict('No guided stage is ready to advance.');
      next.queued=true;clearReason(n);
    }else if(what==='pause'){
      if(!['ready','running','budget-wait'].includes(r.status))throw conflict('This roadmap cannot be paused.');
      n.status='paused';next.queued=false;delete n.budgetDay;
      n.reason=current.activeRun?'The current stage may finish; no further stages will begin.':'Paused by the owner.';
    }else if(what==='resume'){
      if(!['paused','failed','interrupted','budget-wait'].includes(r.status)||!s)throw conflict('This roadmap cannot be resumed.');
      // Explicit resume is a new approval to retry a *stopped* stage against
      // the confirmed current base. Never reuse its old run ID.
      if(s.status==='failed'||s.status==='interrupted'){
        s.status='pending';delete s.runId;delete s.base;delete s.version;
      }
      n.status='ready';next.queued=r.autonomy==='automatic';clearReason(n);
    }else if(what==='cancel'){
      if(terminal.has(r.status))throw conflict('This roadmap is already finished.');
      n.status='cancelled';next.queued=false;delete n.budgetDay;
      n.reason=current.activeRun?'Cancelling the active stage. A commit already in progress may still finish; no later stages will start.':'Cancelled by the owner.';
    }
    const saved=save(current,next);
    if(what==='cancel'&&saved.activeRun){
      // Cancel only the exact durable run. A commit may be non-cancellable;
      // reconcile its actual receipt rather than pretending it was rolled back.
      try{await deps.cancel(game,owner,saved.activeRun);}catch{/* cancellation race; no new stage is queued */}
    }
    kick();return (byId(id)??saved).roadmap;
  }

  async function readReceipt(r:StudioRoadmap,runId:string){
    try{return await deps.getReceipt(r.gameId,r.ownerId,runId);}catch(e){
      if(e instanceof HttpError&&e.status===404)return null;
      throw e;
    }
  }
  async function reconcile(id:string,runId:string,receipt:RunReceipt|null,error?:unknown,restarting=false){
    if(closed)return;
    const initial=byId(id);if(!initial||initial.activeRun!==runId)return;
    let actualDraft:number|undefined;
    try{
      const g=await deps.getGame(initial.roadmap.gameId);
      if(g?.ownerId===initial.roadmap.ownerId)actualDraft=g.draft;
    }catch{/* fail closed if current draft cannot be verified */}
    if(closed)return;
    const current=byId(id);if(!current||current.activeRun!==runId)return;
    const next=copy(current),r=next.roadmap,s=stageOf(r);
    if(!s||s.runId!==runId||s.status!=='running')return;
    const same=receipt&&receipt.id===runId&&receipt.gameId===r.gameId&&receipt.base===s.base;
    const accepted=!!same&&receipt!.status==='done'&&Number.isSafeInteger(receipt!.version)&&receipt!.version!>s.base!;
    const keepPaused=r.status==='paused',keepCancelled=r.status==='cancelled';
    next.activeRun=null;next.queued=false;delete r.budgetDay;
    if(accepted){
      const version=receipt!.version!;
      s.version=version;s.summary=safeMessage(receipt!.summary,'Validated version saved.');r.base=version;
      const partial=receipt!.partial===true||/^Validated partial update;/i.test(receipt!.summary??'');
      if(partial){
        s.status='failed';
        if(!keepCancelled)r.status='paused';
        r.reason='A validated partial update was saved; remaining stage work is not complete. Inspect it before explicitly resuming.';
        if(actualDraft!==version)r.reason+=' The current draft also differs from the recorded version; create a fresh roadmap.';
      }else{
        s.status='done';r.next++;
        if(keepCancelled){r.status='cancelled';r.reason='The active commit completed before cancellation. No further stages started.';}
        else if(actualDraft!==version){r.status='paused';r.reason='The saved stage completed, but the current draft differs or cannot be verified. Create a fresh roadmap before continuing.';}
        else if(r.next===r.stages.length){r.status='done';clearReason(r);}
        else if(keepPaused){r.status='paused';r.reason='Stage completed. Paused by the owner.';}
        else{r.status='ready';next.queued=r.autonomy==='automatic';clearReason(r);}
      }
    }else{
      // No successful exact-version receipt: never guess whether the model
      // charged or a crash committed code during the journal/file boundary.
      const interrupted=restarting||!same||receipt!.status==='interrupted'||receipt!.status==='working'||receipt!.status==='applying'||receipt!.status==='cancelled';
      s.status=interrupted?'interrupted':'failed';
      const reported=same?receipt!.events?.slice().reverse().find(e=>e.event.type==='error')?.event:undefined;
      s.summary=safeMessage(reported&&reported.type==='error'?reported.message:error,restarting?'Server restarted during a stage. Its paid work will not be replayed automatically.':'No confirmed completed version was recorded for this stage.');
      if(keepCancelled){r.status='cancelled';r.reason='Roadmap cancelled; no later stages will start.';}
      else{
        r.status=interrupted?'interrupted':'failed';
        r.reason=s.summary+(actualDraft!==s.base?' Check the current draft and create a fresh roadmap if it changed.':' Review the current draft before explicitly resuming.');
      }
    }
    save(current,next);
  }

  async function launch(job:StudioRoadmapRun,id:string){
    let receipt:RunReceipt|null=null,err:unknown;
    try{
      if(stopped)throw new Error('Server stopping before stage dispatch');
      if(!job.canStart())throw new Error('Cancelled before stage dispatch');
      receipt=await deps.runDetached(job);
    }catch(e){
      err=e;
      try{
        const current=byId(id);
        if(current)receipt=await readReceipt(current.roadmap,job.runId);
      }catch{/* unresolved journal state, stop and require owner review */}
    }
    try{await reconcile(id,job.runId,receipt,err);}catch(e){if(!closed)console.error('Roadmap reconciliation:',safeMessage(e));}
  }

  async function dispatch(row:Stored){
    const r=row.roadmap;
    if(stopped||closed||jobs.size>=concurrency||row.activeRun||!row.queued)return;
    if(r.status==='budget-wait'){
      if(r.autonomy!=='automatic'||!r.autoResume||!r.budgetDay||r.budgetDay>=dayOf(now()))return;
    }else if(r.status!=='ready')return;
    // All remote/local checks happen before atomically claiming the stage.
    // Re-read the exact roadmap revision after awaits so pause/cancel wins.
    let game:{ownerId:string;draft:number}|null=null,authorized=false,gate:BudgetGate={kind:'paused',reason:'Project budget could not be confirmed. Check it before resuming.'},busy=false;
    try{
      game=await deps.getGame(r.gameId);
      authorized=!!game&&game.ownerId===r.ownerId&&await deps.authorize(r.gameId,r.ownerId);
      if(authorized){
        busy=!!await deps.busy?.(r.gameId);
        gate=checkBudget(await deps.budget(r.gameId));
      }
    }catch{/* owner policy or budget check unavailable: stop without spending */}
    if(stopped||closed)return;
    const current=byId(r.id);
    if(!current||current.roadmap.revision!==r.revision||!current.queued||current.activeRun)return;
    if(!authorized||!ipOk(current.ip)){
      stopRoadmap(current,'paused','Owner authorization or trusted approval context is no longer valid. Explicitly resume after resolving it.');return;
    }
    if(game?.draft!==r.base){stopRoadmap(current,'paused','The draft changed. Create a fresh roadmap against the current revision.');return;}
    if(otherApproved(r)){stopRoadmap(current,'paused','Another approved roadmap is active. Cancel it before resuming.');return;}
    if(busy||jobs.size>=concurrency)return;
    if(gate.kind!=='ok'){
      stopRoadmap(current,gate.kind,gate.reason,gate.kind==='budget-wait'?dayOf(now()):undefined);return;
    }
    const next=copy(current),roadmap=next.roadmap,s=stageOf(roadmap);
    if(!s||s.status!=='pending'){
      stopRoadmap(current,'interrupted','No pending stage could be safely started. Inspect this roadmap.');return;
    }
    const runId=randomUUID();
    s.status='running';s.runId=runId;s.base=roadmap.base;delete s.version;delete s.summary;
    roadmap.status='running';clearReason(roadmap);next.queued=false;next.activeRun=runId;
    const prompt=stagePrompt(roadmap,s);
    const job:StudioRoadmapRun={gameId:roadmap.gameId,ownerId:roadmap.ownerId,runId,base:roadmap.base,ip:current.ip!,brief:roadmap.brief,mentor:roadmap.mentor,...prompt,
      canStart(){
        if(stopped||closed)return false;
        const approved=byId(roadmap.id);
        return approved?.activeRun===runId&&approved.roadmap.status!=='cancelled';
      }};
    // The run ID and exact base become durable BEFORE invoking the existing
    // funded one-wish pipeline. No scheduler replay is allowed after a crash.
    save(current,next);
    const promise=Promise.resolve().then(()=>launch(job,roadmap.id)).finally(()=>{jobs.delete(roadmap.id);kick();});
    jobs.set(roadmap.id,promise);
  }
  async function pass(){
    if(stopped||closed)return;
    const active=db.prepare('SELECT body,queued,ip,active_run FROM studio_roadmaps WHERE active_run IS NOT NULL ORDER BY updated LIMIT ?').all(MAX_QUEUE_SCAN).map(decode);
    // Startup and unexpected promise failure: reconcile only, never re-dispatch a claimed ID.
    for(const row of active){
      if(stopped||closed)return;
      if(jobs.has(row.roadmap.id))continue;
      let receipt:RunReceipt|null=null,err:unknown;
      try{receipt=await readReceipt(row.roadmap,row.activeRun!);}catch(e){err=e;}
      await reconcile(row.roadmap.id,row.activeRun!,receipt,err,true);
    }
    if(stopped||closed||jobs.size>=concurrency)return;
    const today=dayOf(now());
    const rows=db.prepare("SELECT body,queued,ip,active_run FROM studio_roadmaps WHERE queued=1 AND active_run IS NULL AND (status='ready' OR (status='budget-wait' AND budget_day<?)) ORDER BY updated,id LIMIT ?")
      .all(today,MAX_QUEUE_SCAN).map(decode);
    for(const row of rows){
      if(stopped||closed||jobs.size>=concurrency)return;
      await dispatch(row);
    }
  }
  function tick():Promise<void>{
    if(!started||stopped||closed)return Promise.resolve();
    if(ticking)return ticking;
    const promise=pass().finally(()=>{if(ticking===promise)ticking=null;});
    ticking=promise;return promise;
  }
  let interval:ReturnType<typeof setInterval>|null=null;
  // Defer recovery/paid dispatch until the application's listeners, provider,
  // social service and other dependencies have fully initialized.
  function start(){
    if(stopped||closed||interval)return;
    started=true;
    if(options.tickMs===0)return;
    interval=setInterval(()=>void tick().catch(e=>console.error('Roadmap scheduler:',safeMessage(e))),Math.max(250,Math.min(60_000,Number.isFinite(options.tickMs)?options.tickMs!:2500)));
    interval.unref();kick();
  }
  if(!options.deferStart)start();
  function stop(){stopped=true;if(interval)clearInterval(interval);interval=null;}
  function close():Promise<void>{
    if(closing)return closing;
    stop();
    closing=(async()=>{
    // The app calls wisher.abortAll() after stop. If a storage/provider operation
    // somehow never settles, leave claimed IDs durable for restart reconciliation.
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      await Promise.race([Promise.allSettled([...(ticking?[ticking]:[]),...jobs.values()]),
        new Promise<void>(resolve=>{timer=setTimeout(resolve,Math.max(10,Math.min(60000,options.closeMs??30000)));})]);
    }finally{clearTimeout(timer);closed=true;db.close();}
    })();
    return closing;
  }
  return {list,get:(game:string,owner:string,id:string)=>getStored(game,owner,id).roadmap,create,action,tick,start,stop,close};
}
export type StudioRoadmaps=ReturnType<typeof createStudioRoadmaps>;
