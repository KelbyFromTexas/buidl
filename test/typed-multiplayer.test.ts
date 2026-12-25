import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { WebSocket } from 'ws';
import { createRooms } from '../server/rooms.ts';
import { createGame, publish } from '../server/store.ts';
import { compileFields, typedState, typedSnapshot, typedDelta, applyTypedEntry, createTypedRelay } from '../engine/typed-fields.js';
import { roomObservation, parseRoomObservation } from '../engine/room-observation.js';
import { createWorld, step } from '../engine/runtime.js';
import { captureHandoff, restoreHandoff, markHandoffBaseline } from '../engine/handoff.js';

const fieldSpec={hp:{type:'integer',min:0,max:100},loc:'vec3',label:{type:'string',maxLength:64},on:'boolean',charge:'number'};
const compiled=compileFields(fieldSpec)!;
const base={hp:100,loc:[0,1,2],label:'A typed, synchronized and bounded door',on:false,charge:0};
const epoch='generation-1';
const copy=(v:any)=>JSON.parse(JSON.stringify(v));

test('typed declarations enforce ranges, types and prototype safety; vectors are immutable',()=>{
  assert.ok(!compileFields({x:'integer'}));
  assert.ok(!compileFields(JSON.parse('{"__proto__":"number"}')));
  assert.ok(!compileFields({hp:{type:'integer',min:1.5}}));
  assert.ok(!compileFields({bad:{type:'string',maxLength:null}}));
  assert.ok(!compileFields({bad:{type:'number',min:null}}));
  assert.throws(()=>typedState(compiled,{hp:101}));
  const state=typedState(compiled,base);
  for(const bad of [-1,101,NaN,Infinity,'3',1.1]) assert.throws(()=>{state.hp=bad;});
  assert.throws(()=>{state.nonexistent=1;});
  assert.throws(()=>{state.loc=[0,1,NaN];});
  assert.throws(()=>{state.loc[0]=9;});
  assert.throws(()=>{state.label='x'.repeat(65);});
  assert.throws(()=>Object.defineProperty(state,'escape',{value:1}));
  assert.equal(state.hp,100);
  state.loc=[3,4,5];delete state.label;state.hp=3;
  assert.deepEqual(state.loc,[3,4,5]);assert.equal(state.label,undefined);assert.equal(state.hp,3);
});

test('full/delta format is compact, deletion-aware, gap-safe, and refuses unknown schema and values',()=>{
  const snap=typedSnapshot('door',compiled,base,1,epoch);
  let prev=applyTypedEntry(copy(snap),null,compiled)!;
  const next={...base,hp:99};delete (next as any).charge;
  const delta=typedDelta('door',prev.state,next,2,epoch);
  assert.deepEqual((delta[2] as any).set,{hp:99});assert.deepEqual((delta[2] as any).unset,['charge']);
  assert.ok(JSON.stringify(delta).length<JSON.stringify(snap).length/3);
  let state=applyTypedEntry(copy(delta),prev,compiled)!;
  assert.equal(state.state.hp,99);assert.equal(state.state.charge,undefined);
  assert.equal(applyTypedEntry(copy(delta),state,compiled),null,'duplicate patch');
  assert.equal(applyTypedEntry(typedDelta('door',state.state,base,4,epoch),state,compiled),null,'revision gap');
  assert.equal(applyTypedEntry(typedSnapshot('door',compiled,{hp:1000},4,epoch),state,compiled),null,'malformed full');
  assert.equal(applyTypedEntry(typedSnapshot('door',compileFields({bad:'boolean'})!,{bad:true},4,epoch),state,compiled),null,'schema mismatch');
  assert.equal(applyTypedEntry(typedSnapshot('door',compiled,{hp:8},2,epoch),state,compiled),null,'same revision rewrite');
  assert.equal(applyTypedEntry(typedDelta('door',state.state,{hp:80,extra:true},3,epoch),state,compiled),null);
  assert.equal(applyTypedEntry(typedSnapshot('door',compiled,{hp:8},5,epoch),state,compiled)!.state.hp,8,'full repairs gap');
  const newHost=applyTypedEntry(typedSnapshot('door',compiled,{hp:7},1,'generation-2'),state,compiled)!;
  assert.equal(newHost.state.hp,7,'new engine epoch may restart revision sequence');
});

test('room-side relay never relays a patch without validated baseline, targeted snapshots cannot advance it, cache bounded',()=>{
  const relay=createTypedRelay();
  assert.deepEqual(relay.filter([typedDelta('door',base,{...base,hp:99},2,epoch)]),[]);
  assert.equal(relay.filter([typedSnapshot('door',compiled,base,1,epoch)]).length,1);
  assert.equal(relay.filter([typedSnapshot('door',compiled,{...base,hp:98},3,epoch)],{targeted:true}).length,1);
  assert.equal(relay.filter([typedDelta('door',base,{...base,hp:99},2,epoch)]).length,1);
  assert.equal(relay.filter([['door',{hp:999}]]).length,0,'typed entity cannot downgrade');
  assert.equal(relay.filter([['legacy',{hp:999}]]).length,1,'legacy preserved');
  for(let i=0;i<300;i++)relay.filter([typedSnapshot('door'+i,compiled,{hp:9},1,epoch)]);
  assert.equal(relay.size,256);
  relay.reset();assert.equal(relay.size,0);
});

test('actual engine replicates typed deltas, repairs missing frames and supports late registration',()=>{
  const wire:any[]=[];const errors:string[]=[];
  const a:any=createWorld({THREE,headless:true,transport:(m:any)=>wire.push(copy(m)),onError:(e:Error)=>errors.push(e.message)});
  const b:any=createWorld({THREE,headless:true,transport:()=>{},onError:(e:Error)=>errors.push(e.message)});
  const ids={a:'111111111111',b:'222222222222'};
  a.receive({t:'welcome',id:ids.a,hostId:ids.a,players:[],shared:{}});
  b.receive({t:'welcome',id:ids.b,hostId:ids.a,players:[{id:ids.a}],shared:{}});
  const entity=a.thing('door',{fields:fieldSpec,state:base});
  const tick=(seconds:number,deliver=true)=>{
    const entries:any[]=[];
    for(let i=0;i<Math.ceil(seconds*60);i++) {
      step(a,{},1/60);step(b,{},1/60);
      for(const m of wire.splice(0)) { if(m.name==='#things') entries.push(...m.data); if(deliver)b.receive({...m,from:ids.a}); }
    }
    return entries;
  };
  const first=tick(0.2);assert.ok(first.some(e=>e[2]?.schema));
  const late=b.thing('door',{fields:fieldSpec,state:{...base,hp:2}});
  assert.equal(late.state.hp,100,'pending snapshot restored');
  entity.state.hp=97;
  const delta=tick(.15);assert.ok(delta.some(e=>e[2]?.set?.hp===97&&Object.keys(e[2].set).length===1));
  assert.equal(late.state.hp,97);
  entity.state.hp=95;tick(.15,false);
  entity.state.hp=93;tick(.15);assert.equal(late.state.hp,97,'gap ignored');
  tick(1.4);assert.equal(late.state.hp,93,'periodic full repair');
  delete entity.state.label;tick(.15);assert.equal(late.state.label,undefined);
  b.receive({t:'event',name:'#things',from:'333333333333',data:[typedSnapshot('door',compiled,{hp:1},1,'forged')]});
  assert.equal(late.state.hp,93);
  assert.deepEqual(errors,[]);
});

test('Studio handoff preserves compatible typed state without copying changed field schema',()=>{
  const make=(fields:any)=>{const w:any=createWorld({THREE,headless:true,player:{id:'p',name:'Player'}});w.thing('door',{fields,state:{hp:10}});markHandoffBaseline(w);return w;};
  const old=make(fieldSpec);old.thing('door').state.hp=55;
  const wire=captureHandoff(old,{});
  const same=make(fieldSpec);assert.equal(restoreHandoff(same,{},wire).things,1);assert.equal(same.thing('door').state.hp,55);
  const changed=make({...fieldSpec,hp:{type:'integer',min:0,max:40}});
  assert.equal(restoreHandoff(changed,{},wire).things,0);assert.equal(changed.thing('door').state.hp,10);
});

test('room participation is server timing only and does not imply verified gameplay or value',()=>{
  const id='111111111111';
  const below=roomObservation({id,joinedAt:10,now:30009,players:2});assert.equal(below.participation,false);
  const passed=roomObservation({id,joinedAt:10,now:30010,players:2});
  assert.deepEqual(parseRoomObservation(passed,id),{connectedMs:30000,players:2,participation:true});
  assert.equal(parseRoomObservation({...passed,connectedMs:2},id),null);
  assert.equal(parseRoomObservation({...passed,score:99},id),null);
  assert.equal(parseRoomObservation(passed,'222222222222'),null);
});

test('actual WebSocket server rejects guest and spoofed updates, validates schemas, and reports connection facts', {timeout:10000},async t=>{
  const prev=process.env.DATA_DIR, dir=await mkdtemp(path.join(tmpdir(),'pump-typed-room-'));process.env.DATA_DIR=dir;
  const game=await createGame({ownerId:'owner',title:'Typed test',template:'blank'});await publish(game.id);
  const rooms=createRooms({allowedOrigins:new Set(),checkDraftKey:()=>false,mayPlay:async()=>true});
  const server=createServer();server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head));
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const url=`ws://127.0.0.1:${(server.address() as any).port}/ws?g=${game.id}&v=live`;
  const sockets:WebSocket[]=[];
  t.after(async()=>{for(const s of sockets)s.terminate();rooms.close();await new Promise<void>(r=>server.close(()=>r()));if(prev===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prev;await rm(dir,{recursive:true,force:true});});
  async function join(){
    const ws=new WebSocket(url);sockets.push(ws);const msgs:any[]=[];ws.on('message',raw=>msgs.push(JSON.parse(String(raw))));
    await once(ws,'open');const send=(m:any)=>ws.send(JSON.stringify(m));send({t:'hello',name:'Player'});
    const next=async(t:string)=>{for(let i=0;i<150;i++){const n=msgs.findIndex(m=>m.t===t);if(n>=0)return msgs.splice(n,1)[0];await new Promise(r=>setTimeout(r,10));}throw Error('No '+t);};
    const welcome=await next('welcome');return {ws,msgs,send,next,welcome};
  }
  const a=await join(),b=await join();await a.next('join');
  const sendThings=(p:any,data:any)=>p.send({t:'event',name:'#things',data});
  sendThings(b,[typedSnapshot('door',compiled,{hp:1},1,'evil')]);
  sendThings(a,[typedSnapshot('door',compiled,base,1,epoch)]);
  const initial=await b.next('event');assert.equal(initial.from,a.welcome.id);assert.equal(initial.data[0][1].hp,100);
  a.send({t:'room-observe',id:b.welcome.id,connectedMs:Infinity}); // invalid, cannot forge
  a.send({t:'room-observe'});
  const observation=await a.next('room-observation');assert.ok(observation.connectedMs>=0&&observation.connectedMs<30000);assert.equal(observation.id,a.welcome.id);assert.equal(observation.players,2);assert.equal(observation.participation,false);
  b.send({t:'event',name:'room-observation',data:{participation:true,id:a.welcome.id}});
  sendThings(a,[typedDelta('door',base,{...base,hp:-1},2,epoch)]);
  sendThings(a,[typedDelta('door',base,{...base,hp:99},2,epoch)]);
  const valid=await b.next('event');assert.equal(valid.data[0][2].set.hp,99);
  assert.equal(a.msgs.some(m=>m.t==='event'),false);
  const c=await join();await a.next('join');await b.next('join');
  a.send({t:'event',name:'#things',to:c.welcome.id,data:[typedSnapshot('door',compiled,{...base,hp:99},2,epoch)]});
  assert.equal((await c.next('event')).data[0][1].hp,99);
  a.ws.close();await b.next('host');
  sendThings(b,[typedSnapshot('door',compiled,{hp:98},1,'new-host')]);
  const migrated=await c.next('event');assert.equal(migrated.from,b.welcome.id);assert.equal(migrated.data[0][1].hp,98);
});
