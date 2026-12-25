import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import type { GenieModule } from '../server/wish.ts';
import { digestCode, createQualityReceipts, testSpec } from '../server/quality.ts';
import { writeDiagnostic } from '../web/src/quality-report.ts';

test('quality spec rejects invalid modes/revisions and bounded receipts cannot be forged or hidden behind a stale pass',()=>{
  for(const x of [{version:1,mode:'unknown',seed:1},{version:0,mode:'solo',seed:1},{version:1,mode:'solo',seed:0},{version:1,mode:'solo',seed:'1'}]){
    assert.throws(()=>testSpec(x));
  }
  const r=createQualityReceipts(2),digest=digestCode('source');
  const receipt={version:1,mode:'solo' as const,digest,seed:1,status:'passed' as const,at:1,durationMs:20};
  assert.throws(()=>r.require('game1',1,digest));r.remember('game1',receipt);
  assert.equal(r.require('game1',1,digest),digest);
  assert.throws(()=>r.require('game2',1,digest));assert.throws(()=>r.require('game1',2,digest));
  r.remember('game1',{...receipt,mode:'duo',status:'failed'});assert.throws(()=>r.require('game1',1,digest));
  r.remember('game1',{...receipt,mode:'duo'});assert.equal(r.require('game1',1,digest),digest);
  r.remember('game2',receipt);assert.equal(r.list('game1').length,1);
  assert.equal(r.list('game2').length,1);
});
test('diagnostics remove credential-shaped values from display; report is plain text',()=>{
  const line='http://example.invalid/?k=private&resume=secret-token Bearer credential-1 sk-ant-abcdefghijklmnopqrstuvwxyz <img src=x>';
  const redacted=writeDiagnostic(line);
  assert.ok(!redacted.includes('private&')&&!redacted.includes('secret-token')&&!redacted.includes('credential-1')&&!redacted.includes('sk-ant-'));
  assert.ok(redacted.includes('<img src=x>'),'untrusted output remains text, never HTML');
});

test('real API pins tested source, checks passing receipt and owner, rejects stale, restores as new and cancels safely',{timeout:20000},async t=>{
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-quality-'));
  process.env.DATA_DIR=dir;
  let observed:{code:string;mode?:string;seed?:number}|null=null, waiting=false,aborted=false;
  const fake:GenieModule={
    genieMode:()=> 'off',grantWish:async o=>({code:o.code,summary:'fixture'}),
    async playtest(code,signal,spec){
      observed={code,mode:spec?.mode,seed:spec?.seed};
      if(spec?.seed===1234){
        waiting=true;
        await new Promise((_,reject)=>{
          const abort=()=>{aborted=true;reject(signal?.reason)};
          if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
        });
      }
      if(spec?.seed===999)throw Error('Browser unavailable');
      if(spec?.seed===101)return {ok:false,errors:['Autonomous QA probe "Jump" did not pass (unverified).'],autonomousQA:{version:1,contract:true,samples:1,actions:0,checks:[{name:'Jump',status:'unverified',detail:'Start not observed.'}]}};
      if(spec?.seed===102)return {ok:true,errors:[],sync:{status:'unverified',samples:1,detail:'No stable replica pair.'}};
      if(spec?.seed===103)return {ok:false,errors:['Autonomous QA failure'],autonomousQA:{version:1,contract:true,samples:10,actions:2,checks:[{name:'Jump',status:'failed',detail:'Required height not reached.'}]}};

      return {ok:spec?.seed!==666,errors:spec?.seed===666?['script error']:[],stats:{seconds:1,fps:60,calls:4,triangles:20},
        ...(spec?.mode==='duo'?{}:{gameplay:{contract:spec?.mode==='solo',samples:3,checks:[{name:'Score',status:'passed' as const,detail:'Observed score change.'}]}})};
    },
  };
  const s=await startServers({host:'127.0.0.1',port:0,gamePort:0,loadGenie:async()=>fake,writesPerMinute:5000,guestsPerMinute:5000});
  t.after(async()=>{await s.close();if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true});});
  async function call(p:string,token?:string,body?:unknown,method?:string,signal?:AbortSignal){
    const r=await fetch('http://127.0.0.1:'+s.port+'/api/'+p,{method:method??(body===undefined?'GET':'POST'),headers:token?{authorization:'Bearer '+token}:{},body:body===undefined?undefined:JSON.stringify(body),signal});
    return {status:r.status,body:await r.json().catch(()=>null)};
  }
  const own=(await call('guest',undefined,{name:'Owner'})).body.token;
  const outsider=(await call('guest',undefined,{name:'Other'})).body.token;
  const g=(await call('games',own,{title:'Quality fixture',template:'blank'})).body;
  const p='games/'+g.id;
  const one=(await call(p+'/quality-version?version=1',own)).body;
  assert.equal(one.digest,digestCode(one.code));
  assert.equal((await call(p+'/quality',outsider)).status,404);
  assert.equal((await call(p+'/quality-version?version=1')).status,401);
  assert.equal((await call(p+'/quality-test',outsider,{version:1,mode:'solo',seed:1})).status,404);
  assert.equal((await call(p+'/publish',own,{version:1,verifiedDigest:one.digest})).status,409);
  const pass=(await call(p+'/quality-test',own,{version:1,mode:'solo',seed:17})).body;
  assert.deepEqual(observed,{code:one.code,mode:'solo',seed:17});
  assert.equal(pass.status,'passed');assert.equal(pass.digest,one.digest);
  assert.equal(pass.gameplay.contract,true);assert.equal(pass.gameplay.samples,3);assert.equal(pass.gameplay.checks[0].name,'Score');
  assert.equal((await call(p+'/quality',own)).body.receipts[0].gameplayContract,true);
  assert.equal((await call(p+'/publish',outsider,{version:1,verifiedDigest:one.digest})).status,404);
  const newer=await call(p+'/code',own,{code:one.code+'\n// newer',base:1},'PUT'); assert.equal(newer.body.version,2);
  assert.equal((await call(p+'/publish',own,{version:1,verifiedDigest:one.digest})).status,409);
  const historical=(await call(p+'/quality-test',own,{version:1,mode:'duo',seed:2})).body;
  assert.equal(historical.digest,one.digest);assert.equal(observed!.code,one.code);
  const v2=(await call(p+'/quality-version?version=2',own)).body;
  const failed=(await call(p+'/quality-test',own,{version:2,mode:'mobile',seed:666})).body;assert.equal(failed.status,'failed');
  assert.equal(failed.gameplay.contract,false);
  const skipped=(await call(p+'/quality-test',own,{version:2,mode:'solo',seed:999})).body;assert.equal(skipped.status,'skipped');
  assert.equal((await call(p+'/publish',own,{version:2,verifiedDigest:v2.digest})).status,409);
  const unseen=(await call(p+'/quality-test',own,{version:2,mode:'solo',seed:101})).body;
  assert.equal(unseen.status,'skipped');assert.equal(unseen.ok,false);assert.equal(unseen.autonomousQA.checks[0].status,'unverified');
  const unsynced=(await call(p+'/quality-test',own,{version:2,mode:'duo',seed:102})).body;
  assert.equal(unsynced.status,'skipped');assert.equal(unsynced.ok,false);assert.equal(unsynced.sync.status,'unverified');
  const proven=(await call(p+'/quality-test',own,{version:2,mode:'solo',seed:103})).body;
  assert.equal(proven.status,'failed');assert.equal(proven.autonomousQA.checks[0].status,'failed');
  assert.equal((await call(p+'/publish',own,{version:2,verifiedDigest:v2.digest})).status,409);
  const c=new AbortController();
  const pending=call(p+'/quality-test',own,{version:2,mode:'duo',seed:1234},undefined,c.signal);
  for(let i=0;i<100&&!waiting;i++)await new Promise(r=>setTimeout(r,5));
  assert.ok(waiting);c.abort();await assert.rejects(pending);
  for(let i=0;i<100&&!aborted;i++)await new Promise(r=>setTimeout(r,5));assert.ok(aborted,'aborted transport cancelled runner');
  assert.ok(!(await call(p+'/quality',own)).body.receipts.some((r:any)=>r.seed===1234));
  for(const mode of ['solo','mobile','duo'])assert.equal((await call(p+'/quality-test',own,{version:2,mode,seed:17})).body.status,'passed');
  assert.equal((await call(p+'/publish',own,{version:2,verifiedDigest:v2.digest})).status,200);
  assert.equal((await call(p+'/quality-version?version=1',outsider)).status,403);
  assert.equal((await call(p+'/quality-restore',own,{version:1,base:1})).status,409);
  const restored=(await call(p+'/quality-restore',own,{version:1,base:2})).body;
  assert.equal(restored.draft,3);assert.equal(restored.live,2);
  assert.equal((await call(p+'/quality-version?version=3',own)).body.code,one.code);
  assert.equal((await call(p+'/publish',own,{version:3,verifiedDigest:one.digest})).status,409,'same bytes but new revision still needs review');
});
