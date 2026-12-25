import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {createWorld,step} from '../engine/runtime.js';
import {createPhysics} from '../engine/physics.js';

const make=(host=true)=>{
  const errors:string[]=[];
  const world:any=createWorld({THREE,headless:true,player:{id:host?'host':'guest',name:'Tester'},isHost:host,transport:host?undefined:()=>{},onError:(e:Error)=>errors.push(e.message)});
  world.me.pos.set(50,0,50);return {world,errors};
};
const spawn=(w:any,extra={})=>w.destruction.box({id:'crate',at:[0,1,0],size:[2,2,2],health:20,pieceHealth:5,...extra});
const run=(w:any,frames=1)=>{for(let i=0;i<frames;i++)step(w,{},1/60);};
const colliderBounds=(w:any)=>[...w.solids.values()].map((b:any)=>[...b.min.toArray(),...b.max.toArray()]);

test('brittle box updates health, replaces solid with bounded debris and secondary fracture releases exact collider',()=>{
 const {world:w,errors}=make(),calls:any[]=[];
 const b=spawn(w,{onFracture:(e:any)=>calls.push(e.piece)});
 assert.equal(w.solids.size,1);assert.equal(b.health,20);
 assert.equal(b.damage(19),true);assert.equal(b.health,1);assert.equal(w.solids.size,1);
 assert.equal(b.damage(Infinity),false);assert.equal(b.damage(-1),false);assert.equal(b.damage(1,0),false);
 assert.equal(w.destruction.impactAt([0,1,1],1),true);
 assert.equal(b.fractured,true);assert.equal(b.remaining,8);assert.equal(w.solids.size,8);
 assert.equal(w.solids.has(b.object.children[0]),false);assert.ok(colliderBounds(w).every((arr:number[])=>arr[1]>=0));
 const first=b.parts[0].object, location=first.getWorldPosition(new THREE.Vector3());
 assert.equal(w.destruction.impactAt(location,5),true);assert.equal(first.visible,false);assert.equal(w.solids.has(first),false);assert.equal(b.remaining,7);
 assert.equal(b.damage(5,0),false);assert.deepEqual(calls,[null,0]);assert.deepEqual(errors,[]);
 assert.equal(b.reset(),true);assert.equal(w.solids.size,1);assert.equal(b.health,20);
 let disposed=0;b.object.children[0].material.addEventListener('dispose',()=>disposed++);b.dispose();b.dispose();
 assert.equal(disposed,1);assert.equal(w.solids.size,0);assert.equal(w.things.size,0);assert.equal(w.destruction.stats().objects,0);
});

test('host state projects identically on late guest, and guest cannot fake damage/act/thing update',()=>{
 const {world:h}=make(),{world:g,errors}=make(false),a=spawn(h),b=spawn(g);
 g.receive({t:'welcome',id:'guest',hostId:'host',shared:{},players:[{id:'host',name:'Tester'}]});
 assert.equal(b.damage(20),false);assert.equal(g.destruction.impactAt([0,1,0],20),false);
 h.receive({t:'event',name:'#act',from:'guest',data:['destruction:crate','damage',{amount:1000}]});
 assert.equal(a.health,20);a.damage(20);a.damage(5,2);
 const state=structuredClone(h.things.get('destruction:crate').state);
 assert.ok(JSON.stringify(state).length<500);
 g.receive({t:'event',name:'#things',from:'stranger',data:[['destruction:crate',state]]});run(g);assert.equal(b.fractured,false);
 g.receive({t:'event',name:'#things',from:'host',data:[['destruction:crate',state]]});run(g);
 assert.equal(b.fractured,true);assert.equal(b.remaining,7);assert.deepEqual(colliderBounds(h),colliderBounds(g));
 g.receive({t:'host',hostId:'guest'});assert.equal(b.damage(5,1),true);assert.equal(b.remaining,6);
 assert.deepEqual(errors,[]);
});

test('validation and tight or obstructed landings safely crumble without introducing phantom collision',()=>{
 const {world:w}=make();
 for(const extra of [{id:'bad?x'},{size:[0,2,2]},{size:[21,2,2]},{health:NaN},{impactThreshold:0}])assert.throws(()=>spawn(w,extra));
 const crate=spawn(w);assert.throws(()=>spawn(w));
 const wall=new THREE.Mesh(new THREE.BoxGeometry(100,100,100));wall.position.y=2;w.addSolid(wall);
 assert.equal(crate.damage(20),true);assert.equal(crate.remaining,0);assert.equal(w.solids.size,1);assert.equal(w.solids.has(wall),true);
 for(let i=1;i<32;i++)spawn(w,{id:`crate-${i}`});assert.throws(()=>spawn(w,{id:'too-many'}),/maximum/);
 w.destruction.dispose();assert.equal(w.solids.size,1);assert.equal(w.things.size,0);assert.equal(w.destruction.stats().objects,0);
});

test('actual Rapier contacts damage only on host impact, intact collider is removed and resting contact is not repeated',async()=>{
 await RAPIER.init();const {world:w,errors}=make();w.physics=createPhysics(w,RAPIER,(e:Error)=>errors.push(e.message));
 const crate=spawn(w,{health:500,impactThreshold:2,impactDamageScale:1});
 const mass=w.physics.body({shape:'box',size:[.7,.7,.7],at:[0,1,-4],mass:5,bounce:0,gravity:0,damping:0});
 mass.setVelocity([0,0,20]);run(w,45);assert.ok(crate.health<500&&crate.health>0,`health after impact ${crate.health}`);
 const hp=crate.health;run(w,60);assert.equal(crate.health,hp);
 crate.damage(hp);assert.equal(crate.fractured,true);run(w,2);
 assert.equal(w.solids.has(crate.object.children[0]),false);assert.deepEqual(errors,[]);
});

test('editor retirement/undo restores intact solids without freeing owned GPU resources early',()=>{
 const {world:w}=make(),b=spawn(w);let freed=0;
 b.object.children[0].geometry.addEventListener('dispose',()=>freed++);
 const undo=w.retireThing('destruction:crate');run(w);assert.equal(w.solids.size,0);assert.equal(w.destruction.hasColliders,false);assert.equal(freed,0);
 undo();run(w);assert.equal(w.solids.size,1);assert.equal(w.destruction.hasColliders,true);
 b.dispose();assert.equal(freed,1);
});
