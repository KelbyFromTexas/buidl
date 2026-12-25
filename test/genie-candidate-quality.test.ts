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
const wish = (over: Partial<WishInput> = {}): WishInput => ({gameId:'fixture', code:BASE, wish:'add score', history:[], onEvent(){}, ...over});
const plain: TestResult = {ok:true,errors:[]};
const completeSteps=[
  {name:'Ready',stage:'start',expect:{shared:'score',equals:0}},
  {name:'Reach goal',stage:'progress',key:'KeyE',expect:{shared:'score',equals:1}},
  {name:'Finish',stage:'finish',key:'KeyF',expect:{shared:'won',equals:true}},
  {name:'Retry',stage:'retry',key:'KeyR',expect:{shared:'score',equals:0}}
];
const complete=fixed.replace(scoreTest,'export const playtest='+JSON.stringify({version:1,steps:completeSteps})+';');
const completeReport=(status:'observed'|'blank'='observed'):TestResult=>({...plain,
  gameplay:{contract:true,samples:8,checks:completeSteps.map(s=>({name:s.name,status:'passed',detail:'Observed state transition'}))},
  visual:{version:1,method:'screenshot-pixels',status,notes:[],frames:(['opening','progress'] as const).map(phase=>({phase,sha256:'a'.repeat(64),width:96,height:54,luminanceRange:status==='blank'?0:120,contrast:status==='blank'?0:20,occupiedTiles:status==='blank'?0:36,totalTiles:48,centerOccupiedTiles:status==='blank'?0:18,centerContrast:status==='blank'?0:20,status}))
}});

function observed(name:string,status:'passed'|'failed'|'unverified', ok = status === 'passed'): TestResult {
  return {ok, errors:ok?[]:['Gameplay check failed: no progress'], gameplay:{contract:true,samples:3,checks:[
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
test('a whole new game named only by its genre needs a goal check; its parts and looks do not', () => {
  for (const idea of ['make me a shooter', 'Make shooters', 'build an fps', 'create a first-person shooter.', 'make me an obstacle course', 'Make obstacle courses!',
    'make an obby', 'generate obbies', 'build a tycoon', 'I want a tycoon where I sell lemonade', 'create a clicker', 'design a pet sim', 'make a pet simulator',
    'make tag', 'make a freeze tag with friends', 'create hide and seek', 'build me a tower defense', 'design a tower defence', 'create a party game',
    'I want party games', 'make a maze', 'generate mazes for kids', 'make a quiz about space', 'create quizzes', 'make me a fun zombie shooter, please',
    'I want to make an obby with lava', 'make a shooter game', 'make a low poly shooter', 'make a 3d fps']) assert.equal(requiresGameplayContract(idea), true, idea);
  for (const idea of ['make a shooter crosshair', 'create a tycoon poster', 'make the obstacle course harder', 'add a maze to the garden', 'make a tag line',
    'design a pet for my game', 'make a name tag', 'make the shooter faster', 'make my obby prettier', 'create a maze texture', 'design a quiz menu',
    'make a gun for the shooter', 'add a shooter', 'make a sign that says tag', 'build a wall around the maze', 'make a maze in the garden',
    'make a poster of an fps', 'create an obstacle course thumbnail', 'generate a clicker button', 'design a tycoon logo', 'make it harder to tag',
    'I want the quiz to be longer', 'make a shooter game menu', 'make zombies for my tower defense',
    'I want 60 fps', 'I want better fps', 'make stable 60 fps', 'make a dog tag']) assert.equal(requiresGameplayContract(idea), false, idea);
});
test('a short genre wish sends a candidate without a goal check back to be fixed', async (t) => {
  await fixtureEnvironment(t);
  const requests: any[] = [], seen: string[] = [];
  const client = fakeClient([
    {stop:'tool_use',content:[tool('write_game',{code:removed})]},
    {stop:'end_turn',content:[say('Done')]},
    {stop:'tool_use',content:[tool('write_game',{code:fixed})]},
    {stop:'end_turn',content:[say('Fixed')]},
  ], requests);
  client.messages.create = () => assert.fail('a whole new game is not classified');
  const result = await grantWish(wish({wish:'Make me an obstacle course'}), {client, test: async (c) => { seen.push(c); return readPlaytest(c) ? observed('Earn score','passed') : plain; }});
  assert.equal(result.code, fixed);
  assert.deepEqual(seen, [fixed]); // the one without a goal check is sent back before a browser is opened
  assert.match(JSON.stringify(requests[0].messages), /requires a valid declarative gameplay playtest contract/);
  assert.match(JSON.stringify(requests[2].messages), /playtest contract is required/);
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
    {stop:'tool_use',content:[tool('write_game',{code:complete})]},
    {stop:'end_turn',content:[say('Fixed')]},
  ],requests);
  client.messages.create=()=>assert.fail('long wish should not classify');
  const result=await grantWish(wish({code:original,wish:'Build a kart racing game. '+'Describe a real score and finish line. '.repeat(8)}),{client,test:async(c,o)=>{assert.equal(o?.gameplay,true);assert.equal(o?.quick,false);seen.push(c);assert.equal(o?.visual,true);return readPlaytest(c)?completeReport():plain;}});
  assert.equal(seen.length,1,'missing required contract rejected by static preflight before tester');assert.equal(seen.at(-1),result.code);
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
    const client=fakeClient([{stop:'tool_use',content:[tool('write_game',{code:complete})]},{stop:'end_turn',content:[say('Built')]}],requests);
    client.messages.create=async()=>{classified++;return {content:[{type:'text',text:JSON.stringify(wrongRoute)}],usage:{input_tokens:1,output_tokens:1}};};
    const o=wish({wish:idea,requiredGameplay:explicit});
    const result=await grantWish(o,{client,test:async(c,opts)=>{seen.push(c);assert.equal(opts?.visual,true);return completeReport();}});
    assert.equal(result.code,complete);assert.deepEqual(seen,[complete]);assert.equal(classified,0);
    assert.match(JSON.stringify(requests[0].messages),/requires a valid declarative gameplay playtest contract/);
  }
  const o=wish({wish:'make it night'});
  assert.notEqual(await cacheKey(o),await cacheKey({...o,requiredGameplay:true}));
  const instant=await grantWish({...o,purse:{spend(){assert.fail('ordinary instant must not spend')},empty:()=>true}},{client:noModel,test:async()=>assert.fail('ordinary instant should not launch a browser')});
  assert.deepEqual(instant.tweaks,{sky:'night'});
});

test('CLI full-game visual gate permits one repair and rejects a second blank candidate',async()=>{
 let calls=0,tests=0;
 await assert.rejects(runCliWish(wish({wish:'Create a platformer'}),{
   ask:async()=>{calls++;return '```js\n'+complete.replace('fixed','fixture'+calls)+'\n```\nReady.';},
   test:async(_c,opts)=>{assert.equal(opts?.visual,true);tests++;return completeReport('blank');}
 }),/did not pass visual QA after repair/);
 assert.equal(calls,2);assert.equal(tests,2);
});
test('API observes gameplay and visual evidence; a running-but-blank build is never returned',async()=>{
 const requests:any[]=[];
 const client=fakeClient([
   {stop:'tool_use',content:[tool('write_game',{code:complete}),tool('test_game')]},
   {stop:'tool_use',content:[tool('write_game',{code:complete.replace('fixed','repair')}),tool('test_game')]},
 ],requests);
 let tests=0;
 await assert.rejects(runApiWish(wish({wish:'Create a platformer'}),{client,test:async(_c,opts)=>{assert.equal(opts?.visual,true);tests++;return completeReport('blank');}}),/could not get that wish working/);
 assert.equal(tests,2);assert.equal(requests.length,2);
});

test('API does not rerender an unchanged failed candidate repeatedly; last good remains protected',async()=>{
 const requests:any[]=[],seen:string[]=[];
 const client=fakeClient([
   {stop:'tool_use',content:[tool('write_game',{code:bad}),tool('test_game')]},
   {stop:'tool_use',content:[tool('test_game')]},
   {stop:'tool_use',content:[tool('write_game',{code:fixed}),tool('test_game')]},
   {stop:'end_turn',content:[say('Fixed')]},
 ],requests);
 const result=await runApiWish(wish(),{client,test:fakeTest(seen)});
 assert.equal(result.code,fixed);assert.deepEqual(seen,[bad,fixed]);
 assert.match(JSON.stringify(requests[2].messages),/Candidate is unchanged since its previous validation/);
});
test('CLI retry avoids duplicate tests against unchanged candidate and still permits a real repair',async()=>{
 let input:string[]=[];const seen:string[]=[];
 const replies=[bad,bad,fixed].map(c=>'```js\n'+c+'\n```\nReady.');
 const result=await runCliWish(wish(),{test:async(c,o)=>fakeTest(seen)(c.trim(),o),ask:async(_s,i)=>{input.push(i);return replies.shift()!;}});
 assert.equal(result.code.trim(),fixed);assert.deepEqual(seen,[bad,fixed]);
 assert.match(input[2]!,/Candidate is unchanged since its previous validation/);
});

test('a raw validation timeout is retried exactly once against the same source, never accepted without passing evidence',async()=>{
 const requests:any[]=[];
 const client=fakeClient([
   {stop:'tool_use',content:[tool('write_game',{code:fixed}),tool('test_game')]},
   {stop:'tool_use',content:[tool('test_game')]},
   {stop:'tool_use',content:[tool('test_game')]},
 ],requests);
 let tests=0;
 await assert.rejects(runApiWish(wish(),{client,test:async()=>{tests++;return {ok:false,errors:['Game preview validation timed out; the scene may be too heavy or the test host under pressure. No successful validation was observed.']};}}),/could not get that wish working/);
 assert.equal(tests,2);
});

test('complete game API loop repairs blank visual evidence before returning a candidate',async()=>{
  const requests:any[]=[],seen:string[]=[];
  const blank=complete.replace('fixed','bad');
  const client=fakeClient([
    {stop:'tool_use',content:[tool('write_game',{code:blank}),tool('test_game')]},
    {stop:'tool_use',content:[tool('write_game',{code:complete})]},
    {stop:'end_turn',content:[say('Ready')]},
  ],requests);
  const result=await runApiWish(wish({wish:'Create a platformer'}),{client,test:async(candidate,opts)=>{
    assert.equal(opts?.visual,true);
    seen.push(candidate);return completeReport(candidate===blank?'blank':'observed');
  }});
  assert.equal(result.code,complete);assert.deepEqual(seen,[blank,complete]);
  assert.match(JSON.stringify(requests[1].messages),/nearly uniform playable area/);
});
