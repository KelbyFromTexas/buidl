import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage,ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startServers } from '../server/app.ts';
import { withLock } from '../server/files.ts';
import { createWisher, type GenieModule } from '../server/wish.ts';
import type { Ledger } from '../server/ledger.ts';
import { createGame, getGame, type Game } from '../server/store.ts';
import { WishRunLog } from '../server/wish-run-log.ts';
import type { RunEvent } from '../genie/run-contract.ts';

test('approved candidate exclusively locks the draft; terminal events are immutable, redacted, and charged once',{timeout:20000},async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-wish-lifecycle-'));
  process.env.DATA_DIR=dir;
  let calls=0, late: ((e:RunEvent)=>void)|undefined;
  const fake:GenieModule={genieMode:()=> 'api',async grantWish(o){
    calls++;
    late=o.onEvent;
    o.purse?.spend(.01);
    o.onEvent({type:'say',text:'Bearer abc.private.token'});
    if(o.wish.includes('shutdown'))await new Promise(()=>{});
    return {code:o.code+'\n// exact provider candidate',summary:'Created. secret=secret_fixture_token',
      tweaks:{speed:10,sky:'night',unknown:'do-not-send-this'}, ...(o.wish.includes('partial')?{partial:true as const}:{})};
  }};
  const server=await startServers({host:'127.0.0.1',port:0,gamePort:0,loadGenie:async()=>fake,testCredits:true,
    writesPerMinute:5000,readsPerMinute:5000,guestsPerMinute:5000,dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100});
  let unlock=()=>{},closed=false;
  t.after(async()=>{unlock();if(!closed)await server.close();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  async function call(p:string,token?:string,body?:unknown,method?:string){
    return fetch(`http://127.0.0.1:${server.port}/api/${p}`,{method:method??(body===undefined?'GET':'POST'),
      headers:token?{authorization:`Bearer ${token}`}:{},body:body===undefined?undefined:JSON.stringify(body)});
  }
  const owner=(await (await call('guest',undefined,{name:'Owner'})).json()).token;
  const game=await (await call('games',owner,{title:'Lifecycle fixture',template:'blank'})).json();
  const base=`games/${game.id}`;
  assert.equal((await call(base+'/budget',owner,{on:true,dayLimit:'5',jobLimit:'1'},'PUT')).status,200);
  assert.equal((await call(base+'/budget/credits',owner,{amount:'3',ref:'lifecycle-credit-01'})).status,200);
  const budget=async()=>await (await call(base+'/budget',owner)).json();
  const runs=async()=>await (await call(base+'/runs',owner)).json();
  function request(revision:number,review:boolean){return {runId:randomUUID(),base:revision,review,text:'fixture',constraints:'',context:[]};}
  const first=request(1,true);
  const result=await call(base+'/wish',owner,first);
  assert.equal(result.status,200);
  const sse=await result.text();
  assert.match(sse,/"type":"review"/);
  assert.doesNotMatch(sse,/secret_fixture_token|abc.private.token/);
  assert.match(sse,/\[redacted\]/);
  const prior=(await runs()).find((r:any)=>r.id===first.runId);
  assert.equal(prior.status,'review');
  assert.equal(prior.events.at(-1).event.type,'review');
  const savedCallback=late!;
  savedCallback({type:'status',text:'late provider callback must not change the finished receipt'});
  const unchanged=(await runs()).find((r:any)=>r.id===first.runId);
  assert.deepEqual(unchanged,prior);
  const candidate=await (await call(base+`/runs/${first.runId}/candidate`,owner)).json();
  assert.deepEqual(candidate.tweaks,{speed:10,sky:'night'});
  assert.match(candidate.after,/exact provider candidate/);
  assert.doesNotMatch(candidate.summary,/secret_fixture_token/);
  assert.equal((await budget()).held,'0');
  const beforeApply=await budget();
  assert.equal(beforeApply.lines.filter((r:any)=>r.kind==='charge').length,1);

  let entered!:()=>void; const locked=new Promise<void>(r=>entered=r);
  const held=withLock('game:'+game.id,async()=>{entered();await new Promise<void>(r=>unlock=r);});
  await locked;
  const apply=call(base+`/runs/${first.runId}/resolve`,owner,{apply:true});
  try {
    for(let i=0;i<100;i++){
      const r=(await runs()).find((v:any)=>v.id===first.runId);
      if(r.status==='applying')break;
      if(i===99)assert.fail('review never reached applying');
      await new Promise(r=>setTimeout(r,10));
    }
    // The apply write is blocked on the store lock. Neither a second model job
    // nor an undo/edit may get a stale base into that gap.
    assert.equal((await call(base+'/wish',owner,request(1,false))).status,409);
    assert.equal(calls,1);
    assert.equal((await call(base+'/undo',owner,{version:1})).status,409);
    assert.equal((await call(base+`/runs/${first.runId}/resolve`,owner,{apply:true})).status,409);
  } finally { unlock(); await held; }
  const applied=await apply;
  assert.equal(applied.status,200);
  const after=await applied.json();
  assert.equal(after.status,'done');assert.equal(after.version,2);
  assert.deepEqual(await budget(),beforeApply,'approval cannot charge the model budget again');
  assert.equal((await (await call(base,owner)).json()).draft,2);
  savedCallback({type:'say',text:'late after apply'});
  assert.equal((await runs()).find((r:any)=>r.id===first.runId).events.at(-1).event.type,'done');

  const second={...request(2,false),text:'partial fixture'};
  const stream=await(await call(base+'/wish',owner,second)).text();
  assert.match(stream,/"type":"done"/);
  assert.doesNotMatch(stream,/secret_fixture_token|abc.private.token|do-not-send-this/);
  assert.match(stream,/"speed":10/);
  assert.match(stream,/Validated partial update; remaining work not completed/);
  const done=(await runs()).find((r:any)=>r.id===second.runId);
  assert.equal(done.status,'done');assert.equal(done.version,3);
  assert.match(done.summary,/Validated partial update; remaining work not completed/);
  assert.equal(done.events.at(-1).event.type,'done');
  late!({type:'status',text:'late after direct apply'});
  assert.deepEqual((await runs()).find((r:any)=>r.id===second.runId),done);
  const charged=await budget();
  assert.equal(charged.held,'0');assert.equal(charged.lines.filter((r:any)=>r.kind==='charge').length,2);

  // A graceful server restart may interrupt pending provider work, but must
  // neither impersonate a user cancellation nor automatically rerun it.
  const third={...request(3,false),text:'shutdown fixture'};
  const pending=await call(base+'/wish',owner,third);
  const readPending=pending.text().catch(()=>null);
  for(let i=0;i<100&&calls<3;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(calls,3);
  const beforeShutdown=(await runs()).find((r:any)=>r.id===third.runId);
  assert.equal(beforeShutdown.status,'working');
  await server.close();closed=true;await readPending;
  const restarted=new WishRunLog();
  try{
    // Resolve the owner from the durable game rather than assuming guest token structure.
    const current=(await getGame(game.id))!;
    const interrupted=restarted.get(game.id,current.ownerId,third.runId).receipt;
    assert.equal(interrupted.status,'interrupted');assert.match((interrupted.events.at(-1)?.event as any).message,/shutdown/);
    assert.equal(current.draft,3);
    assert.equal(calls,3);
  }finally{restarted.close();}
});

test('wish deadline bounds an unresponsive provider loader before any model work or budget hold',async()=>{
  let resolve!: (v:GenieModule)=>void;
  const loading=new Promise<GenieModule>(r=>resolve=r);
  const game={id:'testgame00',ownerId:'u',title:'Fixture',draft:1,live:null,createdAt:0} satisfies Game;
  const fake:GenieModule={genieMode:()=> 'api',grantWish:async()=>assert.fail('expired loader must not start a wish')};
  const ledger={hold:()=>assert.fail('preflight timeout must not reserve credits')} as unknown as Ledger;
  const wisher=createWisher(()=>loading,{perIp:10,perUser:10,overall:10,concurrency:1,ipConcurrency:1,timeoutMs:25},ledger);
  const res=Object.assign(new EventEmitter(),{destroyed:false,headersSent:false}) as unknown as ServerResponse;
  const start=wisher.run({}as IncomingMessage,res,'127.0.0.1',{id:'u',name:'Owner'},game,'fixture');
  assert.equal(wisher.isRunning(game.id),true);
  await assert.rejects(start,/took too long/);
  assert.equal(wisher.isRunning(game.id),false);
  resolve(fake);
  await wisher.closeRunLog();
});

test('a secondary wish-board update failure cannot turn a saved draft into a failed generation',async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-board-wish-'));
  process.env.DATA_DIR=dir;
  const fake:GenieModule={genieMode:()=> 'api',async grantWish(o){return {code:o.code+'\n// successful draft',summary:'Done'};}};
  const wisher=createWisher(async()=>fake,{perIp:10,perUser:10,overall:10,concurrency:1,ipConcurrency:1,timeoutMs:1000},
    {hold:()=>null}as unknown as Ledger);
  t.after(async()=>{await wisher.closeRunLog();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  const owner={id:'fixture-owner',name:'Owner'};
  const game=await createGame({ownerId:owner.id,title:'Board fixture',template:'blank'});
  const stream:string[]=[];
  const response=Object.assign(new EventEmitter(),{
    destroyed:false,headersSent:false,writableEnded:false,
    writeHead(){this.headersSent=true;},flushHeaders(){},write(text:string){stream.push(text);return true;},
    end(){this.writableEnded=true;},
  })as unknown as ServerResponse;
  await wisher.run({}as IncomingMessage,response,'127.0.0.1',owner,game,'grant',async()=>{throw new Error('board write failed secret=fixture-private');});
  assert.equal((await getGame(game.id))?.draft,2);
  assert.match(stream.join(''),/Draft saved, but the wish board update failed/);
  assert.match(stream.at(-1)!,/"type":"done","version":2/);
  assert.doesNotMatch(stream.join(''),/"type":"error"|fixture-private/);
});
