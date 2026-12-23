import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { captureHandoff, restoreHandoff, markHandoffBaseline, validateHandoff, MAX_HANDOFF_BYTES } from '../engine/handoff.js';

const make = (options: Record<string, unknown>={}) => createWorld({ THREE, headless:true, player:{id:'p',name:'Player'}, ...options });
const ball = world => world.thing('ball',{make:()=>world.kit.ball({at:[0,-1.5]}),carry:true});
const game = rounds => ({
  setup(w) {
    w.shared.settings={rounds,score:0};
    w.me.data={hp:100};
    w.controller.speed=rounds===3?7:12;
    ball(w);
  },
});

test('headless runtime handoff preserves pose, carry, score, camera and custom state, not changed config', () => {
  const old=make(), first=game(3);
  first.setup(old); markHandoffBaseline(old);
  old.me.pos.set(1,0,2); old.me.vel.set(4,0,-2); old.me.yaw=.6; old.me.pitch=-.4; old.me.onGround=true;
  old.me.data.hp=73; old.shared.settings.score=2;
  old.things.get('ball').state.by='p'; old.holding='ball';
  old.camera.position.set(4,3,6); old.camera.quaternion.setFromEuler(new THREE.Euler(-.15,.6,0));
  const transfer=captureHandoff(old,{...first,captureHandoff:()=>({combo:7})});
  const wire=JSON.parse(JSON.stringify(transfer));
  assert.ok(Buffer.byteLength(JSON.stringify(wire))<=MAX_HANDOFF_BYTES);
  const next=make(), second=game(5);
  second.setup(next);markHandoffBaseline(next);
  // Same-host welcome may already have old defaults; revised config still wins.
  next.receive({t:'welcome',id:'p',hostId:'p',players:[],shared:{settings:{rounds:3,score:1}}});
  let custom;
  const report=restoreHandoff(next,{...second,restoreHandoff:(_w,data)=>{custom=data;}},wire);
  assert.deepEqual(next.me.pos.toArray(),[1,0,2]);
  assert.deepEqual(next.me.vel.toArray(),[4,0,-2]);
  assert.equal(next.me.yaw,.6); assert.equal(next.me.pitch,-.4);
  assert.equal(next.me.data.hp,73);
  assert.deepEqual(next.shared.settings,{rounds:5,score:2});
  assert.equal(next.controller.speed,12);
  assert.equal(next.holding,'ball'); assert.equal(next.things.get('ball').state.by,'p');
  assert.equal(next.things.get('ball').object.position.x,1);
  assert.deepEqual(next.camera.position.toArray(),[4,3,6]);
  assert.deepEqual(custom,{combo:7});
  assert.equal(report.things,1); assert.equal(report.shared,true); assert.equal(report.custom,true);
  assert.equal(old.controller.speed,7);
});

test('observed non-host thing state only follows the same host; fresh shared state is not overwritten', () => {
  const init=w=>{ ball(w);markHandoffBaseline(w); };
  const welcome=(w,host,score)=>w.receive({t:'welcome',id:'p',hostId:host,players:[{id:host,name:'Host'}],shared:{score}});
  const old=make({transport:()=>{},isHost:false}); init(old); welcome(old,'h',7);
  const state={...old.things.get('ball').state,x:2,z:3,by:'p'};
  old.receive({t:'event',name:'#things',from:'h',data:[['ball',state]]});
  old.holding='ball';
  const wire=captureHandoff(old,{});
  assert.equal(wire.shared,undefined);
  const candidate=make({transport:()=>{},isHost:false});init(candidate);welcome(candidate,'h',9);
  assert.equal(restoreHandoff(candidate,{},wire).things,1);
  assert.equal(candidate.shared.score,9);
  assert.equal(candidate.things.get('ball').state.by,'p');
  assert.equal(candidate.holding,'ball');
  const changed=make({transport:()=>{},isHost:false});init(changed);welcome(changed,'h2',10);
  assert.equal(restoreHandoff(changed,{},wire).things,0);
  assert.equal(changed.holding,null);assert.equal(changed.shared.score,10);
});

test('setup baseline and unsafe geometry preserve only compatible thing and player data', () => {
  const a=make();ball(a);markHandoffBaseline(a);
  a.me.pos.set(3,0,1);a.things.get('ball').state.x=3;
  const saved=captureHandoff(a,{});
  const b=make();
  b.ground(2);
  b.me.pos.set(0,2,0);
  b.thing('ball',{make:()=>b.kit.ball({at:[5,0]}),carry:true});
  markHandoffBaseline(b);
  const report=restoreHandoff(b,{},saved);
  assert.equal(report.player,false);assert.equal(report.things,0);
  assert.deepEqual(b.me.pos.toArray(),[0,2,0]);
  assert.equal(b.things.get('ball').state.x,5);
});

test('free skate/surf ride and drive momentum migrate through runtime API without copying speed settings', () => {
  for(const ride of ['skateboard','surfboard']) {
    const before=make();markHandoffBaseline(before);
    before.ride(ride,{color:0x35aabb});before.me.data.drive=7;
    before.me.pos.set(2,0,1);before.me.vel.set(3,0,-5);
    const handoff=captureHandoff(before,{});
    const after=make();after.controller.speed=15;markHandoffBaseline(after);
    restoreHandoff(after,{},handoff);
    assert.equal(after.riding,ride);assert.deepEqual(after.me.ride,[ride,0x35aabb]);
    assert.equal(after.me.data.drive,7);assert.deepEqual(after.me.vel.toArray(),[3,0,-5]);
    assert.equal(after.controller.speed,15);
    const incompatible=make();incompatible.controller.mode='top';markHandoffBaseline(incompatible);
    restoreHandoff(incompatible,{},handoff);
    assert.equal(incompatible.riding,null);assert.equal(incompatible.controller.mode,'top');
    assert.equal(incompatible.me.data.drive,undefined);
  }
});

test('clock is opt-in; local save is silently refreshed, custom hook sees it', () => {
  const a=make();markHandoffBaseline(a);
  a.time=5;a.frame=100;a.save.set({coins:4});
  const wire=captureHandoff(a,{handoffClock:true,captureHandoff:()=>({level:2})});
  let sent=0;
  const b=make({onSave:()=>{sent++;},player:{id:'p',name:'Player',save:{coins:1}}});
  b.save.set({coins:2});markHandoffBaseline(b);
  restoreHandoff(b,{restoreHandoff:w=>assert.deepEqual(w.save.get(),{coins:4})},wire);
  assert.equal(b.time,0);assert.equal(b.frame,0);
  assert.equal(sent,1);assert.deepEqual(b.save.get(),{coins:4});
  const c=make();markHandoffBaseline(c);restoreHandoff(c,{handoffClock:true},wire);
  assert.equal(c.time,5);assert.equal(c.frame,100);
  a.save.set({coins:7,apiKey:'dummy-not-a-real-credential'});
  const safe=captureHandoff(a,{});
  assert.equal(safe.save,undefined);assert.ok(safe.warnings?.some(w=>/save/i.test(w)));
  assert.ok(!JSON.stringify(safe).includes('dummy-not-a-real-credential'));
});

test('hidden setup messages, keeps and award deduplication cannot leak on activation', () => {
  const sent=[],awards=[];
  const w=make({transport:m=>sent.push(m),isHost:true,onAward:(id,title)=>awards.push([id,title])});
  for(let i=0;i<8;i++)w.send('setup',{i});
  w.keep({staged:true});w.award('first','First');
  sent.length=0;awards.length=0;
  w.resetHandoffReplication();
  w.step({},.05);w.step({},.05);
  assert.ok(!sent.some(m=>m.name==='setup'||m.t==='keep'));
  w.award('first','First');assert.equal(awards.length,1);
});

test('bounded handoff validator rejects malformed values and incompatible hooks do not run unsafe async work', () => {
  const w=make();markHandoffBaseline(w);
  const wire=captureHandoff(w,{});
  for(const bad of [
    {...wire,version:2}, {...wire,me:{...wire.me,pos:[NaN,0,0]}},
    {...wire,camera:{...wire.camera,quaternion:[0,0,0,0]}},
    {...wire,shared:{x:'a'.repeat(MAX_HANDOFF_BYTES)}},
    {...wire,me:{...wire.me,data:JSON.parse('{"__proto__":{"bad":true}}')}},
    {...wire,authority:{isHost:false,hostId:'h',playerId:'p'},shared:{score:1}},
    {...wire,save:{privateKey:'not-a-real-key'}},
  ]) assert.throws(()=>validateHandoff(bad));
  let called=false;
  const getter={...wire,get custom(){called=true;return null;}};
  assert.throws(()=>validateHandoff(getter));assert.equal(called,false);
  const captured=captureHandoff(w,{captureHandoff:()=>new THREE.Vector3()});
  assert.equal(captured.custom,undefined);
  const custom=captureHandoff(w,{captureHandoff:()=>({ok:true})});
  assert.throws(()=>restoreHandoff(make(),{restoreHandoff(){throw new Error('version mismatch');}},custom),/version mismatch/);
  assert.throws(()=>restoreHandoff(make(),{async restoreHandoff(){}},custom),/synchronous/);
});
