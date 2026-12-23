import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import type { GenieModule } from '../server/wish.ts';
import { WishRunLog } from '../server/wish-run-log.ts';
import { wishRequest, redactDiagnostic } from '../server/wish-context.ts';

test('tracked request pins base and limits context, secrets in diagnostics are redacted',()=>{
  const req={runId:randomUUID(),base:2,review:true,constraints:'stay small',context:[{kind:'code',from:1,to:2},{kind:'error',text:'Bearer private-token ?k=secret.key&mode=play'}]};
  assert.throws(()=>wishRequest(req,1),/draft changed/i);
  assert.throws(()=>wishRequest({...req,context:[{kind:'code',from:1,to:999}]},2),/Invalid wish context/);
  const good=wishRequest(req,2)!;assert.equal(good.base,2);assert.equal(good.context.length,2);
  assert.equal(good.intent,undefined);assert.equal(wishRequest({...req,intent:'new-game'},2)?.intent,'new-game');
  assert.throws(()=>wishRequest({...req,intent:'skip-tests'},2),/Invalid wish request/);
  assert.throws(()=>wishRequest({intent:'new-game'},2),/run ID/);
  assert(!JSON.stringify(good).includes('private-token'));assert(!JSON.stringify(good).includes('secret.key'));
  assert(!redactDiagnostic('sk-ant-abcdefghijklmnopqrstuvwxyz').includes('sk-ant-'));
});

test('journal reopens with explicitly interrupted running work and retained idempotency',async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-run-log-'));process.env.DATA_DIR=dir;
  const first=new WishRunLog(),request={runId:randomUUID(),base:1,review:true,context:[],constraints:''};
  t.after(async()=>{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  const r=first.create('game','owner','test',request);first.event(r,{type:'route',route:'instant'});first.close();
  const second=new WishRunLog();try{
    const history=second.list('game','owner');assert.equal(history[0]?.status,'interrupted');assert.equal(history[0].events[0].seq,1);assert.equal(history[0].events[1].seq,2);
    assert.equal(second.list('game','other').length,0);assert.throws(()=>second.get('game','other',r.id),/No such wish run/);
    assert.throws(()=>second.create('game','owner','repeat',request),/already exists/);
  }finally{second.close();}
});

test('actual wish API: reload-safe tracked work, cancel, review/CAS and unauthorized access', {timeout:20000}, async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-wish-runs-'));process.env.DATA_DIR=dir;
  let calls=0,latest='',release:()=>void=()=>{};
  const fake:GenieModule={genieMode:()=> 'api',async grantWish(o){calls++;latest=o.wish;o.onEvent({type:'route',route:'fast',model:'fixture'});o.onEvent({type:'test',ok:true,errors:[]});
    if(o.wish.includes('wait'))await new Promise<void>((resolve,reject)=>{release=resolve;const stop=()=>reject(o.signal?.reason);if(o.signal?.aborted)stop();else o.signal?.addEventListener('abort',stop,{once:true});});
    return {code:o.code+'\n// fixture reviewed',summary:'fixture complete'};
  }};
  const server=await startServers({host:'127.0.0.1',port:0,gamePort:0,loadGenie:async()=>fake,writesPerMinute:5000,readsPerMinute:5000,guestsPerMinute:5000,dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100});
  t.after(async()=>{release();await server.close();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  async function call(p:string,token?:string,body?:unknown,method?:string,signal?:AbortSignal){
    return fetch(`http://127.0.0.1:${server.port}/api/${p}`,{method:method??(body===undefined?'GET':'POST'),headers:token?{authorization:`Bearer ${token}`}:{},body:body===undefined?undefined:JSON.stringify(body),signal});
  }
  const owner=(await (await call('guest',undefined,{name:'Owner'})).json()).token;
  const stranger=(await (await call('guest',undefined,{name:'Stranger'})).json()).token;
  const game=await (await call('games',owner,{title:'Wish run fixture',template:'blank'})).json();const base=`games/${game.id}`;
  const fetchGame=async()=>await (await call(base,owner)).json();
  const runs=async()=>await (await call(base+'/runs',owner)).json();
  const waitFor=async(id:string,status:string)=>{for(let n=0;n<150;n++){const r=(await runs()).find((v:any)=>v.id===id);if(r?.status===status)return r;await new Promise(r=>setTimeout(r,20));}assert.fail(`run ${id} never reached ${status}`);};
  const req=(text:string,revision:number,review=true)=>({text,base:revision,review,runId:randomUUID(),context:[{kind:'code',from:1,to:1}],constraints:'Preserve controls'});
  const slow=req('wait review',1),controller=new AbortController();
  const stream=await call(base+'/wish',owner,slow,undefined,controller.signal);assert.equal(stream.status,200);
  for(let n=0;n<100&&calls===0;n++)await new Promise(r=>setTimeout(r,10)); assert.equal(calls,1);
  controller.abort();await stream.body?.cancel().catch(()=>{});
  assert.equal((await call(base+'/runs',stranger)).status,404);
  assert.equal((await call(base+`/runs/${slow.runId}/cancel`,stranger,{})).status,404);
  release();await waitFor(slow.runId,'review');assert.equal((await fetchGame()).draft,1);assert.match(latest,/Preserve controls/);assert.match(latest,/Code lines 1–1/);
  assert.equal((await call(base+'/wish',owner,slow)).status,409);assert.equal(calls,1);
  const candidate=await (await call(base+`/runs/${slow.runId}/candidate`,owner)).json();assert.match(candidate.after,/fixture reviewed/);
  assert.equal((await call(base+`/runs/${slow.runId}/resolve`,stranger,{apply:true})).status,404);
  assert.equal((await call(base+`/runs/${slow.runId}/resolve`,owner,{apply:true})).status,200);assert.equal((await fetchGame()).draft,2);
  assert.equal((await call(base+`/runs/${slow.runId}/resolve`,owner,{apply:true})).status,409);assert.equal(calls,1);
  const stale=req('stale candidate',2);assert.equal((await call(base+'/wish',owner,stale)).status,200);await waitFor(stale.runId,'review');
  const current=await (await call(base+'/code',owner)).json();assert.equal((await call(base+'/code',owner,{code:current.code+'\n// hand edit',base:2},'PUT')).status,200);
  assert.equal((await call(base+`/runs/${stale.runId}/resolve`,owner,{apply:true})).status,409);
  assert.equal((await call(base+`/runs/${stale.runId}/resolve`,owner,{apply:false})).status,200);assert.equal((await fetchGame()).draft,3);
  const cancel=req('wait cancel',3,false);const pending=await call(base+'/wish',owner,cancel);assert.equal(pending.status,200);await waitFor(cancel.runId,'working');
  assert.equal((await call(base+`/runs/${cancel.runId}/cancel`,owner,{})).status,200);await pending.text();await waitFor(cancel.runId,'cancelled');assert.equal((await fetchGame()).draft,3);
});
