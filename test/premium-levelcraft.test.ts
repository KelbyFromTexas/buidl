import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createWorld} from '../engine/runtime.js';

const start=()=>createWorld({THREE,headless:true,seed:442});
const recipes=['pilgrim-pass','signal-circuit','glasshouse-court'];
function dist(p:number[],a:number[],b:number[]){
 const x=b[0]-a[0],z=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*z)/(x*x+z*z)));
 return Math.hypot(a[0]+t*x-p[0],a[1]+t*z-p[1]);
}
for(const kind of recipes){
 test(kind+': coherent spatial plan keeps routes, sight lines, objective and sockets clear',()=>{
  const w=start(), makers=w.levelcraft;
  for(const seed of [1,17,442]){
   const p=makers.plan(kind,{seed,detail:'high',origin:[-16,27],heading:.67});
   assert.deepEqual(p,makers.plan(kind,{seed,detail:'high',origin:[-16,27],heading:.67}));
   assert.deepEqual(p.beats.map((b:any)=>b.role),['threshold','reveal','turn','payoff']);
   assert.deepEqual(p.route[0],p.start);assert.deepEqual(p.route.at(-1),p.objective);
   assert.ok(p.trim.length<=22 && p.trim.length>10);
   const dec=[...p.sides,...p.trim];
   for(const d of [...dec,...p.pockets]){
    for(let i=1;i<p.route.length;i++)assert.ok(dist(d.at,p.route[i-1],p.route[i])>=d.radius+p.clearRadius);
    assert.ok(dist(d.at,p.sightline.from,p.sightline.to)>=d.radius+p.sightline.radius);
    assert.ok(Math.hypot(p.objective[0]-d.at[0],p.objective[1]-d.at[1])>=p.objectiveClearRadius+d.radius);
   }
   for(const d of dec)for(const s of p.pockets)assert.ok(Math.hypot(d.at[0]-s.at[0],d.at[1]-s.at[1])>=d.radius+s.radius);
   const low=makers.plan(kind,{seed,detail:'low',origin:[-16,27],heading:.67});
   assert.deepEqual(low.route,p.route);assert.deepEqual(low.landmark,p.landmark);assert.deepEqual(low.sides,p.sides);
   assert.deepEqual(low.trim,p.trim.slice(0,low.trim.length));
  }
 });
}
test('actual world setup: render in two batches without new colliders, gameplay RNG, player movement or ground changes',()=>{
 const w=start(), twin=start(), poses=w.me.pos.clone(), floor=(x:number,z:number)=>(Math.abs(x)>45?-Infinity:Math.sin(z/16)*.22);
 w.ground(floor);w.shared.lap=12;
 const handles=recipes.map(recipe=>w.levelcraft.compose(recipe,{seed:0,colors:[0x304050,0xcccccc,0xcc5511]}));
 for(const h of handles){
  assert.equal(h.object.parent,w.scene);assert.equal(h.object.children.length,2);
  let tris=0;for(const mesh of h.object.children){const a=mesh.geometry.attributes.position;
   assert.ok(a.array.every(Number.isFinite));tris+=a.count/3;assert.ok(mesh.material.vertexColors);}
  assert.ok(tris>300&&tris<10000);
 }
 assert.equal(w.groundAt(46,0),-Infinity);assert.equal(w.solids.size,0);assert.deepEqual(w.me.pos,poses);
 assert.equal(w.shared.lap,12);assert.equal(w.rand(),twin.rand());
 let disposed=0;for(const h of handles)for(const m of h.object.children){m.geometry.addEventListener('dispose',()=>disposed++);m.material.addEventListener('dispose',()=>disposed++);}
 handles[0].dispose();w.levelcraft.dispose();w.levelcraft.dispose();handles[0].dispose();assert.equal(disposed,12);
 assert.ok(handles.every(h=>h.object.parent===null));
});
test('void stays void; invalid recipes cannot allocate and scene lifetime is bounded',()=>{
 const w=start();w.ground(()=>-Infinity);
 assert.throws(()=>w.levelcraft.compose('constructor'),/recipe/);
 for(let i=0;i<8;i++){const h=w.levelcraft.compose('signal-circuit');assert.equal(h.object.children.length,0);}
 assert.throws(()=>w.levelcraft.compose('signal-circuit'),/Dispose/);w.levelcraft.dispose();
 assert.doesNotThrow(()=>w.levelcraft.compose('pilgrim-pass'));
});
test('optional walkable elevation is smooth, rotation invariant and zero outside the slice',()=>{
 const w=start(), lc=w.levelcraft;
 for(const kind of recipes){
  const p=lc.plan(kind),m=lc.plan(kind,{origin:[13,19],heading:Math.PI/2});
  let lo=Infinity,hi=-Infinity;
  for(let z=13;z>=-23;z-=.2){
   const g=lc.grade(p,0,z);lo=Math.min(lo,g);hi=Math.max(hi,g);
   assert.ok(Math.abs(g-lc.grade(m,13+z,19))<1e-7);
   assert.ok(Math.abs(g-lc.grade(p,0,z+.2))<.12);
  }
  assert.ok(hi-lo>.35);assert.equal(lc.grade(p,80,80),0);assert.equal(w.groundAt(-5,1),0);
 }
});
