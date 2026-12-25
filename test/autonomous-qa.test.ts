import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assessQA,readQA,exploratoryChecks,describeAutonomousQA} from '../genie/autonomous-qa.ts';
import type {GameplaySnapshot} from '../genie/gameplay-playtest.ts';
import { assessDuoSync,parsePeer } from '../genie/duo.ts';

const sample=(frame:number,position:[number,number,number]):GameplaySnapshot=>({frame,time:frame/60,position,mode:'top',hud:[],shared:[]});
const contract=(expect:unknown)=>'export const qa = '+JSON.stringify({version:1,probes:[{name:'test route',start:[0,0,0],actions:[{keys:['KeyW','Space'],holdMs:500}],expect}]})+';';
test('strict declarative QA rejects unsafe/unbounded requests; preserves names, optional fields',()=>{
  const parsed=readQA(contract({reach:[0,1,-2],radius:1}))!;
  assert.equal(parsed[0]?.name,'test route');assert.equal(parsed[0]?.actions[0]?.settleMs,0);
  assert.equal(readQA('const qa=42;'),undefined);
  assert.throws(()=>readQA(contract({rise:Infinity})));
  assert.throws(()=>readQA(contract({rise:1}).replace('KeyW','F1')));
  assert.throws(()=>readQA(contract({rise:1}).replace('500','999999')));
  assert.throws(()=>readQA('export const qa = evil();'));
  assert.throws(()=>readQA(contract({wall:{axis:'y',plane:1,range:[-1,1],height:[0,1]}})));
});
test('objective route and jump use trace rather than endpoint; do not teleport or infer impossible paths',()=>{
  const start=sample(1,[0,0,0]);
  const qa=readQA(contract({reach:[0,1,-2],radius:0.25}))![0]!;
  assert.equal(assessQA(qa,start,[sample(5,[0,1,-2]),sample(9,[0,0,-4])]).status,'passed');
  assert.equal(assessQA(qa,start,[sample(5,[0,0,-1]),sample(30,[0,0,-2])]).status,'failed');
  assert.equal(assessQA(qa,sample(1,[10,0,0]),[sample(5,[0,1,-2]),sample(9,[0,1,-2])]).status,'unverified');
  assert.equal(assessQA(qa,start,[sample(2,[0,1,-2])]).status,'unverified');
  assert.equal(assessQA(qa,start,[sample(4,[0,0,-1]),sample(9,[0,0,-2])]).status,'unverified','slow simulation is not proof of unreachable objective');
  const jump=readQA(contract({rise:1.5}))![0]!;
  assert.equal(assessQA(jump,start,[sample(6,[0,2,-1]),sample(18,[0,0,0])]).status,'passed');
  assert.equal(assessQA(jump,start,[sample(6,[0,0,-1]),sample(30,[0,0,-2])]).status,'failed');
});
test('wall crossing is scoped to declared lateral and vertical span; blocked only after real approach',()=>{
  const wall=readQA(contract({wall:{axis:'z',plane:-2,range:[-1,1],height:[0,2]}}))![0]!;
  const start=sample(1,[0,0,0]);
  assert.equal(assessQA(wall,start,[sample(5,[0,0,-1.4]),sample(9,[0,0,-1.5])]).status,'passed');
  assert.equal(assessQA(wall,start,[sample(5,[0,0,-1.4]),sample(9,[0,0,-3])]).status,'failed');
  assert.equal(assessQA(wall,start,[sample(4,[0,0,-1.9]),sample(5,[0,0,-2.01]),sample(9,[0,0,-3])]).status,'failed','crossing tolerance does not erase anchor');
  assert.equal(assessQA(wall,start,[sample(5,[0,0,0]),sample(9,[0,0,0])]).status,'unverified');
  assert.equal(assessQA(wall,start,[sample(5,[2,0,-1]),sample(9,[2,0,-3])]).status,'unverified');
});
test('generic exploration remains advisory and sync requires actual peer observations',()=>{
  assert.ok(exploratoryChecks([sample(1,[0,0,0]),sample(9,[0,0,0])]).every(c=>c.status!=='failed'));
  assert.match(describeAutonomousQA(undefined),/unavailable/);
  assert.equal(parsePeer('{"id":"p0","frame":2,"seen":true,"target":[0,1,2]}')?.id,'p0');
  assert.equal(parsePeer('{"id":"fake","frame":2,"seen":true,"target":[0,1,2]}'),null);
  const relayed=[[0,1,2],[3,4,5]];
  const a=parsePeer('{"id":"p0","frame":2,"seen":true,"target":[3,4,5]}'),b=parsePeer('{"id":"p1","frame":2,"seen":true,"target":[0,1,2]}');
  assert.equal(assessDuoSync([{relayed,peers:[a,b]}]).status,'passed');
  assert.equal(assessDuoSync([{relayed,peers:[a,null]}]).status,'unverified');
  const stale={...a!,target:[7,8,9] as [number,number,number]};
  const repeated=[2,3,4].map(frame=>({relayed,peers:[{...stale,frame},{...b!,frame}]}));
  assert.equal(assessDuoSync(repeated.slice(0,2)).status,'unverified');
  assert.equal(assessDuoSync(repeated).status,'failed');
  assert.equal(assessDuoSync(repeated.map((o,i)=>({...o,relayed:[[i,1,2],[3,4,5]]}))).status,'unverified');
});

test('replica observer instrumentation is opt-in and isolated to the test host',async()=>{
  const {serve,GAME}=await import('../genie/test-game.ts');
  async function get(qa:boolean){
    let body='';const fake={request:()=>({url:()=>GAME+'/engine/client.js'}),fulfill:async(opts:{body:Buffer|string})=>{body=String(opts.body);}};
    await serve(fake as any,'','',reason=>assert.fail(reason),qa);
    return body;
  }
  assert.match(await get(false),/if \(test\) status\.world = world;/);
  const instrumented=await get(true);
  assert.doesNotMatch(instrumented,/if \(test\) status\.world = world;/);
  assert.match(instrumented,/status\.world = world;/);
});
