import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createWorld,step} from '../engine/runtime.js';
import {compileFields,typedSnapshot} from '../engine/typed-fields.js';

const create=(opts:any={})=>createWorld({THREE,headless:true,...opts}) as any;
const run=(w:any,t:number)=>{for(let i=0;i<Math.round(t*20);i++)step(w,{},.05);};
function town(w:any,opts:any={}){
  const s=w.ai.society({id:'town',minutesPerSecond:20,startMinute:0,...opts});
  s.add({id:'smith',name:'Smith',faction:'guild',at:[0,0,0],balance:20,stock:{ore:0},needs:[{item:'ore',minimum:3,price:2}],routine:[{at:0,kind:'idle',to:[0,0,0]},{at:60,kind:'work',to:[2,0,0],item:'ore',quantity:1},{at:240,kind:'rest',to:[0,0,0]}]});
  s.add({id:'miner',name:'Miner',faction:'miners',at:[1,0,0],balance:5,stock:{ore:10},routine:[{at:0,kind:'idle',to:[1,0,0]}]});
  return s;
}
test('bounded long-term memory, faction relationships, emotions and real NPC restock economy',()=>{
  const w=create(),s=town(w);run(w,.1);
  const q=s.get('smith').quest;assert.equal(q.kind,'restock');assert.equal(q.quantity,3);
  const totalMoney=s.get('smith').balance+s.get('miner').balance;
  assert.equal(s.fulfill('smith',q.id,'miner'),true);
  assert.equal(s.fulfill('smith',q.id,'miner'),false,'cannot fulfill twice');
  assert.equal(s.get('smith').stock.ore,3);assert.equal(s.get('miner').stock.ore,7);
  assert.equal(s.get('smith').balance+s.get('miner').balance,totalMoney);
  assert.equal(s.get('smith').quest,null);
  assert.equal(s.trade('smith','miner','ore',100,10),false,'no overdraft or stock mint');
  for(let i=0;i<15;i++)assert.equal(s.remember('smith','help','miner'),true);
  assert.equal(s.get('smith').memories.length,7);assert.equal(s.get('smith').emotion,'happy');
  assert.equal(s.relationship('smith','miner',20),true);assert.ok(s.get('smith').relationships.miner>0);
  assert.equal(s.reputation('smith','miners',-25),true);assert.equal(s.get('smith').reputation.miners,-24);
  assert.equal(s.remember('smith','password','miner'),false);assert.equal(s.remember('smith','met','account'),false);
  assert.equal(s.relationship('smith','constructor',100),false);assert.equal(s.reputation('smith','fake',100),false);
  assert.equal(s.joinFaction('smith','miners'),true);assert.equal(s.get('smith').faction,'miners');
  assert.equal(s.joinFaction('smith','missing'),false);
  assert.equal(s.relationship('smith','miner',-100),true);assert.equal(s.trade('smith','miner','ore',1,1),false,'hostile relationships affect trade');
  run(w,8);assert.equal(s.get('smith').activity,'work'); assert.ok(s.get('smith').position[0]>1.3);
  assert.equal(s.get('smith').stock.ore,4,'scheduled work runs once when arriving');
  run(w,3);assert.equal(s.get('smith').stock.ore,4,'not each frame');
  run(w,4);assert.equal(s.get('smith').activity,'rest');
  assert.ok(s.get('smith').position[0]<.7);assert.equal(s.get('smith').memories[0].kind,'rest');
  assert.equal(w.players.size,0);assert.equal(w.things.get('npc-society:town:smith').object.userData.label,'NPC · Smith');
});
test('snapshot restore is exact, transactional, host-only, layout-pinned and persists via explicit world save',()=>{
  const w=create(),a=town(w);run(w,8);a.relationship('smith','miner',35);a.reputation('miner','guild',90);a.joinFaction('smith','miners');
  const snapshot=a.snapshot();snapshot.actors[0][1].stock='[["ore",9999]]';const before=a.snapshot();
  assert.equal(a.restore(snapshot),false);assert.deepEqual(a.snapshot(),before);
  const forged=structuredClone(before);forged.actors[0][1].m0='[0,"met","account-private"]';assert.equal(a.restore(forged),false);
  const invalid=structuredClone(before);invalid.layout='wrong';assert.equal(a.restore(invalid),false);
  const good=structuredClone(before);w.save.set({town:good});const restored=create({player:{id:'local',save:w.save.get()}});
  const b=town(restored);assert.equal(b.restore(restored.save.get().town),true);
  assert.deepEqual(b.snapshot(),good);
  const changed=create();const c=town(changed,{startMinute:20});assert.equal(c.restore(good),true);
  c.dispose();assert.equal(changed.things.size,0);
  assert.equal(b.get('smith').relationships.miner,35);assert.equal(b.get('smith').faction,'miners');
  const guest=create({transport:()=>{},isHost:false}),g=town(guest);assert.equal(g.restore(good),false);assert.equal(g.remember('smith','help','miner'),false);assert.equal(g.reputation('smith','miners',20),false);
});
test('typed NPC projection propagates host memory and routine; guest cannot mutate society, promoted host continues',()=>{
  const wire:any[]=[],issues:string[]=[];
  const h=create({transport:(m:any)=>wire.push(JSON.parse(JSON.stringify(m))),onError:(e:Error)=>issues.push(e.message)}),g=create({transport:()=>{},onError:(e:Error)=>issues.push(e.message)});
  const hostid='111111111111',guestid='222222222222';h.receive({t:'welcome',id:hostid,hostId:hostid,players:[],shared:{}});
  g.receive({t:'welcome',id:guestid,hostId:hostid,players:[{id:hostid}],shared:{}});
  const a=town(h),b=town(g);
  const tick=(seconds:number)=>{for(let i=0;i<Math.round(seconds*20);i++){step(h,{},.05);step(g,{},.05);for(const m of wire.splice(0))g.receive({...m,from:hostid});}};
  tick(.5);const q=a.get('smith').quest;assert.ok(q);assert.equal(b.fulfill('smith',q.id,'miner'),false);
  a.fulfill('smith',q.id,'miner');a.remember('smith','help','miner');tick(2);
  assert.deepEqual(b.get('smith').stock,a.get('smith').stock);
  assert.deepEqual(b.get('smith').memories,a.get('smith').memories);
  assert.equal(b.get('smith').balance,14);
  // Check worst real entity's typed snapshot remains within established 2KB wire envelope.
  const thing=h.things.get('npc-society:town:smith');
  assert.ok(JSON.stringify(typedSnapshot(thing.id,compileFields(thing.spec.fields)!,thing.state,1,'epoch')).length<1700);
  g.receive({t:'host',hostId:guestid});assert.ok(b.remember('smith','help','miner'));const m=b.minute;run(g,1);assert.ok(b.minute>m);
  assert.deepEqual(issues,[]);
});
test('NPC route avoids registered invisible solids, rejects invalid definitions, and enforces caps',()=>{
  const w=create();const wall=new THREE.Mesh(new THREE.BoxGeometry(1,3,3));wall.position.set(1.5,1.5,0);wall.visible=false;w.addSolid(wall);
  const s=w.ai.society({id:'town',minutesPerSecond:1,startMinute:480});s.add({id:'guide',name:'Guide',faction:'guild',at:[0,0,0],routine:[{at:0,kind:'idle',to:[3,0,0]}]});
  let crossed=false;
  for(let i=0;i<300;i++){step(w,{},.05);let [x,_,z]=s.get('guide').position;if(x>.55&&x<2.45&&Math.abs(z)<1.94)crossed=true;}
  assert.equal(crossed,false);assert.ok(s.get('guide').position[0]>2.3);
  assert.throws(()=>s.add({id:'guide',name:'Duplicate',faction:'guild',at:[0,0,0]}),/Duplicate/);
  assert.throws(()=>s.add({id:'bad',name:'Bad',faction:'guild',at:[0,0,0],stock:{ore:99999}}),/stock/);
  for(let i=0;i<7;i++)s.add({id:'npc'+i,name:'NPC',faction:'guild',at:[0,0,0],visual:false});
  assert.throws(()=>s.add({id:'max',name:'Too many',faction:'guild',at:[0,0,0]}),/limit/);
  const snapshot=s.snapshot();assert.ok(JSON.stringify(snapshot).length<16*1024);
  w.disposeVisualExtensions();assert.equal(w.things.size,0);
});

test('game-owned supplier actor connects validated fictional pickups and position to a quest without impersonating a player',()=>{
  const w=create(),s=town(w);s.add({id:'visitor',name:'Traveler inventory',faction:'miners',at:[0,10,0],stock:{ore:0},visual:false,manual:true});
  run(w,.1); const quest=s.get('smith').quest;
  assert.equal(s.stockDelta('visitor','ore',3),true);
  assert.equal(s.fulfill('smith',quest.id,'visitor'),false,'not within three world units on another floor');
  assert.equal(s.setPosition('visitor',[0,0,0]),true);
  assert.equal(s.setPosition('smith',[0,10,0]),false,'cannot teleport an autonomous avatar');
  assert.equal(s.fulfill('smith',quest.id,'visitor'),true);
  assert.equal(s.get('visitor').stock.ore,0);
  assert.equal(s.get('visitor').activity,'manual');
  assert.equal(s.stockDelta('visitor','unknown',5),false);
  assert.equal(s.stockDelta('visitor','ore',1000),false);
  assert.equal(s.setPosition('visitor',[4,0,4]),true);run(w,2);
  assert.deepEqual(s.get('visitor').position,[4,0,4]);
  assert.equal(w.things.get('npc-society:town:visitor').object,null);assert.equal(w.players.size,0);
});

test('malformed previous-host projection cannot crash a promoted host; explicit validated restore recovers it',()=>{
  const issues:string[]=[],w=create({transport:()=>{},onError:(e:Error)=>issues.push(e.message)}),s=town(w);
  const clean=create(),origin=town(clean);run(clean,1);const save=origin.snapshot();
  const hostid='111111111111',guestid='222222222222';w.receive({t:'welcome',id:guestid,hostId:hostid,players:[{id:hostid}],shared:{}});
  const clock=w.things.get('npc-society:town:clock');
  w.receive({t:'event',name:'#things',from:hostid,data:[typedSnapshot(clock.id,compileFields(clock.spec.fields)!,{fraction:0},1,'bad-clock')]});
  assert.equal(s.get('smith'),null);w.receive({t:'host',hostId:guestid});run(w,.5);
  assert.deepEqual(issues,[]);assert.equal(s.remember('smith','help','miner'),false);
  assert.equal(s.restore(save),true);run(w,.5);assert.ok(s.minute>save.minute);assert.deepEqual(issues,[]);
});
