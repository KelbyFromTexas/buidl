import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStudioRoadmaps, parseStudioRoadmapDraft, type StudioRoadmapRun } from '../server/studio-roadmap.ts';
import { emptyStudioBrief } from '../genie/studio-interview.ts';
import type { StudioRoadmapDraft } from '../genie/studio-contract.ts';
import type { RunReceipt } from '../genie/run-contract.ts';

const GAME='game000001',OWNER='owner-fixture',IP='192.0.2.4';
const wait=()=>new Promise(r=>setTimeout(r,5));
function draft(auto=false,autoResume=false,count=2,base=1):StudioRoadmapDraft{
  return {goal:'Build a complete original puzzle expedition',autonomy:auto?'automatic':'guided',autoResume,mentor:true,
    brief:{...emptyStudioBrief('Explore and discover'),genre:'Puzzle',scope:'One playable objective',constraints:'Preserve progress'},
    stages:Array.from({length:count},(_,i)=>({title:'Approved stage '+(i+1)+(i===0?' — First playable core loop':''),goal:'Implement mechanic '+(i+1),acceptance:'Pass objective test '+(i+1)})),base};
}
function fixture(file=':memory:',opts:{clock?:number;closeMs?:number}={}){
  let clock=opts.clock??Date.parse('2026-01-01T12:00:00Z');
  let authorized=true,game={ownerId:OWNER,draft:1},busy=false;
  let budget={on:true,free:'5',usedToday:'0',dayLimit:'3',held:'0',jobLimit:'0.001'};
  const jobs:StudioRoadmapRun[]=[],receipts=new Map<string,RunReceipt>(),resolvers=new Map<string,(r:RunReceipt)=>void>();
  const deps={
    getGame:(id:string)=>id===GAME?{...game}:null,
    authorize:(id:string,owner:string)=>authorized&&id===GAME&&owner===OWNER,
    budget:()=>({...budget}),
    busy:()=>busy,
    runDetached:async(job:StudioRoadmapRun)=>{
      jobs.push(job);
      receipts.set(job.runId,{id:job.runId,gameId:job.gameId,base:job.base,prompt:job.text,constraints:job.constraints,
        context:[],review:false,status:'working',started:clock,updated:clock,events:[]});
      return new Promise<RunReceipt>(r=>resolvers.set(job.runId,r));
    },
    getReceipt:(_g:string,_o:string,id:string)=>receipts.get(id)??null,
    cancel:(_g:string,_o:string,id:string)=>finish(id,'cancelled'),
  };
  function finish(id:string,status:RunReceipt['status']='done',partial=false,version?:number){
    const receipt=receipts.get(id)!;assert.ok(receipt,'no receipt');
    receipt.status=status;receipt.updated=clock;
    if(status==='done'){
      receipt.version=version??receipt.base+1;game.draft=receipt.version;
      receipt.summary=partial?'Validated partial update; remaining work not completed.':'Validated done';
      if(partial)receipt.partial=true;
    }else receipt.events.push({seq:1,at:clock,event:{type:'error',message:'Stopped fixture'}});
    resolvers.get(id)?.(structuredClone(receipt));resolvers.delete(id);
  }
  const create=()=>createStudioRoadmaps(deps,{file,now:()=>clock,tickMs:0,closeMs:opts.closeMs??30});
  let manager=create();
  async function until(id:string,predicate:(r:any)=>boolean){for(let i=0;i<100;i++){
    await manager.tick();const a=manager.get(GAME,OWNER,id);if(predicate(a))return a;await wait();
  }assert.fail('Roadmap did not settle: '+JSON.stringify(manager.get(GAME,OWNER,id)));}
  async function action(id:string,action:any){const cur=manager.get(GAME,OWNER,id);return manager.action(GAME,OWNER,id,cur.revision,action,IP);}
  return {get manager(){return manager;},reopen(){manager=create();return manager;},jobs,receipts,finish,until,action,
    budget(p:Partial<typeof budget>){budget={...budget,...p};},draftVersion(v:number){game.draft=v;},allow(v:boolean){authorized=v;},busy(v:boolean){busy=v;},
    day(n:number){clock+=n*86_400_000;},get clock(){return clock;}};
}

test('guided draft and each advance require explicit approval; version CAS, exact immutable stage context, partial stops and explicit retry',async t=>{
  const f=fixture();t.after(()=>f.manager.close());
  const plan=await f.manager.create(GAME,OWNER,draft());
  assert.equal(plan.revision,1);assert.equal(plan.status,'draft');assert.equal(f.jobs.length,0);
  assert.deepEqual(f.manager.list(GAME,'stranger'),[]);
  assert.throws(()=>f.manager.get(GAME,'stranger',plan.id),/No such/);
  await assert.rejects(f.manager.action(GAME,'stranger',plan.id,1,'approve',IP),/No such/);
  await assert.rejects(f.manager.action(GAME,OWNER,plan.id,1,'approve','bad-origin'),/not available/);
  const ready=await f.action(plan.id,'approve');assert.equal(ready.status,'ready');
  await f.manager.tick();assert.equal(f.jobs.length,0,'guided approval alone must not spend');
  const queued=await f.action(plan.id,'advance');
  await assert.rejects(f.manager.action(GAME,OWNER,plan.id,ready.revision,'advance',IP),/roadmap changed/i);
  let r=await f.until(plan.id,x=>x.status==='running');assert.equal(f.jobs.length,1);
  const first=f.jobs[0]!;assert.equal(first.base,1);assert.equal(first.ip,IP);
  assert.ok(first.mentor);assert.deepEqual(first.brief,plan.brief);
  assert.equal(first.studioStage.firstPlayable,true);
  assert.match(first.text,/Approved stage 1/);assert.match(first.text,/Implement mechanic 1/);assert.match(first.text,/Pass objective test 1/);
  assert.doesNotMatch(JSON.stringify(r),/192\.0\.2\.4/);
  f.finish(first.runId);
  r=await f.until(plan.id,x=>x.status==='ready'&&x.next===1);
  assert.equal(r.base,2);assert.equal(r.stages[0].version,2);assert.equal(f.jobs.length,1);
  await f.action(plan.id,'advance');await f.until(plan.id,x=>x.status==='running');
  const second=f.jobs[1]!;assert.equal(second.base,2);assert.equal(second.studioStage.firstPlayable,false);
  f.finish(second.runId,'done',true);
  r=await f.until(plan.id,x=>x.status==='paused');
  assert.equal(r.next,1);assert.equal(r.base,3);assert.equal(r.stages[1].status,'failed');assert.equal(r.stages[1].version,3);
  assert.match(r.reason,/partial/);await f.manager.tick();assert.equal(f.jobs.length,2);
  r=await f.action(plan.id,'resume');assert.equal(r.status,'ready');assert.equal(r.stages[1].status,'pending');
  await f.manager.tick();assert.equal(f.jobs.length,2,'guided resume is not Advance');
  await f.action(plan.id,'advance');await f.until(plan.id,x=>x.status==='running');
  const third=f.jobs[2]!;assert.notEqual(third.runId,second.runId);assert.equal(third.base,3);
  f.finish(third.runId);
  r=await f.until(plan.id,x=>x.status==='done');assert.equal(r.next,2);assert.equal(r.base,4);assert.equal(f.jobs.length,3);
  assert.equal(queued.revision,ready.revision+1);
});

test('automatic approved stages wait for real daily exhaustion and only resume on the next UTC date when opted in, funded and authorized',async t=>{
  const f=fixture();t.after(()=>f.manager.close());
  const plan=await f.manager.create(GAME,OWNER,draft(true,true,3));
  await f.action(plan.id,'approve');await f.until(plan.id,x=>x.status==='running');
  f.budget({usedToday:'3'});f.finish(f.jobs[0]!.runId);
  let r=await f.until(plan.id,x=>x.status==='budget-wait');
  assert.equal(r.next,1);assert.equal(r.budgetDay,'2026-01-01');assert.equal(f.jobs.length,1);
  for(let i=0;i<4;i++)await f.manager.tick();
  assert.equal(f.jobs.length,1);
  f.budget({usedToday:'0'});await f.manager.tick();assert.equal(f.jobs.length,1,'same day does not auto resume even if budget rises');
  f.day(1);
  await f.until(plan.id,x=>x.status==='running');assert.equal(f.jobs.length,2);
  f.budget({usedToday:'3'});f.finish(f.jobs[1]!.runId);
  await f.until(plan.id,x=>x.status==='budget-wait');
  f.day(1);f.budget({usedToday:'0',free:'0'});await f.until(plan.id,x=>x.status==='paused');
  assert.equal(f.jobs.length,2);
  f.day(1);f.budget({free:'5'});await f.manager.tick();assert.equal(f.jobs.length,2,'unfunded next-day wait stops; no unattended retry after deposit');
  await f.action(plan.id,'resume');await f.until(plan.id,x=>x.status==='running');f.finish(f.jobs[2]!.runId);await f.until(plan.id,x=>x.status==='done');
});

test('no opt-in or no current authorization prevents midnight spending; temporary reservations are not daily exhaustion',async t=>{
  const f=fixture();t.after(()=>f.manager.close());
  let plan=await f.manager.create(GAME,OWNER,draft(true,false,1));
  f.budget({usedToday:'3'});await f.action(plan.id,'approve');await f.until(plan.id,x=>x.status==='budget-wait');
  f.day(1);f.budget({usedToday:'0'});await f.manager.tick();assert.equal(f.jobs.length,0);
  await f.action(plan.id,'cancel');
  plan=await f.manager.create(GAME,OWNER,draft(true,true,1));
  f.budget({usedToday:'3'});await f.action(plan.id,'approve');await f.until(plan.id,x=>x.status==='budget-wait');
  f.day(1);f.budget({usedToday:'0'});f.allow(false);
  await f.until(plan.id,x=>x.status==='paused');assert.equal(f.jobs.length,0);
  await f.action(plan.id,'cancel');f.allow(true);
  plan=await f.manager.create(GAME,OWNER,draft(true,true,1));
  f.budget({usedToday:'2',held:'1'});await f.action(plan.id,'approve');
  const paused=await f.until(plan.id,x=>x.status==='paused');assert.match(paused.reason,/reserved/);
  assert.equal(paused.budgetDay,undefined);assert.equal(f.jobs.length,0);
  f.day(2);f.budget({usedToday:'0',held:'0'});await f.manager.tick();assert.equal(f.jobs.length,0);
});

test('pause and cancel stop automatic dispatch, including active stage; duplicate approved roadmap rejected',async t=>{
  const f=fixture();t.after(()=>f.manager.close());
  const plan=await f.manager.create(GAME,OWNER,draft(true,true,3));
  const competing=await f.manager.create(GAME,OWNER,draft(true,true,1));
  await f.action(plan.id,'approve');await f.until(plan.id,x=>x.status==='running');
  await assert.rejects(f.action(competing.id,'approve'),/Another approved roadmap/);
  let r=await f.action(plan.id,'pause');assert.equal(r.status,'paused');
  assert.equal(r.stages[0].status,'running');
  await assert.rejects(f.action(plan.id,'resume'),/still settling/);
  f.finish(f.jobs[0]!.runId);
  r=await f.until(plan.id,x=>x.status==='paused'&&x.next===1);assert.equal(r.base,2);
  await f.manager.tick();assert.equal(f.jobs.length,1);
  await f.action(plan.id,'resume');await f.until(plan.id,x=>x.status==='running');
  await f.action(plan.id,'cancel');
  r=await f.until(plan.id,x=>x.status==='cancelled'&&x.stages[1].status==='interrupted');
  assert.equal(r.next,1);assert.equal(r.base,2);
  await f.manager.tick();assert.equal(f.jobs.length,2);
});

test('restart reconciles a confirmed exact receipt without replaying; interrupted or missing paid stage stops',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'studio-roadmap-restart-'));
  const file=path.join(dir,'roadmap.sqlite');
  const f=fixture(file,{closeMs:10});t.after(async()=>{await f.manager.close();await rm(dir,{recursive:true,force:true});});
  const plan=await f.manager.create(GAME,OWNER,draft(true,true,3));
  await f.action(plan.id,'approve');await f.until(plan.id,x=>x.status==='running');
  const first=f.jobs[0]!;
  await f.manager.close();
  // Wisher committed independently after roadmap process stopped.
  f.finish(first.runId);f.reopen();
  let r=await f.until(plan.id,x=>x.status==='running'&&x.next===1);
  assert.equal(f.jobs.length,2);assert.equal(r.stages[0].version,2);assert.equal(f.jobs[1]!.base,2);
  const second=f.jobs[1]!;
  await f.manager.close();
  f.receipts.delete(second.runId); // unknown durable result: never infer no paid work
  f.reopen();r=await f.until(plan.id,x=>x.status==='interrupted');
  assert.equal(r.next,1);assert.equal(r.stages[1].runId,second.runId);
  for(let i=0;i<4;i++)await f.manager.tick();
  assert.equal(f.jobs.length,2);
  f.draftVersion(3);
  await assert.rejects(f.action(plan.id,'resume'),/draft changed/i);
});

test('strict draft validation, version drift, budget-off and private approval context',async t=>{
  assert.throws(()=>parseStudioRoadmapDraft({...draft(),stages:[]}),/Invalid/);
  assert.throws(()=>parseStudioRoadmapDraft({...draft(),stages:[{title:'x',goal:'x',acceptance:'x'.repeat(801)}]}),/invalid/i);
  assert.ok(parseStudioRoadmapDraft({...draft(),brief:emptyStudioBrief()}).brief.version===1);
  const f=fixture();t.after(()=>f.manager.close());
  await assert.rejects(f.manager.create(GAME,OWNER,draft(false,false,1,2)),/draft changed/i);
  const plan=await f.manager.create(GAME,OWNER,draft(true,true,1));
  f.busy(true);await f.action(plan.id,'approve');await f.manager.tick();assert.equal(f.jobs.length,0);
  f.draftVersion(2);f.busy(false);
  const r=await f.until(plan.id,x=>x.status==='paused');assert.match(r.reason,/draft changed/i);assert.equal(f.jobs.length,0);
  await f.action(plan.id,'cancel');
  const next=await f.manager.create(GAME,OWNER,draft(true,true,1,2));f.budget({on:false});
  await f.action(next.id,'approve');await f.until(next.id,x=>x.status==='paused');assert.equal(f.jobs.length,0);
});

test('post-commit draft conflict does not mark the complete roadmap done or trigger another paid stage',async t=>{
  const f=fixture();t.after(()=>f.manager.close());
  const plan=await f.manager.create(GAME,OWNER,{...draft(true,true,1),stages:[{title:'Existing project UI polish',goal:'Improve existing HUD readability',acceptance:'Existing objective and controls work'}]});
  await f.action(plan.id,'approve');await f.until(plan.id,x=>x.status==='running');
  assert.equal(f.jobs[0]!.studioStage.firstPlayable,false);
  f.finish(f.jobs[0]!.runId);f.draftVersion(9);
  const r=await f.until(plan.id,x=>x.status==='paused');
  assert.equal(r.stages[0].status,'done');assert.equal(r.next,1);assert.equal(r.base,2);assert.match(r.reason,/draft differs/);
  await f.manager.tick();assert.equal(f.jobs.length,1);
});


test('sub-two-cent daily cap follows the ledger minimum instead of requiring an extra per-job limit',async t=>{
  const f=fixture();t.after(()=>f.manager.close());
  f.budget({dayLimit:'0.005',free:'0.005',jobLimit:'0.001'});
  const plan=await f.manager.create(GAME,OWNER,draft(true,true,1));
  await f.action(plan.id,'approve');await f.until(plan.id,x=>x.status==='running');
  assert.equal(f.jobs.length,1);f.finish(f.jobs[0]!.runId);await f.until(plan.id,x=>x.status==='done');
});

test('cancel during adapter preflight prevents a late provider claim; close is idempotent',async()=>{
  let provider=0,arrived!:()=>void,go!:()=>void;
  const entering=new Promise<void>(r=>arrived=r),blocked=new Promise<void>(r=>go=r);
  const m=createStudioRoadmaps({
    getGame:()=>({ownerId:OWNER,draft:1}),authorize:()=>true,
    budget:()=>({on:true,free:'2',usedToday:'0',dayLimit:'2',held:'0'}),
    runDetached:async job=>{arrived();await blocked;if(!job.canStart())throw Error('Cancelled before claim');provider++;throw Error('Unexpected model invocation');},
    cancel:()=>{throw Error('No pre-claim run');},getReceipt:()=>null,
  },{file:':memory:',tickMs:0,closeMs:100});
  try{
    const plan=await m.create(GAME,OWNER,draft(true,true,1)),approved=await m.action(GAME,OWNER,plan.id,plan.revision,'approve',IP);
    assert.equal(approved.status,'ready');
    await entering;
    const running=m.get(GAME,OWNER,plan.id);assert.equal(running.status,'running');
    const cancelled=await m.action(GAME,OWNER,plan.id,running.revision,'cancel',IP);assert.equal(cancelled.status,'cancelled');
    go();
    for(let i=0;i<100;i++){const cur=m.get(GAME,OWNER,plan.id);if(cur.stages[0]!.status==='interrupted')break;await wait();}
    assert.equal(m.get(GAME,OWNER,plan.id).stages[0]!.status,'interrupted');assert.equal(provider,0);
  }finally{go();await Promise.all([m.close(),m.close()]);}
});
