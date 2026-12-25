import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readQA, type AutonomousQAReport } from '../genie/autonomous-qa.ts';
import { lostChecks, observedQA } from '../genie/release-rules.ts';
import { startServers } from '../server/app.ts';
import { digestCode, createQualityReceipts } from '../server/quality.ts';
import { RESTING } from '../server/tester-words.ts';
import type { GenieModule } from '../server/wish.ts';

const plain = 'export default { setup() {} };';
const qa = 'export const qa = {version:1,probes:[{name:"Jump",start:[0,0,0],actions:[{keys:["Space"],holdMs:500}],expect:{rise:1}}]};';
const source = plain + '\n' + qa;
const report: AutonomousQAReport = {version:1, contract:true, samples:5, actions:1, checks:[{name:'Jump',status:'passed',detail:'Observed rise.'}]};

test('release QA checks preserve declaration and verify only complete actual observations',()=>{
  assert.match(lostChecks(plain,source).join(),/autonomous geometry QA/);
  assert.deepEqual(lostChecks(source,source),[]);
  assert.deepEqual(lostChecks(source.replace('Jump','Leap'),source),[]);
  assert.deepEqual(lostChecks(plain,plain),[]);
  const probes=readQA(source)!;
  assert.ok(observedQA(probes,report));
  for(const r of [undefined,{...report,contract:false},{...report,samples:0},{...report,actions:0},
    {...report,checks:[{...report.checks[0]!,name:'wrong'}]},{...report,checks:[{...report.checks[0]!,status:'unverified' as const}]},
    {...report,checks:[...report.checks,report.checks[0]!]}]) assert.equal(observedQA(probes,r),false);
  const receipts=createQualityReceipts(),digest=digestCode(source);
  const base={version:1,seed:1,digest,status:'passed' as const,at:1,durationMs:1};
  receipts.remember('game',{...base,mode:'mobile'});
  assert.equal(receipts.qaPassed('game',1,digest),false);
  assert.throws(()=>receipts.require('game',1,digest,true),/passing solo test/);
  receipts.remember('game',{...base,mode:'solo'});
  assert.equal(receipts.qaPassed('game',1,digest),false);
  receipts.remember('game',{...base,mode:'solo',qaVerified:true});
  assert.equal(receipts.qaPassed('game',1,digest),true);
  assert.equal(receipts.require('game',1,digest,true),digest);
  receipts.remember('game',{...base,mode:'solo',status:'skipped'});
  assert.equal(receipts.qaPassed('game',1,digest),false);
  assert.throws(()=>receipts.require('game',1,digest,true));
});

test('publish requires exact solo QA evidence; editor removal, stale cached pass and offline tester cannot bypass it',{timeout:30_000},async t=>{
  const old=process.env.DATA_DIR, dir=process.env.DATA_DIR=await mkdtemp(path.join(tmpdir(),'pump-qa-release-'));
  let behavior:'pass'|'generic'|'wrong'|'resting'|'offline'|'unverified'='generic', played=0;
  const fake: GenieModule = {
    genieMode: () => 'off',
    async grantWish(){assert.fail('release guard must not call a model');},
    async playtest(code,_signal,spec){
      played++;
      if(behavior==='resting')throw new Error(RESTING);
      if(behavior==='offline')throw new Error('Runner unavailable');
      if(spec?.mode!=='solo' || !readQA(code) || behavior==='generic')return {ok:true,errors:[]};
      if(behavior==='wrong')return {ok:true,errors:[],autonomousQA:{...report,checks:[{...report.checks[0]!,name:'Different check'}]}};
      if(behavior==='unverified')return {ok:false,errors:['Autonomous QA probe "Jump" did not pass (unverified).'],autonomousQA:{...report,checks:[{...report.checks[0]!,status:'unverified'}]}};
      return {ok:true,errors:[],autonomousQA:report};
    },
  };
  const s=await startServers({host:'127.0.0.1',port:0,gamePort:0,loadGenie:async()=>fake,writesPerMinute:5000,guestsPerMinute:5000});
  t.after(async()=>{await s.close();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});});
  const call=async(url:string,token='',body?:unknown,method?:string)=>{
    const r=await fetch(s.appOrigin+'/api/'+url,{method:method??(body===undefined?'GET':'POST'),headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,body:await r.json().catch(()=>null) as any};
  };
  const owner=(await call('guest','',{name:'Owner'})).body.token;
  const game=(await call('games',owner,{title:'QA fixture',template:'blank'})).body,p='games/'+game.id;
  const run=(version:number,mode:'solo'|'duo'|'mobile'='solo')=>call(p+'/quality-test',owner,{version,mode,seed:17});
  const publish=(version:number,digest?:string)=>call(p+'/publish',owner,{version,...(digest&&{verifiedDigest:digest})});
  const save=async(code:string,base:number)=>{
    const r=await call(p+'/code',owner,{code,base},'PUT');assert.equal(r.status,200,JSON.stringify(r.body));return r.body.version as number;
  };
  assert.equal((await run(1)).body.status,'passed','cache a legacy pass before a QA release exists');
  assert.equal((await publish(1)).status,200);
  const two=await save(source,1), digest=digestCode(source);
  assert.equal((await run(two,'mobile')).body.status,'passed');
  assert.equal((await run(two,'duo')).body.status,'passed');
  assert.equal((await publish(two,digest)).status,409,'a cached mobile/duo pass is insufficient');
  assert.equal((await publish(two)).status,409,'generic solo pass without declared probes is insufficient');
  behavior='wrong';assert.equal((await run(two)).body.status,'skipped');
  behavior='unverified';assert.equal((await run(two)).body.status,'skipped');
  behavior='resting';assert.equal((await publish(two)).status,409);
  behavior='offline';assert.equal((await publish(two)).status,409);
  behavior='pass';
  const verified=await run(two);assert.equal(verified.body.status,'passed');assert.equal(verified.body.qaVerified,true);
  const count=played;
  assert.equal((await publish(two,digest)).status,200);
  assert.equal(played,count,'exact passing receipt is reused without another browser call');
  const obsolete=await publish(1);
  assert.equal(obsolete.status,409);assert.match(obsolete.body.error,/no longer does/);
  assert.equal(played,count,'stale legacy cached pass cannot skip the static guard');
  const three=await save(plain,two);
  assert.equal((await publish(three)).status,409);
  assert.equal(played,count,'direct editor deletion refused before starting browser');
  const four=await save(plain+'\nexport const qa = {};',three);
  assert.equal((await publish(four)).status,409);
  assert.equal(played,count,'malformed QA refused before starting browser');
  assert.equal((await call(p+'/unpublish',owner,{})).status,200);
  assert.equal((await publish(three)).status,409,'unpublishing does not forget prior declared QA');
  assert.equal((await call(p,owner)).body.live,null);
  const five=await save(source+'\n// corrected revision',four);
  assert.equal((await publish(five,digest)).status,409,'old QA digest cannot certify a new revision');
  const autoBefore=played;
  assert.equal((await publish(five)).status,200,'normal publish runs the required solo QA when no receipt exists');
  assert.equal(played,autoBefore+1);
  const other=(await call('games',owner,{title:'Legacy fixture',template:'blank'})).body;
  behavior='resting';
  assert.equal((await call('games/'+other.id+'/publish',owner,{})).status,200,'legacy no-contract publication retains resting tester behavior');
});
