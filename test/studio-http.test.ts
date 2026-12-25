import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {startServers, type ServerOptions} from '../server/app.ts';
import type {GenieModule} from '../server/wish.ts';
import {emptyStudioBrief} from '../genie/studio-interview.ts';
import type {StudioRoadmap, StudioRoadmapDraft} from '../genie/studio-contract.ts';

const brief={...emptyStudioBrief('Private expedition concept'),genre:'Adventure',coreLoop:'Explore and return',controls:'Keyboard and touch',artDirection:'Grounded industrial',scope:'Two rooms',constraints:'Keep valid saves and existing controls'};
const draft=(base=1,autonomy:StudioRoadmapDraft['autonomy']='guided'):StudioRoadmapDraft=>({
  goal:'Prove a small relay expedition',base,autonomy,autoResume:false,mentor:true,brief,
  stages:[
    {title:'First playable relay route',goal:'Connect spawn to relay and exit',acceptance:'Start, progress, finish and retry can be observed.'},
    {title:'Readability pass',goal:'Add clear route markers',acceptance:'The player can identify the exit from the entry.'},
    {title:'Recovery polish',goal:'Improve the retry feedback',acceptance:'Retry preserves the tested objective contract.'},
  ],
});
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));

async function fixture(t:TestContext,provider:GenieModule,options:Partial<ServerOptions>={}){
  const original=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-studio-http-'));process.env.DATA_DIR=dir;
  const settings:ServerOptions={
    host:'127.0.0.1',port:0,gamePort:0,loadGenie:async()=>provider,
    writesPerMinute:5000,readsPerMinute:5000,guestsPerMinute:5000,
    dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100,genieTimeoutMs:5000,
    testCredits:true,markup:1,proxySecret:'',trustProxy:false,requireLoginToWish:false,wishers:[],
    privyAppId:'',privyKey:'',chain:{networks:[],sponsor:false},gamesRepo:null,live:null,
    maker:{meshyKey:undefined,tripoKey:undefined,elevenKey:undefined,blender:null,paidPerDay:0,paidPerUser:0},
    ...options,
  };
  let server=await startServers(settings);let closed=false;
  async function close(){if(!closed){closed=true;await server.close();await sleep(20);}}
  t.after(async()=>{try{await close();}finally{if(original===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=original;await rm(dir,{force:true,recursive:true});}});
  async function reopen(next:Partial<ServerOptions>={}){await close();server=await startServers({...settings,...next});closed=false;}
  async function call(p:string,token?:string,body?:unknown,method?:string,headers?:Record<string,string>){
    const res=await fetch(`http://127.0.0.1:${server.port}/api/${p}`,{
      method:method??(body===undefined?'GET':'POST'),
      headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'}),...headers},
      body:body===undefined?undefined:JSON.stringify(body),
    });
    const text=await res.text();let json:any;try{json=JSON.parse(text);}catch{json=null;}
    return {status:res.status,json,text,headers:res.headers};
  }
  async function guest(name:string){const r=await call('guest',undefined,{name});assert.equal(r.status,200,r.text);return r.json as {token:string;user:{id:string;name:string}};}
  async function project(token:string){const r=await call('games',token,{title:'Adaptive studio fixture',template:'blank'});assert.equal(r.status,201,r.text);return r.json as {id:string;draft:number};}
  async function read(base:string,token:string,id:string){
    const r=await call(base+'/studio/roadmap',token);assert.equal(r.status,200,r.text);assert.ok(Array.isArray(r.json));
    return r.json.find((item:StudioRoadmap)=>item.id===id) as StudioRoadmap|undefined;
  }
  async function until(base:string,token:string,id:string,predicate:(r:StudioRoadmap)=>boolean,timeoutMs=12_000){
    const end=Date.now()+timeoutMs;
    let last:StudioRoadmap|undefined;
    while(Date.now()<end){
      last=await read(base,token,id);
      if(last&&predicate(last))return last;
      await sleep(50);
    }
    assert.fail('Roadmap did not reach expected condition: '+JSON.stringify(last));
  }
  async function fund(base:string,token:string,amount='2',dayLimit='2',jobLimit='0.2'){
    const rules=await call(base+'/budget',token,{on:true,dayLimit,jobLimit},'PUT');
    assert.equal(rules.status,200,rules.text);
    const credit=await call(base+'/budget/credits',token,{amount,ref:'studio-fixture-credit'});
    assert.equal(credit.status,200,credit.text);
  }
  return {call,guest,project,close,reopen,read,until,fund,dir};
}

test('owner-private studio brief and roadmap draft: guest, collaborator, scoped key, stale/body forgery and no-spend GET', {timeout:35_000}, async t=>{
  let calls=0;
  const f=await fixture(t,{genieMode:()=> 'api',async grantWish(o){calls++;return{code:o.code+'\n// approved stage',summary:'stage done'};}});
  const owner=await f.guest('Owner'),other=await f.guest('Other'),builder=await f.guest('Builder');
  const game=await f.project(owner.token),base='games/'+game.id;
  const privatePath=base+'/studio/brief',roadmapPath=base+'/studio/roadmap';
  const initial=await f.call(privatePath,owner.token);assert.equal(initial.status,200,initial.text);assert.equal(initial.json,null);
  assert.equal(initial.headers.get('cache-control'),'no-store');
  assert.equal((await f.call(privatePath)).status,401);
  assert.equal((await f.call(privatePath,other.token)).status,404);
  const invite=await f.call(base+'/builders/invite',owner.token,{});
  assert.equal(invite.status,200,invite.text);
  assert.equal((await f.call(base+'/builders',builder.token,{invite:invite.json.invite})).status,200);
  assert.equal((await f.call(privatePath,builder.token)).status,403);
  assert.equal((await f.call(roadmapPath,builder.token,draft())).status,403);
  const key=await f.call('keys',owner.token,{name:'All scopes',scopes:['read','edit','wish','publish']});
  assert.equal(key.status,201,key.text);
  assert.equal((await f.call(privatePath,key.json.key)).status,403);
  assert.equal((await f.call(roadmapPath,key.json.key,draft())).status,403);
  const written=await f.call(privatePath,owner.token,brief,'PUT');
  assert.equal(written.status,200,written.text);assert.deepEqual(written.json,brief);
  assert.equal((await f.call(privatePath,owner.token,{...brief,ownerId:other.user.id},'PUT')).status,400);
  assert.equal((await f.call(privatePath,owner.token,{...brief,vision:'x'.repeat(401)},'PUT')).status,400);
  assert.deepEqual((await f.call(privatePath,owner.token)).json,brief);
  const created=await f.call(roadmapPath,owner.token,draft());
  assert.equal(created.status,201,created.text);assert.equal(created.json.status,'draft');
  const r=created.json as StudioRoadmap,path=roadmapPath+'/'+r.id+'/action';
  assert.equal((await f.call(path,builder.token,{revision:r.revision,action:'approve'})).status,403);
  assert.equal((await f.call(path,key.json.key,{revision:r.revision,action:'approve'})).status,403);
  assert.equal((await f.call(path,owner.token,{revision:r.revision,action:'approve',ip:'203.0.113.12'})).status,400);
  assert.equal((await f.call(path,owner.token,{revision:r.revision,action:'approve'},'POST',{origin:'https://not-the-app.example'})).status,403);
  // Unknown/replayed revision cannot authorize model calls.
  assert.equal((await f.call(path,owner.token,{revision:r.revision+1,action:'approve'})).status,409);
  assert.equal((await f.call(path,owner.token,{revision:r.revision,action:'publish'})).status,400);
  for(let i=0;i<3;i++){const listed=await f.call(roadmapPath,owner.token);assert.equal(listed.status,200,listed.text);assert.equal(listed.json[0].status,'draft');}
  await sleep(500);assert.equal(calls,0);
  const project=await f.call(base,owner.token);assert.equal(project.status,200);assert.equal(project.json.draft,1);
  assert.ok(!project.text.includes(brief.vision),'public Game record must not contain the private brief');
  assert.ok(!JSON.stringify(await f.read(base,owner.token,r.id)).includes('203.0.113.12'));
  await f.reopen({requireLoginToWish:true});
  // Persisted private data can be read after restart; wishes can no longer be approved by a guest.
  assert.deepEqual((await f.call(privatePath,owner.token)).json,brief);
  const persisted=await f.read(base,owner.token,r.id);assert.ok(persisted);assert.equal(persisted.status,'draft');
  assert.equal((await f.call(path,owner.token,{revision:persisted.revision,action:'approve'})).status,403);
  const cancel=await f.call(path,owner.token,{revision:persisted.revision,action:'cancel'});
  assert.equal(cancel.status,200,cancel.text);assert.equal(cancel.json.status,'cancelled');assert.equal(calls,0);
});

test('approved automatic roadmap spends real ledger test credits only through normal durable per-IP limits', {timeout:40_000}, async t=>{
  const requests:any[]=[];
  const provider:GenieModule={genieMode:()=> 'api',async grantWish(o){
    requests.push(o);o.purse?.spend(.04);
    o.onEvent({type:'test',ok:true,errors:[]});
    return{code:o.code+'\n// studio fixture tested',summary:'tested fixture stage'};
  }};
  const f=await fixture(t,provider,{ipDailyLimit:1});
  const owner=await f.guest('Funded owner'),game=await f.project(owner.token),base='games/'+game.id;
  await f.fund(base,owner.token);
  const made=await f.call(base+'/studio/roadmap',owner.token,draft(game.draft,'automatic'));
  assert.equal(made.status,201,made.text);let roadmap=made.json as StudioRoadmap;
  const action=base+'/studio/roadmap/'+roadmap.id+'/action';
  const replacementVision='Unapproved live brief change';
  const changed=await f.call(base+'/studio/brief',owner.token,{...brief,vision:replacementVision},'PUT');
  assert.equal(changed.status,200,changed.text);
  await sleep(300);assert.equal(requests.length,0,'a draft never dispatches');
  const approved=await f.call(action,owner.token,{revision:roadmap.revision,action:'approve'},'POST',{'x-forwarded-for':'203.0.113.34'});
  assert.equal(approved.status,200,approved.text);
  roadmap=await f.until(base,owner.token,roadmap.id,r=>r.stages[0].status==='done'&&['failed','paused','budget-wait','interrupted'].includes(r.status));
  assert.equal(requests.length,1,'the second automatic stage must respect the original per-IP daily cap');
  assert.equal(requests[0].requiredGameplay,true);
  assert.match(requests[0].studioContext,/Private expedition concept/);
  assert.ok(!(requests[0].wish+requests[0].studioContext).includes(replacementVision),'approved roadmap scope uses its immutable brief snapshot, not later live edits');
  const receipts=await f.call(base+'/runs',owner.token);assert.equal(receipts.status,200,receipts.text);
  assert.equal(receipts.json.find((r:any)=>r.id===roadmap.stages[0].runId)?.mentor,true);
  assert.equal(roadmap.stages[0].base,1);assert.equal(roadmap.stages[0].version,2);
  assert.equal((await f.call(base,owner.token)).json.draft,2,'only one accepted revision was saved');
  const budget=await f.call(base+'/budget',owner.token);assert.equal(budget.status,200,budget.text);
  assert.equal(Number(budget.json.usedToday),.04,'real fake-provider cost passed through the ordinary ledger');assert.equal(Number(budget.json.held),0);
  const usage=JSON.parse(await readFile(path.join(f.dir,'usage.json'),'utf8')) as {total:number;ips:Record<string,number>};
  assert.equal(usage.total,1);assert.deepEqual(Object.keys(usage.ips),['127.0.0.1']);assert.equal(usage.ips['127.0.0.1'],1);
  assert.ok(!JSON.stringify(roadmap).includes('127.0.0.1'),'background approval IP is private');
  // After server restart the usage count remains enforced; merely inspecting a
  // failed/interrupted roadmap never launches paid work or creates a second version.
  await f.reopen();
  const restored=await f.read(base,owner.token,roadmap.id);assert.ok(restored);
  assert.equal(restored.stages[0].version,2);
  assert.equal((await f.call(base,owner.token)).json.draft,2);
  assert.equal(JSON.parse(await readFile(path.join(f.dir,'usage.json'),'utf8')).total,1);
  await sleep(300);assert.equal(requests.length,1);
});

test('unfunded automatic approval pauses without a call; explicit funded resume stops at the real daily ledger limit', {timeout:40_000}, async t=>{
  let calls=0;
  const f=await fixture(t,{genieMode:()=> 'api',async grantWish(o){
    calls++;o.purse?.spend(.05);o.onEvent({type:'test',ok:true,errors:[]});
    return {code:o.code+'\n// fixture daily credit',summary:'stage passed'};
  }});
  const owner=await f.guest('Budget owner'),game=await f.project(owner.token),base='games/'+game.id;
  const made=await f.call(base+'/studio/roadmap',owner.token,draft(game.draft,'automatic'));
  assert.equal(made.status,201,made.text);const r=made.json as StudioRoadmap,action=base+'/studio/roadmap/'+r.id+'/action';
  const approved=await f.call(action,owner.token,{action:'approve',revision:r.revision});assert.equal(approved.status,200,approved.text);
  let current=await f.until(base,owner.token,r.id,row=>row.status==='paused');
  assert.match(current.reason??'',/fund|budget/i);
  assert.equal(calls,0);assert.equal((await f.call(base,owner.token)).json.draft,1);
  await f.fund(base,owner.token,'0.5','0.05','0.05');
  await sleep(300);assert.equal(calls,0,'funding alone is not a new approval on a paused roadmap');
  const resumed=await f.call(action,owner.token,{action:'resume',revision:current.revision});
  assert.equal(resumed.status,200,resumed.text);
  current=await f.until(base,owner.token,r.id,row=>row.status==='budget-wait');
  assert.equal(calls,1);assert.equal(current.stages[0].status,'done');assert.equal(current.stages[1].status,'pending');
  assert.equal((await f.call(base,owner.token)).json.draft,2);
  const budget=await f.call(base+'/budget',owner.token);
  assert.equal(budget.status,200,budget.text);
  assert.equal(Number(budget.json.usedToday),.05);assert.equal(Number(budget.json.held),0);
  assert.equal(Number(budget.json.free),.45);
});

test('shutdown aborts an active stage and reconciliation never silently reruns approved but interrupted work', {timeout:40_000}, async t=>{
  let calls=0,aborted=false;
  const f=await fixture(t,{genieMode:()=> 'api',async grantWish(o){
    calls++;o.onEvent({type:'status',text:'fixture blocked'});o.purse?.spend(.03);
    await new Promise<void>((resolve,reject)=>{
      if(o.signal?.aborted){aborted=true;reject(o.signal.reason);return;}
      o.signal?.addEventListener('abort',()=>{aborted=true;reject(o.signal?.reason);},{once:true});
    });
    throw new Error('Unreachable fixture completion');
  }});
  const owner=await f.guest('Shutdown owner'),game=await f.project(owner.token),base='games/'+game.id;
  await f.fund(base,owner.token);
  const made=await f.call(base+'/studio/roadmap',owner.token,{...draft(game.draft,'automatic'),autoResume:true});
  assert.equal(made.status,201,made.text);const r=made.json as StudioRoadmap,action=base+'/studio/roadmap/'+r.id+'/action';
  const approved=await f.call(action,owner.token,{action:'approve',revision:r.revision});
  assert.equal(approved.status,200,approved.text);
  const running=await f.until(base,owner.token,r.id,row=>row.status==='running'&&calls===1);
  assert.equal(running.stages[0].status,'running');
  const began=Date.now();
  await f.reopen({wishers:['different-owner']});
  assert.ok(aborted,'shutdown must abort the actual provider task');
  assert.ok(Date.now()-began<10_000,'shutdown does not wait for ignored provider work indefinitely');
  const restored=await f.until(base,owner.token,r.id,row=>row.status==='interrupted');
  assert.equal(restored.stages[0].status,'interrupted');
  assert.equal((await f.call(base,owner.token)).json.draft,1);
  await sleep(300);assert.equal(calls,1);
  assert.equal((await f.call(action,owner.token,{action:'resume',revision:restored.revision})).status,403,'approval is re-evaluated under the current operator policy');
  const cancel=await f.call(action,owner.token,{action:'cancel',revision:restored.revision});
  assert.equal(cancel.status,200,cancel.text);assert.equal(cancel.json.status,'cancelled');
  const budget=await f.call(base+'/budget',owner.token);
  assert.equal(budget.status,200,budget.text);assert.equal(Number(budget.json.usedToday),.03);assert.equal(Number(budget.json.held),0);
});

test('guided mode approval only authorizes the roadmap; each stage still requires an explicit advance', {timeout:35_000}, async t=>{
  let calls=0;
  const f=await fixture(t,{genieMode:()=> 'api',async grantWish(o){
    calls++;o.purse?.spend(.02);return{code:o.code+'\n// guided fixture',summary:'guided stage complete'};
  }});
  const owner=await f.guest('Manual owner'),game=await f.project(owner.token),base='games/'+game.id;
  await f.fund(base,owner.token);
  const made=await f.call(base+'/studio/roadmap',owner.token,draft(game.draft,'guided'));
  assert.equal(made.status,201,made.text);const r=made.json as StudioRoadmap,action=base+'/studio/roadmap/'+r.id+'/action';
  const approved=await f.call(action,owner.token,{action:'approve',revision:r.revision});
  assert.equal(approved.status,200,approved.text);assert.equal(approved.json.status,'ready');
  await sleep(300);assert.equal(calls,0,'guided approval is not an advance');
  const rev=approved.json.revision;
  const advanced=await f.call(action,owner.token,{action:'advance',revision:rev});assert.equal(advanced.status,200,advanced.text);
  assert.equal((await f.call(action,owner.token,{action:'advance',revision:rev})).status,409);
  const current=await f.until(base,owner.token,r.id,row=>row.status==='ready'&&row.stages[0].status==='done');
  assert.equal(current.stages[1].status,'pending');assert.equal((await f.call(base,owner.token)).json.draft,2);
  for(let i=0;i<3;i++)await f.read(base,owner.token,r.id);
  await sleep(300);assert.equal(calls,1);
});

test('owner cancellation of an active automatic roadmap aborts only its exact run and queues no next stage', {timeout:35_000}, async t=>{
  let calls=0,cancelled=false;
  const f=await fixture(t,{genieMode:()=> 'api',async grantWish(o){
    calls++;o.purse?.spend(.02);o.onEvent({type:'status',text:'fixture awaiting cancel'});
    await new Promise<void>((resolve,reject)=>{
      const stop=()=>{cancelled=true;reject(o.signal?.reason);};
      if(o.signal?.aborted)stop();else o.signal?.addEventListener('abort',stop,{once:true});
    });
    throw Error('Unreachable fixture completion');
  }});
  const owner=await f.guest('Cancel owner'),game=await f.project(owner.token),base='games/'+game.id;
  await f.fund(base,owner.token);
  const made=await f.call(base+'/studio/roadmap',owner.token,draft(game.draft,'automatic'));
  assert.equal(made.status,201,made.text);const r=made.json as StudioRoadmap,action=base+'/studio/roadmap/'+r.id+'/action';
  const approved=await f.call(action,owner.token,{action:'approve',revision:r.revision});
  assert.equal(approved.status,200,approved.text);
  const running=await f.until(base,owner.token,r.id,row=>row.status==='running'&&calls===1);
  const cancelledRequest=await f.call(action,owner.token,{action:'cancel',revision:running.revision});
  assert.equal(cancelledRequest.status,200,cancelledRequest.text);assert.equal(cancelledRequest.json.status,'cancelled');
  const final=await f.until(base,owner.token,r.id,row=>row.status==='cancelled'&&row.stages[0].status==='interrupted');
  assert.ok(cancelled);assert.equal(final.stages[1].status,'pending');assert.equal(calls,1);
  assert.equal((await f.call(base,owner.token)).json.draft,1);
  const receipts=await f.call(base+'/runs',owner.token);
  assert.equal(receipts.status,200,receipts.text);
  assert.equal(receipts.json.find((r:any)=>r.id===running.stages[0].runId)?.status,'cancelled');
  await sleep(250);assert.equal(calls,1);
});

test('free-wish pool access cannot authorize a detached owner-funded roadmap', {timeout:35_000}, async t=>{
  let calls=0;
  const f=await fixture(t,{genieMode:()=> 'api',async grantWish(o){calls++;return{code:o.code,summary:'Unexpected call'};}},{mainGame:'maingame01',wishers:['w_boss']});
  const owner=await f.guest('Pool guest'),game=await f.project(owner.token),base='games/'+game.id;
  await f.fund(base,owner.token);
  const proposed=await f.call(base+'/studio/roadmap',owner.token,draft(1,'automatic'));
  assert.equal(proposed.status,201,proposed.text);
  const action=await f.call(base+'/studio/roadmap/'+proposed.json.id+'/action',owner.token,{revision:proposed.json.revision,action:'approve'});
  assert.equal(action.status,403,action.text);
  await sleep(200);
  assert.equal(calls,0);
  assert.equal((await f.call(base+'/budget',owner.token)).json.held,'0');
  assert.equal((await f.call('pool',owner.token)).json.used,'0');
});
