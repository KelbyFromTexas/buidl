import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import { createWisher, type GenieLoader, type GenieModule, type WishOptions } from '../server/wish.ts';
import { openLedger } from '../server/ledger.ts';
import { createGame, getGame, readCode } from '../server/store.ts';
import { saveStudioBrief } from '../server/studio-brief.ts';
import { emptyStudioBrief } from '../genie/studio-interview.ts';
import { wishRequest } from '../server/wish-context.ts';
import type { WishRequest } from '../genie/run-contract.ts';

const owner={id:'studio-owner',name:'Owner'}, outsider={id:'studio-other',name:'Other'}, ip='127.0.0.1';
const options:WishOptions={perUser:100,perIp:100,overall:100,concurrency:2,ipConcurrency:1,timeoutMs:4000};
const tracked=(base:number,review=false,mentor=false):WishRequest=>({runId:randomUUID(),base,review,context:[],constraints:'Keep controls',mentor});
const firstStage={index:0,total:2,title:'Playable first slice',acceptance:'Verify start, progress, finish and retry',firstPlayable:true};
const delay=(ms:number)=>new Promise(r=>setTimeout(r,ms));

async function fixture(t:TestContext,load:GenieLoader,over:Partial<WishOptions>={}){
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-studio-detached-'));
  process.env.DATA_DIR=dir;
  const ledger=openLedger({file:':memory:',testCredits:true,markup:1});
  const wisher=createWisher(load,{...options,...over},ledger);
  t.after(async()=>{wisher.abortAll();await wisher.closeRunLog();ledger.close();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  const game=await createGame({ownerId:owner.id,title:'Roadmap fixture',template:'blank'});
  const fund=()=>{ledger.setRules(game.id,{on:true,dayLimit:'3',jobLimit:'0.1'});ledger.credit(game.id,'10','studio-fixture-credit')};
  return {game,ledger,wisher,fund,current:async()=> (await getGame(game.id))!,code:async()=>readCode(game.id,'draft')};
}
const moduleOf=(grantWish:GenieModule['grantWish']):GenieModule=>({genieMode:()=> 'api',grantWish});
const terminal=(r:ReturnType<ReturnType<typeof createWisher>['runReceipt']>)=>r.events.at(-1)?.event;

test('detached approved stage shares the real durable commit, daily funded ledger, owner brief, and exact receipt',async t=>{
  let captured:Parameters<GenieModule['grantWish']>[0]|undefined,held='',late:()=>void=()=>{};
  let f!:Awaited<ReturnType<typeof fixture>>;
  const module=moduleOf(async o=>{
    captured=o;held=f.ledger.view(f.game.id).held;
    assert.ok(o.purse,'roadmap must never call model without funded hold');
    o.purse.spend(.45);
    assert.equal(o.purse.empty(),false,'ordinary per-job cap must not constrain approved daily-funded stages');
    o.onEvent({type:'test',ok:true,errors:[]});
    late=()=>o.onEvent({type:'status',text:'late event must not be journaled'});
    return {code:o.code+'\n// validated roadmap stage',summary:'tested complete'};
  });
  f=await fixture(t,async()=>module);f.fund();
  await saveStudioBrief(f.game.id,owner.id,emptyStudioBrief('PRIVATE_LIVE_BRIEF'));
  const approved=emptyStudioBrief('PRIVATE_APPROVED_BRIEF');
  const request=tracked(1,false,true), before=await f.code();
  const receipt=await f.wisher.runDetached(ip,owner,f.game,'Build a gameplay combat feedback prototype',request,undefined,{studioStage:firstStage,studioBrief:approved});
  assert.equal(held,'3','only the remaining project daily allowance is reserved');
  assert.equal(f.ledger.view(f.game.id).usedToday,'0.45');
  assert.equal(f.ledger.view(f.game.id).held,'0');
  assert.equal(receipt.status,'done');assert.equal(receipt.base,1);assert.equal(receipt.version,2);
  assert.equal(terminal(receipt)?.type,'done');
  assert.equal(await f.code(),before+'\n// validated roadmap stage');
  assert.equal((await f.current()).draft,2);
  assert.equal(captured?.requiredGameplay,true,'first playable stage invokes full gameplay contract');
  assert.deepEqual(captured?.studioStage,firstStage);
  assert.match(captured?.studioContext??'',/PRIVATE_APPROVED_BRIEF/);
  assert.doesNotMatch(captured?.studioContext??'',/PRIVATE_LIVE_BRIEF/);
  assert.match(captured?.studioContext??'',/studio_mentor_guidance/);
  assert.doesNotMatch(captured?.wish??'',/PRIVATE_/,'brief must not alter raw wish routing or cache by text alone');
  assert.doesNotMatch(JSON.stringify(receipt),/PRIVATE_/,'private brief does not enter durable wish transcript by default');
  assert.deepEqual(receipt,f.wisher.runReceipt(f.game.id,owner,receipt.id));
  assert.throws(()=>f.wisher.runReceipt(f.game.id,outsider,receipt.id),/No such wish run/);
  late();assert.deepEqual(receipt,f.wisher.runReceipt(f.game.id,owner,receipt.id));
  assert.equal(f.wisher.isRunning(f.game.id),false);
});

test('budget switched off during asynchronous preflight never falls back to an unfunded provider call',async t=>{
  let calls=0,resolveLoader!:()=>void,entered!:()=>void;
  const gate=new Promise<void>(r=>{resolveLoader=r}),enteredLoad=new Promise<void>(r=>{entered=r});
  const module=moduleOf(async o=>{calls++;return {code:o.code,summary:'should not start'}});
  const f=await fixture(t,async()=>{entered();await gate;return module});
  t.after(()=>resolveLoader());
  f.fund();assert.equal(f.ledger.view(f.game.id).on,true);
  const req=tracked(1);
  const running=f.wisher.runDetached(ip,owner,f.game,'Next roadmap stage',req);
  await enteredLoad;
  f.ledger.setRules(f.game.id,{on:false,dayLimit:'3',jobLimit:'0.1'});
  resolveLoader();
  const r=await running;
  assert.equal(calls,0);assert.equal(r.status,'failed');assert.match(JSON.stringify(terminal(r)),/budget/i);
  assert.equal(f.ledger.view(f.game.id).held,'0');assert.equal(f.ledger.view(f.game.id).usedToday,'0');
  assert.equal((await f.current()).draft,1);
  assert.deepEqual(r,f.wisher.runReceipt(f.game.id,owner,req.runId));
  assert.equal(f.wisher.isRunning(f.game.id),false);
});

test('exact detached cancellation reaches pre-receipt and late providers cannot alter draft or receipt',async t=>{
  let loaderGate!:()=>void,loaderEntered!:()=>void,lateGate!:()=>void,providerEntered!:()=>void;
  const entered=new Promise<void>(r=>{loaderEntered=r}),gate=new Promise<void>(r=>{loaderGate=r});
  const providerSeen=new Promise<void>(r=>{providerEntered=r}),providerGate=new Promise<void>(r=>{lateGate=r});
  let loaderCalls=0,calls=0;
  const module=moduleOf(async o=>{
    calls++;providerEntered();await providerGate; // deliberately ignores cancellation
    o.onEvent({type:'status',text:'LATE_INVALID_OUTPUT'});
    return {code:o.code+'\n// late result',summary:'late'};
  });
  const f=await fixture(t,async()=>{if(loaderCalls++===0){loaderEntered();await gate;}return module;});
  t.after(()=>{loaderGate();lateGate();});f.fund();
  const first=tracked(1),before=await f.code();
  const preflight=f.wisher.runDetached(ip,owner,f.game,'Cancelled during preflight',first);
  await entered;
  assert.throws(()=>f.wisher.cancelRun(f.game.id,outsider,first.runId),/No such wish run/);
  f.wisher.cancelRun(f.game.id,owner,first.runId);
  await assert.rejects(preflight,/cancelled/i);loaderGate();
  assert.equal(f.wisher.isRunning(f.game.id),false);assert.equal(calls,0);
  assert.throws(()=>f.wisher.runReceipt(f.game.id,owner,first.runId),/No such wish run/);

  const second=tracked(1),active=f.wisher.runDetached(ip,owner,f.game,'Cancelled during provider work',second);
  await providerSeen;
  assert.equal(f.wisher.runReceipt(f.game.id,owner,second.runId).status,'working');
  assert.equal(f.ledger.view(f.game.id).held,'3');
  f.wisher.cancelRun(f.game.id,owner,second.runId);
  const cancelled=await active;assert.equal(cancelled.status,'cancelled');assert.equal(f.wisher.isRunning(f.game.id),false);
  assert.equal(f.ledger.view(f.game.id).held,'0');
  lateGate();await delay(20);
  assert.equal(await f.code(),before);assert.equal((await f.current()).draft,1);
  assert.deepEqual(f.wisher.runReceipt(f.game.id,owner,second.runId),cancelled);
  assert.doesNotMatch(JSON.stringify(cancelled.events),/LATE_INVALID_OUTPUT/);
  assert.equal(calls,1);
  await assert.rejects(f.wisher.runDetached(ip,owner,f.game,'duplicate run',second),/already exists/);
  await assert.rejects(f.wisher.runDetached(ip,outsider,f.game,'unauthorized roadmap',tracked(1)),/Only the owner/);
  await assert.rejects(f.wisher.runDetached('invalid-address',owner,f.game,'missing verified IP',tracked(1)),/originating address/);
});

test('syntax failure preserves draft and partial tested progress is structurally distinguished in durable review and apply',async t=>{
  let calls=0;const module=moduleOf(async o=>{
    calls++;o.onEvent({type:'test',ok:true,errors:[]});
    if(calls===1)return {code:'export default { broken: ',summary:'fake successful test'};
    return {code:o.code+'\n// valid intermediate',summary:'budget exhausted after passing tests',partial:true};
  });
  const f=await fixture(t,async()=>module);f.fund();const before=await f.code();
  const invalid=await f.wisher.runDetached(ip,owner,f.game,'Invalid module fixture',tracked(1));
  assert.equal(invalid.status,'failed');assert.equal(await f.code(),before);assert.equal((await f.current()).draft,1);
  const partial=await f.wisher.runDetached(ip,owner,f.game,'Review partial but correct work',tracked(1,true));
  assert.equal(partial.status,'review');assert.equal(partial.partial,true);assert.match(partial.summary??'',/partial update/);
  assert.equal(terminal(partial)?.type,'review');assert.equal((terminal(partial) as any)?.partial,true);
  const review=await f.wisher.candidate(f.game.id,owner,partial.id);
  assert.equal(review.partial,true);assert.equal(review.before,before);assert.match(review.after,/valid intermediate/);
  assert.equal((await f.current()).draft,1);
  const applied=await f.wisher.resolveCandidate(await f.current(),owner,partial.id,true);
  assert.equal(applied.status,'done');assert.equal(applied.partial,true);assert.equal(applied.version,2);
  assert.equal((terminal(applied) as any)?.partial,true);
  assert.deepEqual(applied,f.wisher.runReceipt(f.game.id,owner,partial.id));
  // Same structural marker applies to the detached auto-apply path.
  const auto=await f.wisher.runDetached(ip,owner,await f.current(),'Auto-apply partial fixture',tracked(2));
  assert.equal(auto.status,'done');assert.equal(auto.partial,true);assert.equal(auto.version,3);
  assert.equal((terminal(auto) as any)?.partial,true);
});

test('detached jobs consume the existing wish request daily counters and settle a reservation when quota rejects work',async t=>{
  let calls=0;const module=moduleOf(async o=>{calls++;return {code:o.code+'\n// first approved stage',summary:'good'};});
  const f=await fixture(t,async()=>module,{perUser:1});f.fund();
  const first=await f.wisher.runDetached(ip,owner,f.game,'one approved job',tracked(1));
  assert.equal(first.status,'done');
  const second=await f.wisher.runDetached(ip,owner,await f.current(),'quota blocked job',tracked(2));
  assert.equal(second.status,'failed');
  assert.match(JSON.stringify(terminal(second)),/wish|limit|today/i);
  assert.equal(calls,1);assert.equal((await f.current()).draft,2);
  assert.equal(f.ledger.view(f.game.id).held,'0');
  assert.equal(f.wisher.isRunning(f.game.id),false);
});

test('mentor is bounded tracked metadata rather than an unvalidated raw wish option',()=>{
  const req=tracked(1,false,true);
  assert.equal(wishRequest(req,1)?.mentor,true);
  assert.throws(()=>wishRequest({...req,mentor:'yes'},1),/Invalid wish request/);
  assert.throws(()=>wishRequest({mentor:true},1),/run ID/);
});

test('detached deadline frees the game and ledger even when a provider ignores the signal; shutdown remains interrupted',async t=>{
  let calls=0;
  const waiters:{entered:Promise<void>;entry:()=>void;done:()=>void;gate:Promise<void>}[]=[];
  function waiter(){
    let entry!:()=>void,done!:()=>void;
    const entered=new Promise<void>(r=>{entry=r;});
    const gate=new Promise<void>(r=>{done=r;});
    const w={entered,entry,done,gate};waiters.push(w);return w;
  }
  const slow=waiter(),shutdown=waiter();
  const module=moduleOf(async o=>{
    const slot=waiters[calls++]!;slot.entry();await slot.gate; // provider intentionally ignores signal
    return {code:o.code+'\n// invalid late completion',summary:'late completion'};
  });
  const f=await fixture(t,async()=>module,{timeoutMs:1000});t.after(()=>{slow.done();shutdown.done();});f.fund();
  const before=await f.code(),timedReq=tracked(1);
  const timed=f.wisher.runDetached(ip,owner,f.game,'Timed-out stage',timedReq);
  await slow.entered;
  const timedReceipt=await timed;
  assert.equal(timedReceipt.status,'failed');assert.match(JSON.stringify(terminal(timedReceipt)),/took too long/i);
  assert.equal(f.wisher.isRunning(f.game.id),false);assert.equal(f.ledger.view(f.game.id).held,'0');
  const stopped=f.wisher.runDetached(ip,owner,f.game,'Interrupted stage',tracked(1));
  await shutdown.entered;
  f.wisher.abortAll();
  const stoppedReceipt=await stopped;
  assert.equal(stoppedReceipt.status,'interrupted');assert.match(JSON.stringify(terminal(stoppedReceipt)),/shutdown/i);
  shutdown.done();slow.done();await delay(20);
  assert.equal(await f.code(),before);assert.equal((await f.current()).draft,1);
  assert.equal(f.ledger.view(f.game.id).held,'0');assert.equal(f.wisher.isRunning(f.game.id),false);
});

test('ordinary HTTP streaming includes current private brief only for authenticated in-person owner, never builder',async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-studio-private-stream-'));
  process.env.DATA_DIR=dir;
  const observed:{owner?:string;wish:string;studioContext?:string}[]=[];
  const module=moduleOf(async o=>{
    observed.push({owner:o.owner,wish:o.wish,studioContext:o.studioContext});
    return {code:o.code+'\n// fixture update',summary:'valid'};
  });
  const server=await startServers({host:'127.0.0.1',port:0,gamePort:0,testCredits:true,loadGenie:async()=>module,
    dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100,writesPerMinute:5000,readsPerMinute:5000,guestsPerMinute:5000});
  t.after(async()=>{await server.close();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  const call=(token:string|null,method:string,p:string,body?:unknown)=>fetch(`http://127.0.0.1:${server.port}/api/${p}`,{method,headers:token?{authorization:`Bearer ${token}`}:{},body:body===undefined?undefined:JSON.stringify(body)});
  const a=await (await call(null,'POST','guest',{name:'Owner'})).json(),b=await (await call(null,'POST','guest',{name:'Builder'})).json();
  const game=await (await call(a.token,'POST','games',{title:'Private brief fixture',template:'blank'})).json(),p='games/'+game.id;
  await saveStudioBrief(game.id,a.user.id,emptyStudioBrief('OWNER_ONLY_CONTEXT_MARKER'));
  const {invite}=await (await call(a.token,'POST',p+'/builders/invite')).json();
  assert.equal((await call(b.token,'POST',p+'/builders',{invite})).status,200);
  assert.equal((await call(a.token,'POST',p+'/budget/credits',{amount:'10',ref:'private-fixture-credit'})).status,200);
  assert.equal((await call(a.token,'PUT',p+'/budget',{on:true,dayLimit:'5',jobLimit:'1'})).status,200);
  assert.equal((await call(a.token,'PUT',p+'/builders',{wishLimit:'1'})).status,200);
  const builderWish=await call(b.token,'POST',p+'/wish',{text:'Add readable HUD',...tracked(1,false,true)});
  assert.equal(builderWish.status,200);assert.match(await builderWish.text(),/"type":"done"/);
  const ownerWish=await call(a.token,'POST',p+'/wish',{text:'Improve readable HUD',...tracked(2,false,true)});
  assert.equal(ownerWish.status,200);assert.match(await ownerWish.text(),/"type":"done"/);
  assert.equal(observed.length,2);assert.equal(observed[0]!.owner,b.user.id);assert.equal(observed[0]!.studioContext,undefined);
  assert.match(observed[1]!.studioContext??'',/OWNER_ONLY_CONTEXT_MARKER/);
  assert.match(observed[1]!.studioContext??'',/studio_mentor_guidance/);
  assert.doesNotMatch(observed[1]!.wish,/OWNER_ONLY_CONTEXT_MARKER/);
  const builderRuns=await (await call(b.token,'GET',p+'/runs')).text();
  assert.doesNotMatch(builderRuns,/OWNER_ONLY_CONTEXT_MARKER/);
});
