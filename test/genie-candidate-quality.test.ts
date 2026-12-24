import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { grantWish } from '../genie/index.ts';
import { remember, cacheKey } from '../genie/cache.ts';
import { keep } from '../genie/library.ts';
import { writeLayout, readLayout } from '../engine/layout.js';
import { writeTweaks, readTweaks } from '../engine/tweaks.js';
import { runApiWish } from '../genie/api.ts';
import { runCliWish } from '../genie/cli.ts';
import { createCandidateQualityGate, gameplayStatus, requiresGameplayContract } from '../genie/candidate-quality.ts';
import { readPlaytest } from '../genie/gameplay-playtest.ts';
import type { Tester, WishInput } from '../genie/types.ts';
import type { TestResult } from '../genie/test-game.ts';

const BASE = 'export default {title:"base",setup(){},update(){}};';
const scoreTest = 'export const playtest = {version:1,steps:[{name:"Earn score",key:"KeyE",expect:{shared:"score",equals:1}}]};';
const bad = BASE.replace('base','bad') + '\n' + scoreTest;
const removed = BASE.replace('base','removed');
const renamed = bad.replace('Earn score','Easy check');
const fixed = bad.replace('bad','fixed');
const slice = (code:string) => code.replace(scoreTest, `export const playtest={version:1,steps:[
{name:'Begin',stage:'start',expect:{shared:'score',equals:0}},
{name:'Earn score',stage:'progress',key:'KeyE',expect:{shared:'score',equals:1}},
{name:'Finish',stage:'finish',key:'KeyF',expect:{shared:'won',equals:true}},
{name:'Retry',stage:'retry',key:'KeyR',expect:{shared:'score',equals:0}}
]};`);
const sliceObserved = (code:string): TestResult => ({...observed('Earn score','passed'),gameplay:{contract:true,samples:8,checks:readPlaytest(code)!.map(s=>({name:s.name,status:'passed',detail:'fixture observed state transition'}))}});

const wish = (over: Partial<WishInput> = {}): WishInput => ({gameId:'fixture', code:BASE, wish:'add score', history:[], onEvent(){}, ...over});
const visual: NonNullable<TestResult['visual']> = {version:1,method:'screenshot-pixels',status:'observed',notes:[],frames:
  (['opening','after-play'] as const).map(phase=>({phase,sha256:'a'.repeat(64),width:800,height:450,luminanceRange:180,contrast:25,occupiedTiles:32,totalTiles:48,status:'observed'}))};
const plain: TestResult = {ok:true,errors:[],visual};
function observed(name:string,status:'passed'|'failed'|'unverified', ok = status === 'passed'): TestResult {
  return {ok, visual, errors:ok?[]:['Gameplay check failed: no progress'], gameplay:{contract:true,samples:3,checks:[
    {name:'Simulation progress',status:'passed',detail:'10 frames'}, {name,status,detail:'actual score is 0'},
  ]}};
}
test('quality gate permits legacy no-contract sampling but never drops an observed contract on repair', () => {
  const gate = createCandidateQualityGate(BASE);
  assert.equal(gate.check(removed, plain).ok, true);
  assert.equal(gate.check(bad, observed('Earn score','failed')).ok,false);
  assert.match(gate.check(removed,plain).errors.join(), /deleting the contract/);
  assert.match(gate.check(renamed,observed('Easy check','passed')).errors.join(), /Retain the failed gameplay assertion.*Earn score/);
  assert.equal(gate.acceptsSource(removed),false);
  assert.equal(gate.check(fixed,observed('Earn score','passed')).ok,true);
});
test('a contract on the original game survives an update; unobserved checks never qualify as a gameplay pass', () => {
  const gate = createCandidateQualityGate(bad);
  assert.equal(gate.check(removed,plain).ok,false);
  assert.match(gate.check(fixed,plain).errors.join(), /did not pass.*not observed/);
  const generic = {contract:false,samples:2,checks:[{name:'Earn score',status:'passed' as const,detail:'not a contract'}]};
  assert.equal(gate.check(fixed,{...plain,gameplay:generic}).ok,false);
  assert.match(gameplayStatus(generic), /completion unverified/);
  const overlap = fixed.replace('Earn score','Simulation progress');
  const report = observed('Simulation progress','failed',true);
  assert.equal(gate.check(overlap,report).ok,false,'a generic observation with the same name cannot mask a failed assertion');
});

const tool = (name:string,input:unknown={}) => ({type:'tool_use',name,id:name+Math.random(),input});
function fakeClient(turns:{stop:string,content:any[]}[], requests:any[]) {
  return {messages:{stream(params:any){requests.push(structuredClone(params));const handlers=new Map<string,(x:any)=>void>(); return {on(name:string,cb:(x:any)=>void){handlers.set(name,cb);},async finalMessage(){const turn=turns.shift();assert.ok(turn,'no unexpected model calls');for(const item of turn.content){if(item.type==='tool_use')handlers.get('streamEvent')?.({type:'content_block_start',content_block:item}); handlers.get('contentBlock')?.(item);}return {stop_reason:turn.stop,content:turn.content};}};}}} as any;
}
const say = (text:string) => ({type:'text',text});
function fakeTest(seen:string[]): Tester {
  return async (candidate,opts) => {
    seen.push(candidate);
    assert.equal(opts?.gameplay,true);
    assert.equal(opts?.quick,false);
    const name=readPlaytest(candidate)?.[0]?.name;
    return name ? observed(name,candidate===bad?'failed':'passed') : plain;
  };
}
test('API repair loop receives the real failed gameplay evidence and rejects silent assertion deletion', async () => {
  const requests:any[]=[],seen:string[]=[];
  const client=fakeClient([
    {stop:'tool_use',content:[tool('write_game',{code:bad}),tool('test_game')]},
    {stop:'tool_use',content:[tool('write_game',{code:removed})]},
    {stop:'end_turn',content:[say('Done')]},
    {stop:'tool_use',content:[tool('write_game',{code:fixed})]},
    {stop:'end_turn',content:[say('Fixed')]},
  ],requests);
  const result=await runApiWish(wish(),{client,test:fakeTest(seen)});
  assert.equal(result.code,fixed);
  assert.deepEqual(seen,[bad,removed,fixed]);
  assert.match(JSON.stringify(requests[1].messages),/Earn score: actual score is 0/);
  assert.match(JSON.stringify(requests[3].messages),/deleting the contract cannot resolve a failed gameplay check/);
});
test('CLI repair tests exact candidates and receives failed observations with no additional model calls on pass',async()=>{
  const inputs:string[]=[],seen:string[]=[];const replies=[bad,removed,fixed].map(c=>'```js\n'+c+'\n```\nReady.');
  const result=await runCliWish(wish(),{test:async(c,o)=>fakeTest(seen)(c.trim(),o),ask:async(_s,i)=>{inputs.push(i);return replies.shift()!;}});
  assert.equal(result.code.trim(),fixed);
  assert.deepEqual(seen,[bad,removed,fixed]);
  assert.equal(inputs.length,3);
  assert.match(inputs[1]!,/Earn score: actual score is 0/);
  assert.match(inputs[2]!,/deleting the contract/);
});
test('API budget exhaustion does not hand over a candidate invalidated by later failed gameplay evidence', async () => {
  const client=fakeClient([
    {stop:'tool_use',content:[tool('write_game',{code:removed}),tool('test_game')]},
    {stop:'tool_use',content:[tool('write_game',{code:bad}),tool('test_game')]},
  ],[]);
  let remaining=2;
  await assert.rejects(runApiWish(wish({purse:{spend(){},empty:()=>remaining--<=0}}),{client,test:fakeTest([])}),/Nothing was changed/);
});
test('CLI visual review cannot remove the only gameplay contract or return an untested edit',async()=>{
  let calls=0; const seen:string[]=[];
  const result=await runCliWish(wish(),{review:true,test:async(c,o)=>{const r=await fakeTest(seen)(c.trim(),o);return {...r,screenshot:Buffer.from('fixture')};},ask:async()=>++calls===1?'```js\n'+fixed+'\n```\nReady.':`<<<<<<< SEARCH\n${scoreTest}\n=======\n\n>>>>>>> REPLACE`});
  assert.equal(result.code.trim(),fixed);
  assert.equal(calls,2);
  assert.deepEqual(seen,[fixed]);
});


async function fixtureEnvironment(t: import('node:test').TestContext) {
  const dir=await mkdtemp(path.join(tmpdir(),'genie-candidate-paths-'));
  const env={...process.env};
  Object.assign(process.env,{DATA_DIR:dir,ANTHROPIC_API_KEY:'fixture-no-network',GENIE_DAILY_BUDGET_USD:'1000'});
  t.after(async()=>{for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];Object.assign(process.env,env);await rm(dir,{recursive:true,force:true});});
}
const noModel = {messages:{stream(){assert.fail('unexpected model request');},create(){assert.fail('unexpected classifier request');}}} as any;

test('an explicit game build requires an observed player action, not just a passive assertion',()=>{
  const gate=createCandidateQualityGate(BASE);gate.requireContract();
  const passive=fixed.replace('key:"KeyE",','');
  assert.match(gate.check(passive,observed('Earn score','passed')).errors.join(), /player-input assertion/);
  assert.equal(gate.check(fixed,observed('Earn score','passed')).ok,true);
});
test('only explicit new games and objective systems require contracts, not visual or instant wishes',()=>{
  for(const idea of ['Make a 3D kart racing game','Create a platformer','Implement a checkpoint system','Add a win condition']) assert.equal(requiresGameplayContract(idea),true,idea);
  for(const idea of ['make the sky blue','make this game look better','design a game UI','add a score HUD','make a pretty game logo','create a character for a game','generate a game asset','improve the gameplay']) assert.equal(requiresGameplayContract(idea),false,idea);
});
test('cached candidate is revalidated locally before returning the same source',async(t)=>{
  await fixtureEnvironment(t);const o=wish();
  await remember(await cacheKey(o),'other',{code:fixed,summary:'Cached'});
  const seen:string[]=[];
  const result=await grantWish(o,{client:noModel,test:fakeTest(seen)});
  assert.equal(result.code,fixed);assert.deepEqual(seen,[fixed]);
});
test('a failed reusable candidate cannot replace the original source or spend after the budget is empty',async(t)=>{
  await fixtureEnvironment(t);const o=wish({wish:'Implement a checkpoint system. '+ 'describe an actual course and objective. '.repeat(9),purse:{spend(){assert.fail('unexpected spend')},empty:()=>true}});
  await remember(await cacheKey(o),'other',{code:bad,summary:'cached'});
  const seen:string[]=[];
  await assert.rejects(grantWish(o,{client:noModel,test:fakeTest(seen)}),/Nothing was changed/);
  assert.deepEqual(seen,[bad]);
});
test('a saved add-on is tested as installed in the existing game, without a model call',async(t)=>{
  await fixtureEnvironment(t);const addon={name:'fixture-score',title:'Fixture score',block:'//#addon fixture-score: Fixture score\nexport const addon_fixture_score = {setup(){},update(){}};\n//#end fixture-score'};
  await keep('owner',[addon]);const seen:string[]=[];
  const result=await grantWish(wish({owner:'owner',wish:'add my fixture score'}),{client:noModel,test:fakeTest(seen)});
  assert.deepEqual(seen,[result.code]);assert.match(result.code,/addon_fixture_score/);
});
test('real grantWish path requires a playtest on complete-game requests and tests exact assembled layout/settings',async(t)=>{
  await fixtureEnvironment(t);
  const layout={added:[{id:'house',what:'house',x:3,z:5,r:0,s:1}]};
  const original=writeTweaks(writeLayout(BASE,layout),{sky:'night'});
  const requests:any[]=[],seen:string[]=[];
  const client=fakeClient([
    {stop:'tool_use',content:[tool('write_game',{code:removed})]},
    {stop:'end_turn',content:[say('Done')]},
    {stop:'tool_use',content:[tool('write_game',{code:slice(fixed)})]},
    {stop:'end_turn',content:[say('Fixed')]},
  ],requests);
  client.messages.create=()=>assert.fail('long wish should not classify');
  const result=await grantWish(wish({code:original,wish:'Build a kart racing game. '+'Describe a real score and finish line. '.repeat(8)}),{client,test:async(c,o)=>{assert.equal(o?.gameplay,true);assert.equal(o?.quick,false);seen.push(c);return readPlaytest(c)?sliceObserved(c):plain;}});
  assert.equal(seen.length,2);assert.equal(seen.at(-1),result.code);
  assert.deepEqual(readLayout(result.code),layout);assert.deepEqual(readTweaks(result.code),{sky:'night'});
  assert.match(JSON.stringify(requests[0].messages),/requires a valid declarative gameplay playtest contract/);
  assert.match(JSON.stringify(requests[2].messages),/playtest contract is required/);
});


test('strict game intent skips any instant or add-on classifier shortcut while ordinary instant changes stay free',async(t)=>{
  await fixtureEnvironment(t);
  for(const [idea, explicit, wrongRoute] of [
    ['Create a platformer',false,{route:'instant',set:{sky:'night'}}],
    ['A multiplayer kart circuit',true,{route:'addon',name:'fixture-score'}],
  ] as const){
    const requests:any[]=[],seen:string[]=[];let classified=0;
    const client=fakeClient([{stop:'tool_use',content:[tool('write_game',{code:slice(fixed)})]},{stop:'end_turn',content:[say('Built')]}],requests);
    client.messages.create=async()=>{classified++;return {content:[{type:'text',text:JSON.stringify(wrongRoute)}],usage:{input_tokens:1,output_tokens:1}};};
    const o=wish({wish:idea,requiredGameplay:explicit});
    const result=await grantWish(o,{client,test:async(c,opts)=>{assert.equal(opts?.visual,true);seen.push(c);return sliceObserved(c);}});
    assert.equal(result.code,slice(fixed));assert.deepEqual(seen,[slice(fixed)]);assert.equal(classified,0);
    assert.match(JSON.stringify(requests[0].messages),/requires a valid declarative gameplay playtest contract/);
  }
  const o=wish({wish:'make it night'});
  assert.notEqual(await cacheKey(o),await cacheKey({...o,requiredGameplay:true}));
  const instant=await grantWish({...o,purse:{spend(){assert.fail('ordinary instant must not spend')},empty:()=>true}},{client:noModel,test:async()=>assert.fail('ordinary instant should not launch a browser')});
  assert.deepEqual(instant.tweaks,{sky:'night'});
});


test('complete game API loop repairs blank visual evidence before returning a candidate',async()=>{
  const requests:any[]=[],seen:string[]=[];
  const client=fakeClient([
    {stop:'tool_use',content:[tool('write_game',{code:slice(bad)}),tool('test_game')]},
    {stop:'tool_use',content:[tool('write_game',{code:slice(fixed)})]},
    {stop:'end_turn',content:[say('Ready')]},
  ],requests);
  const result=await runApiWish(wish({wish:'Create a platformer'}),{client,test:async(candidate)=>{
    seen.push(candidate);return {...sliceObserved(candidate),visual:candidate===slice(bad)?{...visual,status:'blank',frames:visual.frames.map(f=>({...f,status:'blank'}))}:visual};
  }});
  assert.equal(result.code,slice(fixed));assert.deepEqual(seen,[slice(bad),slice(fixed)]);
  assert.match(JSON.stringify(requests[1].messages),/Both screenshots are nearly uniform/);
});
