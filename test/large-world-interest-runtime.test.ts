import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { captureHandoff, restoreHandoff, markHandoffBaseline } from '../engine/handoff.js';

const west=[-25_440.12,0,25_440.01] as const;
const east=[25_440.77,0,-25_440.09] as const;
const emptyGame={};
function make(id:string,wire:any[]) {
  const w=createWorld({THREE,headless:true,player:{id,name:id},transport:(m:any)=>wire.push(m)});
  w.controller.mode='none';w.controller.speed=0;w.ground(()=>0);
  w.interest.configure({enabled:true,avatarDistance:300,thingDistance:250});
  return w;
}
function decoration(w:any) {
  let draws=0;
  const thing=w.thing('decoration-east',{
    interest:'decorative',make:()=>new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial()),
    state:{x:east[0],y:1,z:east[2],ticks:0},
    update(t:any){t.state.ticks++;},
    draw(t:any){draws++; t.object.visible = true;}, // callback cannot defeat local interest
  });
  return {thing,draws:()=>draws};
}
function welcome(w:any,id:string,host:string,peer:string,peerPose:readonly number[],shared:any={quest:'live'}) {
  w.receive({t:'welcome',id,hostId:host,players:[{id:peer,name:peer,state:{p:[...peerPose],y:0}}],shared});
}
test('runtime local culling never stops host update, draw callback, replication or far player custom events; absolute handoff retains compatible state',()=>{
  const wire:any[]=[];
  const host=make('h',wire);host.me.pos.set(...west);
  const {thing,draws}=decoration(host);
  markHandoffBaseline(host);
  welcome(host,'h','h','g',east);
  const avatar=host.avatar('g');
  let globalEvent=null;host.on('global-quest',(data:any)=>{globalEvent=data;});
  host.receive({t:'event',name:'global-quest',from:'g',data:{position:east}});
  assert.deepEqual(globalEvent,{position:east});
  host.step(emptyGame,.05);
  assert.equal(host.isHost,true);assert.equal(host.players.size,1);
  assert.equal(avatar.visible,false);assert.equal(thing.object.visible,false);
  assert.equal(thing.state.ticks,1);assert.equal(draws(),1);
  assert.deepEqual(host.players.get('g').pos.toArray(),east);
  assert.deepEqual(wire.find(m=>m.t==='state')?.s.p,west);
  const things=wire.find(m=>m.t==='event'&&m.name==='#things');
  assert.ok(things);assert.equal(things.data.find((e:any)=>e[0]==='decoration-east')[1].ticks,1);

  // A different host-owned copy about 72km away consumes the same wire data,
  // yet its personal visibility is local and does not grant authority.
  const guest=make('g',[]);guest.me.pos.set(...east);welcome(guest,'g','h','h',west);
  const gd=decoration(guest),guestHost=guest.avatar('h');
  guest.receive({...things,from:'h'}); guest.step(emptyGame,.05);
  assert.equal(guest.isHost,false);assert.equal(gd.thing.state.ticks,1);assert.equal(gd.draws(),1);
  assert.equal(gd.thing.object.visible,true);assert.equal(guestHost.visible,false);

  // Teleport changes only presentation and retains original objects/data.
  host.me.pos.set(east[0]-5,0,east[2]);host.step(emptyGame,.05);
  assert.equal(thing.object.visible,true);assert.equal(avatar.visible,true);
  assert.equal(thing.state.ticks,2);
  host.me.pos.set(...west);host.step(emptyGame,.05);
  assert.equal(thing.object.visible,false);assert.equal(avatar.visible,false);
  const snapshot=captureHandoff(host,{});
  assert.deepEqual(snapshot.me.pos,west);
  assert.equal(snapshot.things.find((t:any)=>t.id===thing.id)?.state.x,east[0]);
  const candidate=make('h',[]); const next=decoration(candidate);
  markHandoffBaseline(candidate);welcome(candidate,'h','h','g',east);
  const remote=candidate.avatar('g');
  const report=restoreHandoff(candidate,{},snapshot);
  assert.equal(report.player,true);assert.equal(report.things,1);
  assert.deepEqual(candidate.me.pos.toArray(),west);
  assert.deepEqual(candidate.players.get('g').pos.toArray(),east);
  assert.equal(next.thing.state.ticks,3);
  assert.equal(next.thing.object.visible,false);assert.equal(remote.visible,false);
  assert.equal(candidate.shared.quest,'live');
});
