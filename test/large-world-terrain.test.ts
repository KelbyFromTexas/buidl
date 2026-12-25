import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createLargeWorld,SQUARE_MILE_M2} from '../engine/large-world.js';
import {createWorld} from '../engine/runtime.js';

function fixture(headless=false){
  let ground=(x:number,z:number)=>x*.01+z*.02+3;
  const world={
    THREE,headless,scene:new THREE.Scene(),me:{pos:new THREE.Vector3()},
    ground(f:any){const before=ground;ground=typeof f==='function'?f:()=>f;return before;},
    groundAt(x:number,z:number){return ground(x,z);},
    add(o:THREE.Object3D){this.scene.add(o);return o;},remove(o:THREE.Object3D){o.removeFromParent();},
  };
  return {world,api:createLargeWorld(world)};
}
function settle(m:any){
  for(let i=0;i<100&&m.stats().pending;i++){
    m.update([m.describeChunk(m.stats().center.x,m.stats().center.z).center.x,m.describeChunk(m.stats().center.x,m.stats().center.z).center.z]);
    assert.ok(m.stats().lastBuilt<=m.stats().maxChunksPerUpdate);
    assert.ok(m.stats().terrainChunks<=m.stats().maxChunks);
  }
  assert.equal(m.stats().pending,0,'queue failed to settle within bounded updates');
}
const surface=(mesh:any,i:number)=>{
  const p=mesh.geometry.attributes.position,n=mesh.geometry.attributes.normal;
  return [...[p.getX(i)+mesh.position.x,p.getY(i),p.getZ(i)+mesh.position.z],
    n.getX(i),n.getY(i),n.getZ(i)];
};
function find(m:any,x:number,z:number){return m.root.children.find((o:any)=>o.userData.largeWorldTerrain?.x===x&&o.userData.largeWorldTerrain?.z===z);}
function geomSignature(o:any){
  const g=o.geometry;
  return {positions:g.attributes.position.array.slice(),normals:g.attributes.normal.array.slice(),colors:g.attributes.color.array.slice(),indices:g.index.array.slice()};
}

test('finite 1000-square-mile terrain is deterministic without allocating distant regions or rendering',()=>{
  const a=fixture(true),b=fixture(true),different=fixture(true);
  const m=a.api.build({areaSquareMiles:1000,seed:74}),n=b.api.build({areaSquareMiles:1000,seed:74}),p=different.api.build({areaSquareMiles:1000,seed:75});
  const {bounds}=m;
  assert.equal(bounds.width,50888);
  assert.equal(bounds.height,bounds.width);
  assert.ok(bounds.areaSquareMiles<=1000&&bounds.areaSquareMiles>999.8);
  assert.equal(bounds.areaSquareMiles,bounds.width*bounds.height/SQUARE_MILE_M2);
  assert.equal(bounds.columns,199);assert.equal(bounds.rows,199);
  assert.equal(m.stats().terrainChunks,0);assert.equal(m.root.children.length,0);
  assert.equal(m.stats().desired,81);
  assert.equal(a.world.scene.children.length,0,'headless should not add a terrain render root');
  for(const point of [[0,0],[25444,25444],[-25444,-25444],[20017.23,-20083.12],[1344.04,2247.22],[-17700,13800]]){
    const [x,z]=point;
    assert.ok(Number.isFinite(m.heightAt(x,z)));
    assert.equal(m.heightAt(x,z),n.heightAt(x,z));
    assert.equal(m.heightAt(x,z),a.world.groundAt(x,z));
    assert.deepEqual(m.chunkAt(x,z),n.chunkAt(x,z));
  }
  assert.notEqual(m.heightAt(1260,2398),p.heightAt(1260,2398));
  assert.equal(m.heightAt(bounds.maxX+.01,0),-Infinity);
  assert.equal(m.chunkAt(bounds.maxX+.01,0),null);
  assert.equal(m.chunkAt(bounds.maxX,bounds.maxZ).key,'198:198');
  assert.equal(m.describeChunk(-1,0),null);assert.equal(m.describeChunk(0,bounds.rows),null);
  assert.deepEqual(m.describeChunk(198,198).bounds,{minX:25244,maxX:25444,minZ:25244,maxZ:25444,width:200,height:200});
  const before=m.heightAt(20100,20300);
  m.update({x:20100,z:20300});assert.equal(m.stats().terrainChunks,0);assert.notEqual(m.stats().center.key,'99:99');
  m.update([0,0]);assert.equal(m.stats().center.key,'99:99');assert.equal(m.heightAt(20100,20300),before);
  for(const api of [a.api,b.api,different.api])api.dispose();
  assert.equal(a.world.groundAt(5,9),3.23);
});

test('fine seams share positions and normals; collision uses exactly the fine triangle even off vertices',()=>{
  const {world,api}=fixture();
  const m=api.build({areaSquareMiles:1,seed:28,chunkMeters:64,detailStep:2,viewRings:2});
  settle(m);
  const {x:cx,z:cz}=m.stats().center;
  const a=find(m,cx,cz),b=find(m,cx+1,cz);
  assert.ok(a&&b);
  const aa=a.userData.largeWorldTerrain,bb=b.userData.largeWorldTerrain;
  assert.equal(aa.lod,0);assert.equal(bb.lod,0);assert.equal(aa.rows,bb.rows);
  for(let row=0;row<aa.rows;row++)assert.deepEqual(surface(a,row*aa.cols+aa.cols-1),surface(b,row*bb.cols));
  const i=5+4*aa.cols,j=i+1,k=i+aa.cols,d=k+1;
  const A=surface(a,i),B=surface(a,j),C=surface(a,k),D=surface(a,d);
  for(const [u,v] of [[.2,.15],[.9,.65],[.75,.25]]){
    const x=A[0]+u*(B[0]-A[0]),z=A[2]+v*(C[2]-A[2]);
    const expected=u+v<=1?A[1]+(B[1]-A[1])*u+(C[1]-A[1])*v:D[1]+(C[1]-D[1])*(1-u)+(B[1]-D[1])*(1-v);
    assert.ok(Math.abs(world.groundAt(x,z)-expected)<1e-6);
  }
  const medium=find(m,cx+2,cz);
  assert.equal(medium.userData.largeWorldTerrain.lod,1);
  // Shared coarse vertices match the corresponding fine ones. Each mesh's
  // downward edge skirt remains out of the physical ground height function.
  const med=medium.userData.largeWorldTerrain;
  for(let row=0;row<med.rows;row++){
    const coarse=surface(medium,row*med.cols);
    const fine=surface(b,Math.min(row*2,bb.rows-1)*bb.cols+bb.cols-1);
    assert.deepEqual(coarse,fine);
  }
  assert.ok(a.geometry.attributes.position.count>aa.topCount);
  assert.ok(a.geometry.boundingBox.min.y<Math.min(...Array.from({length:aa.topCount},(_,i)=>surface(a,i)[1])));
  api.dispose();assert.equal(world.scene.children.length,0);
});

test('streaming across distant regions retains only the bounded window, evicts buffers and revisits identically',()=>{
  const {world,api}=fixture();
  const m=api.build({areaSquareMiles:1000,seed:54});
  settle(m);const initial=m.stats();
  assert.deepEqual(initial.lods,[9,16,56]);assert.equal(initial.terrainChunks,81);assert.equal(initial.drawCalls,81);
  assert.ok(initial.triangles<=152000&&initial.vertices<=90000,'default terrain geometry budget');
  const i=initial.center;
  const start=find(m,i.x,i.z),signature=geomSignature(start),startHeight=m.heightAt(102.5,8.7);
  let disposed=0;for(const o of m.root.children)o.geometry.addEventListener('dispose',()=>disposed++);
  m.update([22000,-22000]);
  assert.equal(disposed,81,'distant world travel releases every obsolete GPU buffer');
  assert.ok(m.stats().terrainChunks>=1&&m.stats().terrainChunks<=2);
  const current=m.stats().center;
  assert.ok(find(m,current.x,current.z),'new center high-detail mesh must exist immediately');
  settle(m);assert.ok(m.stats().peakChunks<=81);assert.ok(m.stats().peakTriangles<=152000);
  m.update([m.bounds.maxX-1,m.bounds.maxZ-1]);settle(m);
  assert.equal(m.stats().terrainChunks,25,'finite world edge never requests out-of-bounds regions');
  m.update([0,0]);settle(m);
  assert.deepEqual(geomSignature(find(m,i.x,i.z)),signature);assert.equal(m.heightAt(102.5,8.7),startHeight);
  // Root removal and explicit dispose both clean resources/ground exactly once.
  const count=m.stats().terrainChunks;let finalDisposal=0;for(const o of m.root.children)o.geometry.addEventListener('dispose',()=>finalDisposal++);
  world.remove(m.root);m.dispose();api.dispose();assert.equal(finalDisposal,count);assert.equal(api.current,null);
  assert.equal(world.groundAt(0,0),3);assert.equal(m.stats().terrainChunks,0);
});

test('invalid terrain specs are non-destructive; finite edge constraint zeroes only outward motion',()=>{
  const {api,world}=fixture(true);
  const active=api.build({areaSquareMiles:1000});
  for(const o of [{areaSquareMiles:1001},{areaSquareMiles:Infinity},{areaSquareMiles:0},{chunkMeters:33},{detailStep:3},{chunkMeters:512,detailStep:2},{seed:-1},{viewRings:5},{chunksPerUpdate:3},{relief:NaN}]){
    assert.throws(()=>api.build(o),RangeError);
    assert.equal(api.current,active);
  }
  const p={x:active.bounds.maxX+10,y:13,z:active.bounds.minZ-10},vel={x:2,y:4,z:-4};
  assert.equal(api.constrain(p,vel),true);assert.deepEqual(p,{x:active.bounds.maxX-.4,y:13,z:active.bounds.minZ+.4});assert.deepEqual(vel,{x:0,y:4,z:0});
  const inward={x:-2,z:4};p.x+=1;p.z-=1;api.constrain(p,inward);assert.deepEqual(inward,{x:-2,z:4});
  const small=api.build({areaSquareMiles:.001,chunkMeters:64,detailStep:4});
  assert.equal(active.stats().active,false);assert.ok(small.bounds.areaSquareMiles<=.001);
  api.dispose();assert.equal(world.groundAt(0,0),3);
});

test('real headless engine player crosses a terrain chunk boundary and remains within the finite world edge',()=>{
  const world=createWorld({THREE,headless:true,seed:88});
  assert.ok(world.largeWorld,'large terrain is installed in runtime');
  world.ground(()=>8);
  const m=world.largeWorld.build({areaSquareMiles:1000,seed:31,relief:0});
  world.controller.mode='top';world.controller.speed=12;
  const edge=m.bounds.minX+m.chunkMeters*80;
  world.me.pos.set(edge-1,m.heightAt(edge-1,0),0);world.me.onGround=true;world.me.vel.set(0,0,0);
  world.input.keyDown('KeyD');for(let i=0;i<60;i++)world.step({},1/60);world.input.keyUp('KeyD');
  assert.ok(world.me.pos.x>edge+5,'did not cross chunk boundary');
  assert.ok(Math.abs(world.me.pos.y-m.heightAt(world.me.pos.x,world.me.pos.z))<.01);
  assert.equal(m.stats().terrainChunks,0);
  world.me.pos.set(m.bounds.maxX-.5,m.heightAt(m.bounds.maxX-.5,0),0);
  world.me.vel.set(0,0,0);world.me.onGround=true;
  world.input.keyDown('KeyD');for(let i=0;i<60;i++)world.step({},1/60);world.input.keyUp('KeyD');
  assert.ok(world.me.pos.x<=m.bounds.maxX-.399&&world.me.pos.x>=m.bounds.maxX-1,'finite world edge not enforced');
  assert.ok(Math.abs(world.me.pos.y-m.heightAt(world.me.pos.x,world.me.pos.z))<.01);
  world.largeWorld.dispose();assert.equal(world.groundAt(0,0),8);
});

test('terrain-only worlds allocate no region manager until it is requested; handle update and dispose own regional lifecycle',()=>{
  const {api,world}=fixture(true);
  const m=api.build({areaSquareMiles:10,seed:11,regions:{rings:1}});
  assert.equal(world.scene.children.length,0);
  m.update([12,22]);assert.equal(world.scene.children.length,0,'terrain update must remain region-free until requested');
  const manager=m.regions;
  assert.equal(manager.stats().authored,0);
  manager.register({id:'outpost',kind:'box',size:[2,2,2],at:[12,22],persistent:true,solid:false});
  m.update([12,22]);assert.equal(manager.stats().activeProps,1);assert.equal(manager.stats().authored,1);
  manager.patch('outpost',{removed:true});
  m.update([1200,1200]);m.update([12,22]);assert.equal(manager.state('outpost').removed,true);assert.equal(manager.stats().activeProps,0);
  m.dispose();assert.equal(world.scene.children.length,0);assert.throws(()=>m.regions,/disposed/);
});

test('region collision is ready before first player movement and a distant externally authored teleport',()=>{
  const w=createWorld({THREE,headless:true});
  const m=w.largeWorld.build({areaSquareMiles:1000,seed:12,relief:0});
  w.controller.mode='top';w.controller.speed=20;
  const manager=m.regions;
  manager.register({id:'near-wall',kind:'box',at:[1,0],size:[1,3,4],solid:true});
  manager.register({id:'far-wall',kind:'box',at:[20001,20000],size:[1,3,4],solid:true});
  function pushFrom(x:number,z:number){
    w.me.pos.set(x,m.heightAt(x,z),z);w.me.vel.set(20,0,0);w.me.onGround=true;
    w.input.keyDown('KeyD');w.step({},.05);w.input.keyUp('KeyD');
    assert.ok(w.me.pos.x<=x+.10001,'player entered an unprepared regional solid: '+w.me.pos.x);
  }
  pushFrom(0,0);assert.equal(w.solids.size,1);
  pushFrom(20000,20000);assert.equal(w.solids.size,1);
  m.dispose();assert.equal(w.solids.size,0);
});

test('large-world build explicitly refuses the legacy fixed rigid-body terrain instead of silently losing collision',()=>{
  const w=createWorld({THREE,headless:true});
  w.physics={};
  assert.throws(()=>w.largeWorld.build({areaSquareMiles:1000}), /full-map rigid-body physics is not supported/i);
  assert.equal(w.largeWorld.current,null);
});

test('terrain is ready before a fast traveller gets there, kept for turning back, and never more than allowed',(t)=>{
  let now=10_000;t.mock.method(performance,'now',()=>now);
  const {world,api}=fixture();
  const m=api.build({areaSquareMiles:1000,seed:7});settle(m);
  const live=new Set<any>();const watch=()=>{for(const o of m.root.children)if(!live.has(o.geometry)){live.add(o.geometry);o.geometry.addEventListener('dispose',()=>live.delete(o.geometry));}};
  let x=0,holes=0,most=0;
  const go=(speed:number,frames:number)=>{for(let i=0;i<frames;i++){now+=1000/60;x+=speed/60;world.me.pos.set(x,0,0);m.update();watch();const s=m.stats();if(s.terrainChunks<s.desired)holes++;most=Math.max(most,s.spares);assert.ok(s.terrainChunks<=s.maxChunks&&s.spares<=s.maxSpares);}};
  go(60,1200);
  const there=m.stats();assert.equal(holes,0,'no frame with a hole at 60 m/s');assert.ok(there.prepared>30&&there.sparesUsed>30,JSON.stringify(there));
  // back over the line that was just crossed: what was shown a moment ago is not made again
  const line=m.bounds.minX+Math.round((x-m.bounds.minX)/m.chunkMeters)*m.chunkMeters;
  go(60,Math.ceil((line+5-x>0?line+5-x:line+m.chunkMeters+5-x)));go(0,200);const before=m.stats();x-=10;go(0,1);const after=m.stats();
  assert.notEqual(after.center.key,before.center.key);assert.ok(after.sparesUsed-before.sparesUsed>=9);assert.equal(after.terrainChunks,after.desired);assert.equal(holes,0);
  // what was made in slices is the same as what is made at once
  go(0,200);const {x:cx,z:cz}=m.stats().center,again=fixture(),n=again.api.build({areaSquareMiles:1000,seed:7});n.update([x,0]);
  assert.deepEqual(geomSignature(find(m,cx,cz)),geomSignature(find(n,cx,cz)));
  // a jump is no journey: nothing is kept or made ahead for it
  now+=17;x=20_000;world.me.pos.set(x,0,0);m.update();assert.equal(m.stats().spares,0);assert.equal(m.stats().ahead,null);
  watch();m.dispose();again.api.dispose();assert.equal(live.size,0,'every shown mesh was released in the end');
});

test('terrain edits discard predictive spares and old meshes before revisiting an edited region', t=>{
  let now=0;t.mock.method(performance,'now',()=>now);
  const {world,api}=fixture(),m=api.build({areaSquareMiles:1,seed:23,relief:0,baseHeight:0,chunkMeters:64,detailStep:2,viewRings:1});
  const initial=m.stats().center;
  const c=m.describeChunk(initial.x,initial.z),left=m.describeChunk(initial.x-1,initial.z),right=m.describeChunk(initial.x+1,initial.z);
  const visit=(x:number,z:number)=>{now+=17;world.me.pos.set(x,0,z);m.update();};
  for(let i=0;i<30;i++)visit(c.center.x,c.center.z);
  const before=find(m,left.x,left.z);assert.ok(before);
  for(let i=0;i<30;i++)visit(right.center.x,right.center.z);
  assert.ok(m.stats().spares>0);assert.ok(!find(m,left.x,left.z));
  const {x,z}=left.center;assert.equal(world.groundAt(x,z),0);
  assert.ok(m.edits.dig({at:[x,z],radius:6,depth:2})>0);
  assert.equal(m.stats().spares,0,'all potentially stale prefetched geometry is evicted');
  assert.equal(world.groundAt(x,z),-2);
  for(let i=0;i<30;i++)visit(left.center.x,left.center.z);
  const replacement=find(m,left.x,left.z);assert.ok(replacement);assert.notEqual(replacement,before);
  const p=replacement.geometry.attributes.position;let found=false;
  for(let i=0;i<replacement.userData.largeWorldTerrain.topCount;i++){
    if(p.getX(i)+replacement.position.x===x&&p.getZ(i)+replacement.position.z===z){assert.equal(p.getY(i),-2);found=true;}
  }
  assert.ok(found);m.dispose();assert.equal(m.stats().spares,0);
});
