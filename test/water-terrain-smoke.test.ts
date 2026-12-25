import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createWorld} from '../engine/runtime.js';
import {createFx} from '../engine/fx.js';
import {createLargeWorld} from '../engine/large-world.js';

function fixture(headless=false){
  const scene=new THREE.Scene(),timers=new Set<()=>void>();
  let ground=(x:number,z:number)=>0;
  const world={THREE,scene,headless,time:0,graphics:{tier:'high',reducedMotion:false},
    camera:new THREE.PerspectiveCamera(),me:{pos:new THREE.Vector3()},solids:new Map(),
    add:(o:any)=>{scene.add(o);return o;},remove:(o:any)=>o.removeFromParent(),
    ground(f:any){const prev=ground;ground=typeof f==='function'?f:()=>f;return prev;},
    groundAt:(x:number,z:number)=>ground(x,z),
    every:(_dt:number,fn:()=>void)=>{timers.add(fn);return()=>timers.delete(fn);},
    rand:()=>assert.fail('decorative effects may not consume gameplay RNG')};
  return {world,scene,timers,fx:createFx(world),tick(n=1){for(let i=0;i<n;i++){world.time+=.05;for(const fn of [...timers])fn();}}};
}
test('water wakes track actual moving entities only while wet, splashes and waterfalls use bounded shared mesh',()=>{
  const f=fixture(),{world,fx,scene,timers}=f;
  const lake=fx.water({at:[0,0,0],size:10,surfaceEffects:true});
  world.me.pos.set(-4,0,0);f.tick();
  for(let n=0;n<8;n++){world.me.pos.x+=.25;f.tick();}
  assert.ok(fx.waterEffects.stats().wakes>0);
  const before=fx.waterEffects.stats().wakes;
  world.me.pos.set(50,0,0);f.tick(3);
  assert.equal(fx.waterEffects.stats().wakes,before);
  const waterfall=fx.waterEffects.stream({from:[1,4,1],to:[1,0,1]});
  for(let n=0;n<300;n++)fx.waterEffects.splash({at:[0,0,0],strength:5});
  f.tick(10);
  const stats=fx.waterEffects.stats();
  assert.ok(stats.drops<=256&&stats.ripples<=32&&stats.vertices>0);
  assert.equal(scene.children.length,2);
  world.graphics.reducedMotion=true;f.tick();
  assert.equal(fx.waterEffects.stats().drops,0);assert.equal(fx.waterEffects.stats().wakes,0);
  waterfall.stop();lake.stop();assert.equal(fx.waterEffects.stats().tracks,0);
  f.tick(100);assert.equal(timers.size,0);assert.equal(scene.children.length,0);
  fx.dispose();fx.dispose();
});
test('terrain digging changes canonical collision, rebuilds affected mesh seams, snapshots restore transactionally',()=>{
  const {world}=fixture(),api=createLargeWorld(world);
  const m=api.build({areaSquareMiles:1,seed:77,baseHeight:0,relief:0,chunkMeters:64,detailStep:2,viewRings:1});
  for(let i=0;i<50&&m.stats().pending;i++)m.update();
  const {x,z}=m.stats().center,edge=m.describeChunk(x,z).bounds.maxX;
  const get=(cx:number,cz:number)=>m.root.children.find((n:any)=>n.userData.largeWorldTerrain?.x===cx&&n.userData.largeWorldTerrain?.z===cz);
  const a=get(x,z);
  assert.equal(world.groundAt(edge,0),0);
  assert.ok(m.edits.dig({at:[edge,0],radius:12,depth:3})>0);
  assert.equal(world.groundAt(edge,0),-3);assert.ok(m.stats().pending>0);
  for(let i=0;i<50&&m.stats().pending;i++){m.update();assert.ok(m.stats().lastBuilt<=2);}
  assert.notEqual(get(x,z),a);
  for(const mesh of [get(x,z),get(x+1,z)]){
    const p=mesh.geometry.attributes.position;let found=false;
    for(let i=0;i<mesh.userData.largeWorldTerrain.topCount;i++)if(p.getX(i)+mesh.position.x===edge&&p.getZ(i)+mesh.position.z===0){assert.equal(p.getY(i),-3);found=true;}
    assert.ok(found);
  }
  const snapshot=JSON.parse(JSON.stringify(m.edits.snapshot()));
  m.edits.clear();assert.equal(world.groundAt(edge,0),0);
  m.edits.restore(snapshot);assert.equal(world.groundAt(edge,0),-3);
  assert.throws(()=>m.edits.restore({...snapshot,points:[[edge,0,-3],[edge,0,-4]]}),/Duplicate/);
  assert.equal(world.groundAt(edge,0),-3);
  assert.throws(()=>m.edits.dig({at:[edge,0],radius:100000,depth:1}));
  m.dispose();assert.throws(()=>m.edits.dig({at:[edge,0],radius:12,depth:3}),/disposed/);
});
test('headless shallow water conserves finite volume and flows into the excavation',()=>{
  const w=createWorld({THREE,headless:true}),t=w.largeWorld.build({areaSquareMiles:1,relief:0,baseHeight:0,detailStep:2,chunkMeters:128});
  const grid=w.fx.shallowWater.build({cells:[14,14],cellMeters:2});
  assert.ok(grid.fill(-5,1,5)>0);const total=grid.stats().volume;
  t.edits.dig({at:[5,0],radius:6,depth:4});
  for(let i=0;i<20;i++)grid.step(20);
  assert.ok(Math.abs(grid.stats().volume-total)<1e-8);
  assert.ok(grid.depthAt(5,1)>0);assert.ok(grid.levelAt(5,1)<0);
  const saved=grid.snapshot(),v=grid.stats().volume;
  assert.throws(()=>grid.restore({...saved,depth:[Infinity]}));
  assert.equal(grid.stats().volume,v);
  const clone=w.fx.shallowWater.build({cells:[14,14],cellMeters:2});clone.restore(saved);
  clone.step(20);grid.step(20);assert.deepEqual(clone.snapshot(),grid.snapshot());
  assert.equal(grid.object,null);grid.stop();w.fx.dispose();assert.equal(w.fx.shallowWater.stats().grids,0);
});
test('room distance field and diffusion respect invisible wall, explicit refresh opens passage',()=>{
  const {world,fx}=fixture(true);
  const wall=new THREE.Box3(new THREE.Vector3(-.1,0,-2),new THREE.Vector3(.1,4,2));world.solids.set('invisible',wall);
  const room=fx.roomSmoke.build({at:[0,2,0],size:[8,4,4],cells:[16,8,8],wind:[2,0,0],dissipation:0,auto:false});
  assert.equal(room.stats().colliders,1);
  assert.ok(room.occupiedAt(.2,2,0));assert.equal(room.occupiedAt(-2,2,0),false);
  assert.ok(room.distanceAt(-2,2,0)>0);assert.ok(room.blocksSegment([-2,2,0],[2,2,0]));
  assert.equal(room.inject([-.2,2,0],2),false);assert.ok(room.inject([-2,2,0],2));
  room.impulse([-2,2,0],{velocity:[2,0,0],radius:3});for(let i=0;i<20;i++)room.step(10);
  assert.equal(room.densityAt(2,2,0),0);
  world.solids.delete('invisible');room.refresh();
  assert.equal(room.blocksSegment([-2,2,0],[2,2,0]),false);
  for(let i=0;i<20;i++)room.step(10);
  assert.ok(room.densityAt(2,2,0)>0);
  room.stop();fx.dispose();assert.equal(fx.roomSmoke.stats().rooms,0);
});
test('particles with optional room collider stop before crossing solid boundary and release resources',()=>{
  const f=fixture();
  const wall=new THREE.Box3(new THREE.Vector3(-2,1,-2),new THREE.Vector3(2,1.2,2));
  f.world.solids.set('ceiling',wall);
  const room=f.fx.roomSmoke.build({at:[0,2,0],size:[4,4,4],cells:[8,16,8],auto:false});
  const emitter=f.fx.emitter('smoke',{at:[0,.5,0],rate:100,life:5,speed:3,spread:.05,gravity:0,collider:room});
  room.inject([0,.5,0]);room.step(2);assert.ok(room.stats().drawn>0);
  f.tick(40);const g=emitter.object.geometry;
  for(let i=0;i<g.drawRange.count;i++)assert.ok(g.attributes.position.getY(i)<1);
  f.fx.dispose();assert.equal(f.timers.size,0);assert.equal(f.scene.children.length,0);
});
test('water and room budgets reject oversized requests and dispose atomically',()=>{
  const f=fixture(true);
  assert.throws(()=>f.fx.shallowWater.build({cells:[49,2]}),/bounds/);
  assert.throws(()=>f.fx.roomSmoke.build({cells:[24,24,24]}),/budget/);
  const grids=Array.from({length:4},()=>f.fx.shallowWater.build({cells:[2,2]}));
  assert.throws(()=>f.fx.shallowWater.build(),/budget/);
  grids[0].stop();const another=f.fx.shallowWater.build({cells:[2,2]});
  assert.equal(another.fill(100,100,1),0);
  const rooms=Array.from({length:3},()=>f.fx.roomSmoke.build({cells:[2,2,2],auto:false}));
  assert.throws(()=>f.fx.roomSmoke.build(),/budget/);
  for(let i=0;i<129;i++)f.world.solids.set(i,new THREE.Box3(new THREE.Vector3(-1,1,-1),new THREE.Vector3(1,2,1)));
  // Room refresh validates all intersecting solids before altering the field.
  assert.throws(()=>rooms[0].refresh(),/collider budget/);
  assert.equal(rooms[0].stats().colliders,0);
  rooms[0].stop();
  assert.throws(()=>f.fx.roomSmoke.build({cells:[2,2,2]}),/collider budget/);
  assert.equal(f.fx.roomSmoke.stats().rooms,2);
  f.fx.dispose();assert.equal(f.fx.roomSmoke.stats().rooms,0);assert.equal(f.fx.shallowWater.stats().grids,0);
});
