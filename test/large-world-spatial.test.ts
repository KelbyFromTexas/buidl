import assert from 'node:assert/strict';
import {test} from 'node:test';
import {performance} from 'node:perf_hooks';
import * as THREE from 'three';
import {createLargeWorldSpatial} from '../engine/large-world-spatial.js';

const box=(x:number,z:number,w=1,d=1)=>new THREE.Box3(new THREE.Vector3(x,0,z),new THREE.Vector3(x+w,2,z+d));
const keys=(result:Array<[unknown,unknown]>|null)=>result?.map(([key])=>key)??null;
const brute=(source:Map<number,THREE.Box3>,x0:number,z0:number,x1:number,z1:number)=>{
  const out:number[]=[];
  for(const [id,b] of source)if(b.max.x>=x0&&b.min.x<=x1&&b.max.z>=z0&&b.min.z<=z1)out.push(id);
  return out;
};
function rng(seed:number){return()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};}

test('inclusive XZ grid handles negative coordinates, boundaries, wide bodies, dynamic relocation and insertion order',()=>{
  const index=createLargeWorldSpatial({cellSize:8,maxCellsPerEntry:2,maxLinks:3});
  const a=box(-16,-9,8,9), b=box(-4,-4,2,2), all=box(-25000,-25000,50000,50000), c=box(8,8,1,1);
  assert.ok(index.set('a',a));assert.ok(index.set('wide',all));assert.ok(index.set('b',b));assert.ok(index.set('c',c));
  assert.deepEqual(keys(index.queryAt(-8,0)),['a','wide']); // exact seam and closed AABB
  assert.deepEqual(keys(index.queryAt(-3,-3)),['wide','b']);
  assert.deepEqual(keys(index.queryAt(8,8)),['wide','c']);
  const stats=index.stats();assert.ok(stats.wide>=2);assert.ok(stats.links<=stats.limits.maxLinks);
  b.translate(new THREE.Vector3(20,0,20));index.set('b',b);
  assert.deepEqual(keys(index.queryAt(-3,-3)),['wide']);
  assert.deepEqual(keys(index.query(0,0,24,24)),['wide','b','c']); // updating never reorders
  index.delete('wide');index.set('wide',all);
  assert.deepEqual(keys(index.query(0,0,24,24)),['b','c','wide']); // delete/reinsert follows Map order
  index.clear();
  assert.deepEqual(index.query(-1,-1,1,1),[]);assert.equal(index.stats().links,0);
});

test('seeded randomized search matches brute-force on the full 50.9 km square including fallback scans',()=>{
  const rand=rng(202603),index=createLargeWorldSpatial({cellSize:16,maxCellsPerEntry:32,maxQueryCells:64}),solids=new Map<number,THREE.Box3>();
  const half=25_445.96289363;
  for(let i=0;i<3500;i++){
    const x=(rand()*2-1)*half,z=(rand()*2-1)*half,b=box(x,z,1+rand()*20,1+rand()*20);
    solids.set(i,b);
  }
  // A large but valid structure spanning many sectors must remain indexable.
  solids.set(3500,box(-7000,-4000,14000,8000));
  assert.equal(index.rebuild(solids),true);
  for(let i=0;i<1300;i++){
    const x=(rand()*2-1)*half,z=(rand()*2-1)*half,r=i%5?rand()*22:rand()*800;
    assert.deepEqual(keys(index.queryAt(x,z,r)),brute(solids,x-r,z-r,x+r,z+r));
    if(i%20===0){
      const id=i,b=solids.get(id)!;b.translate(new THREE.Vector3(30000*(rand()-.5),0,50000*(rand()-.5)));
      assert.ok(index.set(id,b));
      assert.deepEqual(keys(index.queryAt(b.min.x,b.min.z)),brute(solids,b.min.x,b.min.z,b.min.x,b.min.z));
    }
  }
  assert.deepEqual(keys(index.query(-60_000,-60_000,60_000,60_000)),[...solids.keys()]);
  assert.equal(index.stats().lastQuery.scanned,true);
});

test('segment and square-footprint swept broadphase reject diagonal near-misses without dropping endpoint/tangent hits',()=>{
  const index=createLargeWorldSpatial({cellSize:4,maxQueryCells:8});
  index.set('center',box(-1,-1,2,2));index.set('rectangle-only',box(5,-5,2,2));
  index.set('tangent',box(2,3,1,1));index.set('radius-hit',box(-5,-3.8,1,.4));
  index.set('endpoint',box(9,9,1,1));
  assert.deepEqual(keys(index.querySegment(-10,-10,10,10)),['center','tangent','endpoint']);
  assert.deepEqual(keys(index.querySegment(-10,-10,10,10,1.3)),['center','tangent','radius-hit','endpoint']);
  assert.deepEqual(keys(index.querySegment(0,0,0,0)),['center']);
  assert.deepEqual(keys(index.querySegment(-10,10,10,-10)),['center','rectangle-only']);
  assert.equal(index.querySegment(NaN,0,1,1),null);
});

test('capacity or malformed bounds explicitly degrade to caller brute force until complete rebuild',()=>{
  const index=createLargeWorldSpatial({maxEntries:2,maxLinks:1});
  const source=new Map([[1,box(0,0)],[2,box(1,1)],[3,box(2,2)]]);
  assert.equal(index.set(1,source.get(1)),true);
  assert.equal(index.set(2,source.get(2)),true);
  assert.equal(index.set(3,source.get(3)),false);
  assert.equal(index.complete,false);assert.equal(index.queryAt(1,1),null);
  let calls=0;assert.equal(index.visitMoving({x:0,z:0},1,()=>calls++),false);assert.equal(calls,0);
  source.delete(3);assert.equal(index.rebuild(source),true);
  assert.equal(index.complete,true);assert.deepEqual(keys(index.query(0,0,2,2)),[1,2]);
  const invalid=box(0,0);invalid.max.x=NaN;
  assert.equal(index.set(2,invalid),false);assert.equal(index.query(0,0,1,1),null);
  assert.equal(index.rebuild(source),true);assert.deepEqual(keys(index.query(0,0,2,2)),[1,2]);
  assert.equal(index.query(2,2,1,1),null);
});

test('mutating collision visitor discovers newly reachable boxes, exactly in legacy Map order',()=>{
  const source=new Map([
    ['earlier',box(5,0,1,1)],
    ['first',box(0,0,1,1)],
    ['initial-but-no-longer-reaching',box(0,0,1,1)],
    ['second',box(5,0,1,1)],
    ['third',box(10,0,1,1)],
  ]);
  const initial=()=>({x:.4,z:.4});
  function run(pos:ReturnType<typeof initial>,visit:(handle:(k:string,b:THREE.Box3)=>void)=>void){
    const hits:string[]=[];
    visit((k,b)=>{
      if(pos.x<b.min.x||pos.x>b.max.x||pos.z<b.min.z||pos.z>b.max.z)return;
      hits.push(k);pos.x+=5;
    });
    return {hits,pos};
  }
  const baseline=run(initial(),fn=>{for(const [k,b]of source)fn(k,b);});
  const index=createLargeWorldSpatial({cellSize:4});assert.equal(index.rebuild(source),true);
  const state=initial(),actual=run(state,fn=>{assert.equal(index.visitMoving(state,0,fn),true);});
  assert.deepEqual(actual,baseline);
  assert.deepEqual(actual,{hits:['first','second','third'],pos:{x:15.4,z:.4}});
  // A long adversarial chain triggers bounded requery fallback, not a missed wall.
  source.clear();
  for(let i=0;i<100;i++)source.set(String(i),box(i*5,0));
  assert.ok(index.rebuild(source));
  const chained=initial(),long=run(chained,fn=>{assert.ok(index.visitMoving(chained,0,fn));});
  assert.deepEqual(long,run(initial(),fn=>{for(const [k,b]of source)fn(k,b);}));
  assert.equal(long.hits.length,100);
});

test('camera-relative model matrix preserves millimeter motion at the ±25.45km boundary; tile vertices stay local',()=>{
  const edge=Math.sqrt(1000)*1609.344/2;
  assert.ok(Math.abs(edge-25445.9628936301)<1e-6);
  const anchor=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(.06,.1,.06));
  const camera=new THREE.PerspectiveCamera();
  anchor.position.set(edge,2,-edge);mesh.position.set(.005,0,.008);anchor.add(mesh);
  camera.position.set(edge-.75,2,-edge+3);
  camera.updateMatrixWorld();anchor.updateMatrixWorld(true);
  const view=new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);
  const position=new THREE.Vector3().setFromMatrixPosition(view);
  assert.ok(Math.abs(position.x-.755)<1e-9);
  assert.ok(Math.abs(position.z+2.992)<1e-9);
  const oldX=position.x;
  mesh.position.x+=.001;anchor.updateMatrixWorld(true);
  view.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);position.setFromMatrixPosition(view);
  assert.ok(Math.abs(position.x-oldX-.001)<1e-9);
  // f32 projection of camera-relative values resolves the same sub-centimeter
  // motion even when a world-global Float32 translation might quantize it.
  assert.ok(Math.abs(Math.fround(position.x)-Math.fround(oldX)-.001)<1e-6);
  const local=mesh.geometry.attributes.position.array as Float32Array;
  assert.ok(Math.max(...Array.from(local,Math.abs))<.1);
  mesh.geometry.dispose();
});

test('spatial query benchmark on 20,000 active boxes: report timings and assert far fewer inspections versus brute',t=>{
  const rand=rng(717),solids=new Map<number,THREE.Box3>(),index=createLargeWorldSpatial({cellSize:16});
  for(let i=0;i<20_000;i++)solids.set(i,box((rand()-.5)*2000,(rand()-.5)*2000,2+rand()*8,2+rand()*8));
  const buildStart=performance.now();assert.ok(index.rebuild(solids));const buildMs=performance.now()-buildStart;
  const points=Array.from({length:1200},()=>[(rand()-.5)*2000,(rand()-.5)*2000] as const);
  let checked=0;const a=performance.now();
  const fast=points.map(([x,z])=>{const r=keys(index.queryAt(x,z,4));checked+=index.stats().lastQuery.checks;return r;});
  const indexedMs=performance.now()-a,b=performance.now();
  const slow=points.map(([x,z])=>brute(solids,x-4,z-4,x+4,z+4));const bruteMs=performance.now()-b;
  assert.deepEqual(fast,slow);
  const full=points.length*solids.size;assert.ok(checked<full/50);
  t.diagnostic(JSON.stringify({buildMs,indexedMs,bruteMs,indexChecks:checked,bruteChecks:full,stats:index.stats()}));
});
