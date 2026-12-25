import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCandidateQualityGate, MAX_AUTONOMOUS_QA_FAILED_CANDIDATES } from '../genie/candidate-quality.ts';
import { runApiWish } from '../genie/api.ts';
import { runCliWish } from '../genie/cli.ts';
import { grantWish } from '../genie/index.ts';
import { testGame } from '../genie/test-game.ts';
import { launchChrome } from '../genie/browser.ts';
import type { TestResult } from '../genie/test-game.ts';
import type { WishInput, Tester } from '../genie/types.ts';

const base='export default {title:"base",setup(){},update(){}};';
const qa='export const qa = {version:1, probes:[{name:"Wall crossing",start:[0,0,0],tolerance:1,actions:[{keys:["KeyW"],holdMs:1000},{keys:["KeyW"],holdMs:1000}],expect:{wall:{axis:"z",plane:-2,range:[-3,3],height:[-1,3]}}}]};';
const candidate=(name:string)=>base.replace('base',name)+'\n'+qa;
const plain:TestResult={ok:true,errors:[]};
const observed=(status:'failed'|'passed'|'unverified',ok=status==='passed'):TestResult=>({ok,errors:ok?[]:['Observed barrier crossing'],autonomousQA:{version:1,contract:true,samples:10,actions:2,checks:[{name:'Wall crossing',status,detail:'A sampled traversal '+(status==='failed'?'crossed the wall':'stopped at the wall')}]}});

test('declared geometry failures cannot be erased, weakened, or replaced by generic smoke evidence',()=>{
  const gate=createCandidateQualityGate(base);
  const broken=candidate('broken'),good=candidate('repaired');
  assert.equal(gate.check(broken,observed('failed',true)).ok,false);
  assert.match(gate.sourceDiagnostics(base).join(),/autonomous QA contract/);
  assert.match(gate.sourceDiagnostics(good.replace('Wall crossing','Other wall')).join(),/Retain the failed/);
  assert.match(gate.sourceDiagnostics(good.replace('plane:-2','plane:-4')).join(),/unchanged during repair/);
  assert.match(gate.check(good,plain).errors.join(),/not observed/);
  assert.equal(gate.check(good,{...observed('passed'),autonomousQA:{...observed('passed').autonomousQA!,contract:false}}).ok,false);
  assert.equal(gate.check(good,observed('unverified',true)).ok,false);
  assert.equal(gate.check(good,plain,false).ok,true,'compact touch path does not pretend to run desktop geometry probes');
  assert.equal(gate.check(good,observed('passed')).ok,true);
});

let serial=0;
const tool=(name:string,input:unknown={})=>({type:'tool_use',name,id:'qa-'+(++serial),input});
const build=(code:string)=>({stop:'tool_use',content:[tool('write_game',{code}),tool('test_game')]});
const done={stop:'end_turn',content:[{type:'text',text:'Fixed and checked.'}]};
function provider(turns:{stop:string;content:any[]}[],requests:any[]){
  return {messages:{
    async create(){return {content:[{type:'text',text:'{"route":"deep"}'}],usage:{input_tokens:1,output_tokens:1}};},
    stream(params:any){requests.push(structuredClone(params));const handlers=new Map<string,(x:any)=>void>();return {
      on(name:string,cb:(x:any)=>void){handlers.set(name,cb);return this;},
      async finalMessage(){const next=turns.shift();assert.ok(next,'no unexpected model requests');for(const item of next.content){
        if(item.type==='tool_use')handlers.get('streamEvent')?.({type:'content_block_start',content_block:item});
        handlers.get('contentBlock')?.(item);
      }return {stop_reason:next.stop,content:next.content};}
    };}
  }} as any;
}
const wish=(over:Partial<WishInput>={}):WishInput=>({gameId:'qa-fixture',code:base,wish:'Repair the first barrier and preserve the existing controls, interface, goal, and scenery. '.repeat(4),history:[],onEvent(){},...over});

test('API automatic repair is hard-capped across three distinct actually failing candidates',async()=>{
  const requests:any[]=[],seen:string[]=[];
  const client=provider(Array.from({length:MAX_AUTONOMOUS_QA_FAILED_CANDIDATES},(_,i)=>build(candidate('failed-'+i))),requests);
  const test:Tester=async(code,opts)=>{assert.equal(opts?.autonomousQA,true);seen.push(code);return observed('failed');};
  await assert.rejects(runApiWish(wish(),{client,test}),/could not get that wish working/);
  assert.equal(seen.length,MAX_AUTONOMOUS_QA_FAILED_CANDIDATES);
  assert.equal(requests.length,MAX_AUTONOMOUS_QA_FAILED_CANDIDATES);
  assert.match(JSON.stringify(requests[1].messages),/Autonomous QA evidence.*Wall crossing.*sampled traversal/);
});

test('the same per-wish gate carries its QA attempt limit across independent builder invocations',async()=>{
  const quality=createCandidateQualityGate(base),requests:any[]=[],seen:string[]=[];
  const failing:Tester=async(code)=>{seen.push(code);return observed('failed');};
  const first=provider([build(candidate('first attempt')),build(candidate('second attempt'))],requests);
  await assert.rejects(runApiWish(wish(),{client:first,test:failing,quality,maxTurns:2}),/could not get that wish working/);
  assert.equal(quality.qaRepairBudgetExhausted(),false);
  const fallback=provider([build(candidate('third attempt'))],requests);
  await assert.rejects(runApiWish(wish(),{client:fallback,test:failing,quality}),/could not get that wish working/);
  assert.equal(quality.qaRepairBudgetExhausted(),true);
  assert.equal(requests.length,MAX_AUTONOMOUS_QA_FAILED_CANDIDATES);
  assert.equal(seen.length,MAX_AUTONOMOUS_QA_FAILED_CANDIDATES);
});

test('CLI automatic repair reads observations and then tests the unchanged reproduction on the fix',async()=>{
  const inputs:string[]=[],seen:string[]=[];
  const replies=[candidate('broken'),candidate('repaired')].map(code=>'\x60\x60\x60js\n'+code+'\n\x60\x60\x60\nFixed.');
  const result=await runCliWish(wish(),{
    ask:async(_system,text)=>{inputs.push(text);return replies.shift()!;},
    test:async(code,opts)=>{assert.equal(opts?.autonomousQA,true);seen.push(code.trim());return observed(code.includes('broken')?'failed':'passed');}
  });
  assert.equal(result.code.trim(),candidate('repaired'));
  assert.deepEqual(seen,[candidate('broken'),candidate('repaired')]);
  assert.equal(inputs.length,2); assert.match(inputs[1]!,/FAILED Wall crossing: A sampled traversal crossed the wall/);
});

async function fixtureEnv(t:import('node:test').TestContext){
  const dir=await mkdtemp(path.join(tmpdir(),'pump-auto-qa-repair-'));
  const old=process.env.DATA_DIR, oldKey=process.env.ANTHROPIC_API_KEY, oldBudget=process.env.GENIE_DAILY_BUDGET_USD;
  Object.assign(process.env,{DATA_DIR:dir,ANTHROPIC_API_KEY:'qa-fixture-no-network',GENIE_DAILY_BUDGET_USD:'1000'});
  t.after(async()=>{for(const [key,value] of [['DATA_DIR',old],['ANTHROPIC_API_KEY',oldKey],['GENIE_DAILY_BUDGET_USD',oldBudget]]){if(value===undefined)delete process.env[key!];else process.env[key!]=value;}await rm(dir,{recursive:true,force:true});});
}

test('normal grantWish workflow repairs a real collision failure using only mocked model replies', {timeout:240_000},async t=>{
  await fixtureEnv(t);
  try{const browser=await launchChrome();await browser.close();}catch(error){if(process.env.GENIE_CHROME_PATH)throw error;return t.skip('Chromium unavailable');}
  const make=(solid:boolean)=>`import * as THREE from 'three';
${qa}
export default {title:'Barrier fixture',setup(world){
 world.ground(()=>0);world.controller.mode='top';world.controller.speed=12;
 const wall=new THREE.Mesh(new THREE.BoxGeometry(6,3,.2),new THREE.MeshBasicMaterial({color:0xff8844}));
 wall.position.set(0,1.5,-2);world.${solid?'addSolid':'add'}(wall);
 const floor=new THREE.Mesh(new THREE.BoxGeometry(30,.2,30),new THREE.MeshBasicMaterial({color:0x448844}));
 floor.position.y=-.1;world.add(floor);
}};`;
  const bad=make(false),fixed=make(true),requests:any[]=[],observations:TestResult[]=[];
  const client=provider([build(bad),build(fixed),done],requests);
  const result=await grantWish(wish(),{client,test:async(code,opts)=>{
    const r=await testGame(code,{...opts,timeoutMs:90_000});
    observations.push(r);return r;
  }});
  assert.ok(result.code.includes('world.addSolid(wall)'));
  assert.equal(observations.length,2);
  assert.equal(observations[0]?.autonomousQA?.checks[0]?.status,'failed',JSON.stringify(observations[0]?.autonomousQA));
  assert.equal(observations[1]?.autonomousQA?.checks[0]?.status,'passed',JSON.stringify(observations[1]?.autonomousQA));
  assert.match(JSON.stringify(requests[1].messages),/Autonomous QA.*Wall crossing.*declared wall plane/);
  assert.equal(requests.length,3,'no additional model request after passing exact candidate');
  t.diagnostic(JSON.stringify({before:observations[0]?.autonomousQA,after:observations[1]?.autonomousQA}));
});

test('known synchronization failure can repair once; a second failure never applies a broken replacement',async t=>{
  await fixtureEnv(t);
  const good=base.replace('base','one'),fixed=base.replace('base','two');
  const failed={ok:false,errors:['Synchronization check failed'],players:2,messages:{state:10},sync:{status:'failed' as const,detail:'Stable delivered pose mismatch',samples:3}};
  const passed={ok:true,errors:[],players:2,messages:{state:10},sync:{status:'passed' as const,detail:'Observed latest peer pose',samples:3}};
  for(const repeatFailure of [false,true]){
    const requests:any[]=[],seen:string[]=[],client=provider([build(good),done,build(fixed),done],requests);
    const work=grantWish(wish({gameId:'sync-'+repeatFailure,wish:wish().wish+repeatFailure}),{client,test:async()=>plain,duo:async(code)=>{seen.push(code);return seen.length===1||repeatFailure?failed:passed;}});
    if(repeatFailure)await assert.rejects(work,/multiplayer checks could not pass/);
    else assert.equal((await work).code,fixed);
    assert.equal(seen.length,2);
    assert.match(JSON.stringify(requests[2].messages),/Two-player synchronization: Stable delivered pose mismatch/);
    assert.equal(requests.length,4);
  }
});
