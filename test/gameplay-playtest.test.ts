import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { checkStep, describeGameplay, GAMEPLAY_PROBE, parseGameplaySnapshot, readPlaytest, summarizeGameplay } from '../genie/gameplay-playtest.ts';
import type { GameplaySnapshot } from '../genie/gameplay-playtest.ts';
import { testGame } from '../genie/test-game.ts';
const contract = (steps: object[]) => 'export const playtest = ' + JSON.stringify({version:1,steps}) + ';';
const step = {name:'Collect',key:'KeyE',expect:{shared:'score',equals:1}};
const snapshot=(frame:number,score:number):GameplaySnapshot=>({frame,time:frame/60,position:[0,0,0],mode:'none',hud:[['score','Score: '+score]],shared:[['score',score]]});
test('declarative contracts are data only, bounded and distinguish absent/invalid', async () => {
  assert.equal(readPlaytest('// export const playtest = { x: 2 };\nexport default {};'),undefined);
  assert.equal(readPlaytest('const s = `export const playtest = { x: 2 };`;\nexport default {};'),undefined);
  assert.equal(readPlaytest(contract([step]))?.[0].key,'KeyE');
  for(const bad of [
    'export const playtest = factory();',
    'export const playtest = { version: 2, steps: [] };',
    contract([{...step,key:'F12'}]),
    contract([{...step,holdMs:20000}]),
    contract([{...step,expect:{shared:'__proto__',equals:1}}]),
    contract([{...step,expect:{shared:'score',equals:1,changed:true}}]),
    contract(Array(5).fill(step)),
    contract([{...step,click:[1,1]}]),
    contract([{...step,click:[2,2],key:undefined}]),
  ]) assert.throws(()=>readPlaytest(bad));
  assert.equal((await testGame('export const playtest = bad;')).ok,false,'invalid contract does not reach Chrome');
});
test('observable checks reject already achieved goals and do not turn absence into success', () => {
  const parsed=readPlaytest(contract([step]))![0]!;
  assert.equal(checkStep(parsed,snapshot(1,0),snapshot(2,1)).status,'passed');
  assert.equal(checkStep(parsed,snapshot(1,1),snapshot(2,1)).status,'failed');
  assert.equal(checkStep(parsed,snapshot(1,0),snapshot(2,0)).status,'failed');
  assert.equal(checkStep(parsed,snapshot(1,0),snapshot(1,1)).status,'unverified');
  assert.equal(checkStep(parsed,null,snapshot(2,1)).status,'unverified');
  const changed=readPlaytest(contract([{name:'HUD',key:'KeyE',expect:{hud:'score',changed:true}}]))![0]!;
  assert.equal(checkStep(changed,snapshot(1,0),snapshot(2,1)).status,'passed');
  const passive=readPlaytest(contract([{name:'Started',expect:{hud:'score',contains:'Score: 0'}}]))![0]!;
  assert.equal(checkStep(passive,snapshot(1,0),snapshot(2,0)).status,'passed');
});
test('snapshot report states its limitations; malformed and oversized response rejected', () => {
  assert.ok(parseGameplaySnapshot(JSON.stringify(snapshot(1,0))));
  assert.equal(parseGameplaySnapshot('x'.repeat(25001)), null);
  assert.equal(parseGameplaySnapshot(JSON.stringify({...snapshot(1,0),position:['0',0,1]})),null);
  const r=summarizeGameplay([snapshot(1,0),snapshot(2,0)]);
  assert.equal(r.contract,false);
  assert.match(describeGameplay(r),/UNVERIFIED Objective completion/);
  assert.match(describeGameplay(r),/not a visual quality/);
  assert.match(describeGameplay(undefined),/unavailable/);
});

test('browser probe serializes bounded primitives and preserves explicitly requested fields', () => {
  const context=vm.createContext({});
  vm.runInContext(`window=globalThis; let called=0;
    const shared=Object.fromEntries(Array.from({length:50},(_,i)=>['decoy'+i,i]));
    shared.score=1; shared.payload={toJSON(){called++;throw Error('do not invoke')}};
    Object.defineProperty(shared,'getter',{enumerable:true,get(){called++;throw Error('do not invoke')}});
    const hud=new Map(Array.from({length:40},(_,i)=>['text'+i,{type:'text',text:'x'.repeat(10000)}]));
    hud.set('score',{type:'text',text:'Score: 1'});
    window.__genie={world:{frame:3,time:.5,me:{pos:{x:0,y:0,z:4}},controller:{mode:'top'},hud:{items:hud},shared}};
  `,context);
  vm.runInContext(GAMEPLAY_PROBE,context);
  const raw=vm.runInContext(`__gameplayProbe({shared:['score','payload','getter'],hud:['score']})`,context);
  const s=parseGameplaySnapshot(raw)!;
  assert.ok(s);
  assert.deepEqual(s.shared[0],['score',1]);
  assert.deepEqual(s.hud[0],['score','Score: 1']);
  assert.ok(s.hud.length<=16 && s.shared.length<=16);
  assert.ok(s.hud.every(([,v])=>String(v).length<=200));
  assert.equal(vm.runInContext('called',context),0);
});

test('visual UI observations use explicit published fields without invoking UI methods',()=>{
 const c=vm.createContext({});
 vm.runInContext(`window=globalThis; let called=0;window.__genie={world:{frame:1,time:1,controller:{mode:'none'},shared:{},ui:{fields:new Map([['ui:objective',{type:'text',text:'Reach the beacon'}],['ui:stat:0',{type:'text',text:'Beacons: 1/3'}]]),read(){called++;throw Error('not invoked')}}}}`,c);
 vm.runInContext(GAMEPLAY_PROBE,c);
 const result=parseGameplaySnapshot(vm.runInContext(`__gameplayProbe({shared:[],hud:['ui:objective','ui:stat:0']})`,c))!;
 assert.deepEqual(result.hud,[['ui:objective','Reach the beacon'],['ui:stat:0','Beacons: 1/3']]);
 assert.equal(vm.runInContext('called',c),0);
});
