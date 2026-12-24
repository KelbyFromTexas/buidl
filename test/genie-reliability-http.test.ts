import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import type { GenieModule } from '../server/wish.ts';

test('wish HTTP integrity: ignored cancellation releases lock; late provider output and invalid modules cannot replace the good version',{timeout:30_000},async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-genie-http-reliability-'));
  process.env.DATA_DIR=dir;
  let unblock=()=>{},providerFinished=()=>{},started=()=>{};
  const cancelledProviderStarted=new Promise<void>(r=>{started=r;});
  const cancelledProviderFinished=new Promise<void>(r=>{providerFinished=r;});
  let calls=0;
  const detailedReason='A careful explanation. '+'The requested change needs a different approach. '.repeat(12)+'Try changing the goal.';
  // Fake provider intentionally ignores abort and may incorrectly claim a pass.
  // This tests the durable-server boundary, not a paid model or actual renderer.
  const fake:GenieModule={genieMode:()=> 'api',async grantWish(o){
    calls++;
    if(o.wish==='ignore cancellation'){
      await new Promise<void>(r=>{unblock=r;started();});
      o.onEvent({type:'test',ok:true,errors:[]});
      o.onEvent({type:'status',text:'LATE_PROVIDER_OUTPUT'});
      providerFinished();
      return {code:o.code+'\n// LATE_PROVIDER_CODE',summary:'late success'};
    }
    if(o.wish==='long refusal')throw Error(detailedReason);
    if(o.wish==='invalid output'){
      o.onEvent({type:'test',ok:true,errors:[]});
      return {code:'export default { broken: ',summary:'fake claims syntax passed'};
    }
    o.onEvent({type:'test',ok:true,errors:[]});
    return {code:o.code+'\n// GOOD_WISH_CODE',summary:'good'};
  }};
  const server=await startServers({host:'127.0.0.1',port:0,gamePort:0,loadGenie:async()=>fake,writesPerMinute:5000,readsPerMinute:5000,guestsPerMinute:5000,dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100});
  t.after(async()=>{unblock();await server.close();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  async function call(p:string,token?:string,body?:unknown){
    return fetch(`http://127.0.0.1:${server.port}/api/${p}`,{method:body===undefined?'GET':'POST',headers:token?{authorization:`Bearer ${token}`}:{},body:body===undefined?undefined:JSON.stringify(body)});
  }
  const token=(await (await call('guest',undefined,{name:'Owner'})).json()).token;
  const game=await (await call('games',token,{title:'Reliability fixture',template:'blank'})).json();
  const base='games/'+game.id;
  const current=async()=>await (await call(base,token)).json();
  const code=async()=> (await (await call(base+'/code',token)).json()).code;
  const history=async()=>await (await call(base+'/runs',token)).json();
  const startingCode=await code();
  const req=(text:string,revision:number,review=false)=>({text,base:revision,review,runId:randomUUID(),context:[],constraints:''});
  const ignored=req('ignore cancellation',1),stream=await call(base+'/wish',token,ignored);
  assert.equal(stream.status,200);await cancelledProviderStarted;
  assert.equal((await call(base+`/runs/${ignored.runId}/cancel`,token,{})).status,200);
  const cancelledEvents=await stream.text();
  assert.match(cancelledEvents,/"type":"error"/);
  assert.equal((await current()).draft,1);
  assert.equal(await code(),startingCode);
  const cancelled=(await history()).find((r:any)=>r.id===ignored.runId);
  assert.equal(cancelled.status,'cancelled');

  // The old provider still hasn't returned, yet the lock is already released.
  const good=req('good output',1);
  const next=await call(base+'/wish',token,good);assert.equal(next.status,200);
  assert.match(await next.text(),/"type":"done"/);
  const goodCode=await code();
  assert.equal((await current()).draft,2);assert.match(goodCode,/GOOD_WISH_CODE/);

  // Resolve the cancelled provider late. Its events/code must never become visible.
  unblock();await cancelledProviderFinished;
  const invalid=req('invalid output',2);
  const bad=await call(base+'/wish',token,invalid);assert.equal(bad.status,200);
  const badEvents=await bad.text();
  assert.match(badEvents,/"type":"error"/,'auto-apply must reject invalid JavaScript independently of provider claims');
  assert.doesNotMatch(badEvents,/"type":"done"/);
  assert.equal((await current()).draft,2);
  assert.equal(await code(),goodCode);
  const after=await history();
  const cancelledAfter=after.find((r:any)=>r.id===ignored.runId);
  assert.equal(cancelledAfter.status,'cancelled');
  assert.doesNotMatch(JSON.stringify(cancelledAfter.events),/LATE_PROVIDER_OUTPUT/);
  assert.equal(after.find((r:any)=>r.id===good.runId).status,'done');
  assert.equal(after.find((r:any)=>r.id===invalid.runId).status,'failed');

  // Review mode and legacy auto-apply must use identical syntax checks.
  const reviewed=req('invalid output',2,true);
  const reviewResponse=await call(base+'/wish',token,reviewed);
  assert.match(await reviewResponse.text(),/"type":"error"/);
  assert.equal((await history()).find((r:any)=>r.id===reviewed.runId).status,'failed');
  const legacy=await call(base+'/wish',token,{text:'invalid output'});
  assert.match(await legacy.text(),/"type":"error"/);
  assert.equal((await current()).draft,2);assert.equal(await code(),goodCode);
  assert.equal(calls,5);
  const refused=req('long refusal',2);
  assert.ok(detailedReason.length>500 && detailedReason.length<700);
  const refusal=await call(base+'/wish',token,refused);
  assert.ok((await refusal.text()).includes(detailedReason));
  assert.ok(JSON.stringify((await history()).find((r:any)=>r.id===refused.runId)).includes(detailedReason));
  assert.equal((await current()).draft,2);
});
