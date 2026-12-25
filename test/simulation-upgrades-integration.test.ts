import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { captureSpatial } from '../engine/spatial-inspect.js';

const copy=(v:any)=>JSON.parse(JSON.stringify(v));

test('remote typed fields drive portable shader cells and scene diagnostics reflect destruction',()=>{
  const wire:any[]=[], errors:string[]=[];
  const host:any=createWorld({THREE,headless:true,transport:(m:any)=>wire.push(copy(m)),onError:(e:Error)=>errors.push(e.message)});
  const guest:any=createWorld({THREE,headless:true,transport:()=>{},onError:(e:Error)=>errors.push(e.message)});
  host.receive({t:'welcome',id:'111111111111',hostId:'111111111111',players:[],shared:{}});
  guest.receive({t:'welcome',id:'222222222222',hostId:'111111111111',players:[{id:'111111111111'}],shared:{}});
  const make=(w:any)=>w.thing('door',{fields:{hp:{type:'integer',min:0,max:100}},state:{hp:100},make:()=>new THREE.Mesh(new THREE.BoxGeometry(1,2,1),new THREE.MeshStandardMaterial())});
  const door=make(host), remote=make(guest);
  const material=new THREE.MeshStandardMaterial(), dissolve=guest.materials.effect(material,'dissolve');
  dissolve.bind('amount',()=>1-remote.state.hp/100);
  const box=host.destruction.box({id:'crate',at:[3,1,0],size:[2,2,2],health:20,pieceHealth:5});
  const before=captureSpatial(host)!;
  assert.ok(before.objects.some(o=>o.kind==='solid'));
  const tick=(seconds:number)=>{for(let i=0;i<Math.ceil(seconds*60);i++){step(host,{},1/60);step(guest,{},1/60);for(const m of wire.splice(0))guest.receive({...m,from:'111111111111'});}};
  tick(.3);assert.equal(dissolve.get('amount'),0);
  door.state.hp=25;tick(.3);assert.equal(remote.state.hp,25);assert.equal(dissolve.get('amount'),.75);
  assert.equal(door.state.hp,25,'render-only value does not write server-owned state');
  assert.equal(box.damage(20),true);tick(.2);
  assert.equal(box.remaining,8);assert.equal(host.solids.size,8);
  const fractured=captureSpatial(host)!;
  assert.ok(fractured.objects.filter(o=>o.kind==='solid').length>=2,'spatial inspection sees replacement colliders');
  box.damage(5,0);assert.equal(host.solids.size,7);
  assert.deepEqual(errors,[]);
});

test('terrain digging and bounded water coexist with streamed vegetation configured',()=>{
  const world:any=createWorld({THREE,headless:true});
  const t=world.largeWorld.build({areaSquareMiles:1,relief:0,baseHeight:0,detailStep:2,chunkMeters:128,vegetation:{rings:1,density:8,cellsPerUpdate:2}});
  assert.equal(typeof t.vegetation.invalidate,'function');
  const grid=world.fx.shallowWater.build({cells:[14,14],cellMeters:2});
  grid.fill(-5,1,5); const volume=grid.stats().volume;
  assert.ok(volume>0);
  t.edits.dig({at:[4,0],radius:6,depth:4});
  assert.equal(world.groundAt(4,0),-4);
  for(let i=0;i<80;i++)step(world,{},1/60);
  assert.ok(Math.abs(grid.stats().volume-volume)<1e-6);
  t.dispose();world.fx.dispose();
});
