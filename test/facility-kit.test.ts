import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createWorld} from '../engine/runtime.js';

const make = () => createWorld({THREE,headless:true,seed:91});
const baseline = make();
const w=make();

function walk(world:any,key:string,seconds:number){
  world.input.keyDown(key);
  for(let i=0;i<Math.round(seconds*60);i++)world.step({},1/60);
  world.input.keyUp(key);
  for(let i=0;i<8;i++)world.step({},1/60);
}
function place(world:any,x:number,y:number,z:number){
  world.me.pos.set(x,y,z);world.me.vel.set(0,0,0);world.me.onGround=true;
}

test('facility has bounded deterministic connected layout with genuine shell and clearance',()=>{
  const f=w.facility.build({at:[12,9],seed:17,layout:['.PLE','.C..','.S..']});
  assert.deepEqual(f.spawn,{x:12,z:9});
  assert.deepEqual(f.exit,{x:22,z:-1});
  assert.deepEqual(f.anchors.map((a:any)=>[a.kind,a.x,a.z]),[
    ['power',12,-1],['lab',17,-1],['exit',22,-1],['corridor',12,4],['spawn',12,9],
  ]);
  assert.ok(f.contains(12,9)&&f.contains(22,-1)&&f.contains(12,6.5));
  assert.equal(f.contains(17,4),false);assert.equal(f.contains(NaN,0),false);
  assert.equal(f.contains(12,12),false);
  assert.ok(f.stats.drawGroups<60&&f.stats.triangles<10000&&f.stats.colliders===w.solids.size);
  assert.ok(f.anchors.every((a:any)=>Object.isFrozen(a)));
  const first=f.root.children.filter((m:any)=>m.name.startsWith('facility batch')).map((m:any)=>({name:m.name,p:m.geometry.attributes.position.array.slice(),uv:m.geometry.attributes.uv.array.slice()}));
  const solids=[...w.solids.values()].map((b:any)=>[...b.min.toArray(),...b.max.toArray()]);
  assert.ok(w.curated.status().headless>=2);
  const owned=f.root.children.filter((m:any)=>m.name.startsWith('facility batch')).map((m:any)=>m.geometry);
  let disposed=0; for(const g of owned) g.addEventListener('dispose',()=>disposed++);
  f.remove();f.remove();
  assert.equal(disposed,owned.length); assert.equal(w.solids.size,0);
  assert.equal(w.curated.status().headless,0);
  assert.equal(f.root.parent,null);
  const repeat=w.facility.build({at:[12,9],seed:17,layout:['.PLE','.C..','.S..']});
  assert.deepEqual(repeat.root.children.filter((m:any)=>m.name.startsWith('facility batch')).map((m:any)=>({name:m.name,p:m.geometry.attributes.position.array.slice(),uv:m.geometry.attributes.uv.array.slice()})),first);
  assert.deepEqual([...w.solids.values()].map((b:any)=>[...b.min.toArray(),...b.max.toArray()]),solids);
  assert.equal(w.rand(),baseline.rand(),'facility art must not consume gameplay RNG');
  // Normal world removal also disposes builder-owned resources and registration.
  w.remove(repeat.root);assert.equal(w.solids.size,0);assert.equal(w.curated.status().headless,0);
});

test('actual movement crosses corridor doorway but never clips through door piers, outer shell or ceiling',()=>{
  const f=w.facility.build({at:[0,0],layout:['E','C','S'],decorate:false,curated:false});
  w.controller.mode='top';w.controller.speed=4.9;w.controller.jump=12;
  // The shell floors support the player even where the authored ground is void.
  w.ground(()=>-Infinity);
  place(w,0,0,0);walk(w,'KeyW',1.35);
  assert.ok(w.me.pos.z < -5.5, 'door center blocks player: '+w.me.pos.z);
  walk(w,'KeyW',1.9);assert.ok(w.me.pos.z>-12.2&&w.me.pos.z<-10,'north outer wall clipped: '+w.me.pos.z);
  assert.ok(Math.abs(w.me.pos.y)<.01,'no solid floor: '+w.me.pos.y);
  // At x=2, the boundary is a doorway pier: it must block at the same edge.
  place(w,1.95,0,0);walk(w,'KeyW',1.4);
  assert.ok(w.me.pos.z>-2.15,'door pier did not block: '+w.me.pos.z);
  place(w,0,0,0);walk(w,'KeyD',1.3);assert.ok(w.me.pos.x<2.15,'right shell clipped: '+w.me.pos.x);
  place(w,0,0,0);w.input.keyDown('Space');
  let peak=0;for(let i=0;i<24;i++){w.step({},1/60);peak=Math.max(peak,w.me.pos.y);}
  w.input.keyUp('Space');
  assert.ok(peak>=3.5-1.8-.02&&peak<=3.5-1.8+.002,'jump did not reach or clipped ceiling: '+peak);
  f.remove();w.ground(0);
});

test('facility rejects impossible or unbounded layouts before allocating and caps active instances',()=>{
  for(const layout of [[],['S.','..','E.'],['SS'],['S?'],['SEE'],['S'.padEnd(13,'C')],Array(13).fill('S'),['S'+'C'.repeat(11),...Array(4).fill('C'.repeat(12))]])
    assert.throws(()=>w.facility.build({layout}),RangeError);
  for(const opts of [{cellSize:Infinity},{height:2},{at:[NaN,0]},{seed:-1},{decorate:1},{curated:1}])
    assert.throws(()=>w.facility.build(opts as any),RangeError);
  assert.equal(w.solids.size,0);
  const a=w.facility.build({layout:['S'],at:[0,0],decorate:false}),
    b=w.facility.build({layout:['S'],at:[10,0],decorate:false}),
    c=w.facility.build({layout:['S'],at:[20,0],decorate:false});
  assert.throws(()=>w.facility.build({layout:['S']}),/three active/);
  w.facility.dispose();assert.equal(w.solids.size,0);assert.equal(a.root.parent,null);assert.equal(b.root.parent,null);assert.equal(c.root.parent,null);
  const reopened=w.facility.build({layout:['S']});reopened.remove();
});

test('maximum legal connected facility is bounded; loaded appearance never changes colliders',()=>{
  const layout=['S'+'R'.repeat(11),...Array(3).fill('R'.repeat(12))];
  const a=w.facility.build({layout,curated:false});
  assert.equal(a.stats.cells,48); assert.ok(a.stats.triangles<55_000);assert.ok(a.stats.drawGroups<200);
  a.remove();
  const withAssets=w.facility.build({layout:['SPRLE'],seed:5});
  const placeholders=withAssets.root.children.filter((m:any)=>m.name.startsWith('facility unloaded asset placeholder'));
  assert.equal(placeholders.length,3);assert.ok(placeholders.every((m:any)=>m.visible));
  assert.equal(w.curated.status().headless,3);
  withAssets.remove();assert.equal(w.curated.status().headless,0);assert.equal(w.solids.size,0);
});

test('streamed model swaps from visible placeholder while its physical proxy remains unchanged',()=>{
  const original=w.curated, callbacks:(()=>void)[]=[],released:any[]=[];
  const catalog=original.list();
  // Model streaming boundary, controlled delivery. The actual curated loader
  // separately verifies network/hash/GLB loading; here simulate its onLoad event.
  w.curated={
    list:()=>catalog,
    model(id:string,o:any){
      const model=new THREE.Group();model.name='test-curated:'+id;
      model.position.set(o.at[0],o.y,o.at[1]);model.userData.curatedStatus='loading';
      callbacks.push(()=>{
        model.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial()));
        model.userData.curatedStatus='ready';o.onLoad(model);
      });
      return model;
    },
    release(m:any){released.push(m);m.removeFromParent();}
  };
  let f:any;
  try{
    f=w.facility.build({layout:['SPRLE']});
    const before=[...w.solids.values()].map((b:any)=>[...b.min.toArray(),...b.max.toArray()]);
    const placeholders=f.root.children.filter((m:any)=>m.name.startsWith('facility unloaded asset placeholder'));
    assert.equal(callbacks.length,3);assert.ok(placeholders.every((m:any)=>m.visible));
    // Load two, leave one as if request failed. In neither case should walls move.
    callbacks[0]();callbacks[1]();
    assert.equal(placeholders.filter((m:any)=>!m.visible).length,2);
    assert.equal(placeholders.filter((m:any)=>m.visible).length,1);
    assert.deepEqual([...w.solids.values()].map((b:any)=>[...b.min.toArray(),...b.max.toArray()]),before);
    f.remove(); assert.equal(released.length,3);assert.equal(w.solids.size,0);
  }finally{f?.remove();w.curated=original;}
});
