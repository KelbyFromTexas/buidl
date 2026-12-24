import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createLargeWorld } from '../engine/large-world.js';
import { createLargeWorldRegions } from '../engine/large-world-regions.js';
import { CURATED_ASSETS } from '../engine/curated-assets-catalog.js';

function fixture(seed=77,headless=true) {
  const scene=new THREE.Scene(),solids=new Map<any,THREE.Box3>();
  let height:(x:number,z:number)=>number=()=>0;
  const active=new Set<any>(),loads:any[]=[],releases:any[]=[];
  const world:any={THREE,scene,solids,headless:true,me:{pos:new THREE.Vector3()},ground(f:any){const old=height;height=f;return old;},
    groundAt(x:number,z:number){return height(x,z);},add(o:any){scene.add(o);return o;},remove(o:any){o.removeFromParent();},
    addSolid(o:any){o.updateWorldMatrix(true,true);solids.set(o,new THREE.Box3().setFromObject(o));},removeSolid(o:any){solids.delete(o);},
    curated:{list:()=>CURATED_ASSETS,model(id:string,opts:any){const model=new THREE.Group();model.position.set(opts.at[0],opts.y,opts.at[1]);model.userData={id,opts};loads.push(model);active.add(model);return model;},
      release(model:any){active.delete(model);model?.removeFromParent();releases.push(model);}}};
  const large=createLargeWorld(world),terrain=large.build({areaSquareMiles:1000,seed,chunkMeters:256,detailStep:4});
  world.headless=headless;
  return {world,terrain,active,loads,releases,close(){terrain.dispose();}};
}
function warm(regions:any,at:[number,number]){for(let i=0;i<15;i++)regions.update(at);}
const position=(c:any)=>[c.center.x,c.center.z] as [number,number];

test('regions follow the actual zero-based terrain grid at negative coordinates and world edge; scatter independent of travel order',()=>{
  const a=fixture(123),b=fixture(123),c=fixture(124);
  const managers=[a,b,c].map(f=>createLargeWorldRegions(f.world,f.terrain));
  for(const r of managers){
    r.scatter({id:'rocks',kind:'rock',count:12,scale:[.8,1.4],persistent:true});
    r.scatter({id:'trees',kind:'tree',count:7,biomes:['grassland','woodland']});
  }
  const site=a.terrain.chunkAt(-8412,-6200)!;
  assert.equal(site.key,site.x+':'+site.z);
  const edge=a.terrain.chunkAt(a.terrain.bounds.maxX,a.terrain.bounds.maxZ)!;
  assert.equal(edge.x,a.terrain.bounds.columns-1);
  warm(managers[0],[0,0]);warm(managers[0],[-8412,-6200]);
  warm(managers[1],position(a.terrain.describeChunk(edge.x,edge.z)));
  warm(managers[1],[-8412,-6200]);
  const expected=managers[0].describe(site.x,site.z);
  assert.ok(expected.length>=12);assert.deepEqual(expected,managers[1].describe(site.x,site.z));
  assert.notDeepEqual(expected,managers[2].describe(site.x,site.z));
  assert.ok(expected.every(p=>p.id.includes('@'+site.key+':')&&a.terrain.chunkAt(p.at[0],p.at[1])?.key===site.key));
  const ids=expected.map(p=>p.id);assert.equal(new Set(ids).size,ids.length);
  warm(managers[0],[a.terrain.bounds.maxX,a.terrain.bounds.maxZ]);
  assert.ok(managers[0].stats().activeChunks<=9);
  assert.equal(managers[0].stats().activeProps<=9*19,true);
  for(const r of managers){assert.equal(r.stats().deltaCount,0);r.dispose();}
  for(const f of [a,b,c])f.close();
});

test('rapid 1000-square-mile traversal caps loaded chunks and physical solids; explicit near collision and deletion are deterministic',()=>{
  const f=fixture(),r=createLargeWorldRegions(f.world,f.terrain);
  r.register({id:'near-cache',at:[3,2],kind:'box',size:[2,2,2],solid:true,persistent:true});
  r.register({id:'scenery',at:[2,4],kind:'rock'});
  r.register({id:'remote-cache',at:[-16800,-16000],kind:'box',solid:true,persistent:true});
  r.scatter({id:'stones',kind:'rock',count:24,solid:true});
  warm(r,[0,0]);
  assert.ok([...f.world.solids.keys()].some((x:any)=>x.name==='region-solid:near-cache'));
  assert.ok(![...f.world.solids.keys()].some((x:any)=>x.name==='region-solid:remote-cache'||x.name==='region-solid:scenery'));
  assert.ok(f.world.solids.size<=64);
  r.patch('near-cache',{removed:true,activated:true,value:'opened'});
  assert.ok(![...f.world.solids.keys()].some((x:any)=>x.name==='region-solid:near-cache'));
  assert.deepEqual(r.state('near-cache'),{removed:true,activated:true,value:'opened'});
  for(let i=0;i<100;i++){
    const x=f.terrain.bounds.minX+(i/99)*f.terrain.bounds.width,z=f.terrain.bounds.maxZ-((i*31%100)/99)*f.terrain.bounds.height;
    const stats=r.update([x,z]);
    assert.ok(stats.activeChunks<=25);assert.ok(stats.activeProps<=1200);
    assert.ok(stats.colliders<=64);assert.equal(stats.colliders,f.world.solids.size);
    for(const mesh of f.world.solids.keys())assert.ok(Math.hypot(mesh.position.x-x,mesh.position.z-z)<127,'old-region collider leaked');
  }
  warm(r,[-16800,-16000]);assert.ok([...f.world.solids.keys()].some((x:any)=>x.name==='region-solid:remote-cache'));
  warm(r,[0,0]);assert.ok(![...f.world.solids.keys()].some((x:any)=>x.name==='region-solid:near-cache'));
  r.patch('near-cache',{removed:false,activated:false,value:null});assert.deepEqual(r.state('near-cache'),{});
  assert.ok([...f.world.solids.keys()].some((x:any)=>x.name==='region-solid:near-cache'));
  r.dispose();r.dispose();assert.equal(f.world.solids.size,0);assert.equal(r.stats().activeChunks,0);
  f.close();
});

test('sparse region deltas restore after unloading or restart; invalid identities, foreign IDs and cap overflow cannot mutate the save',()=>{
  const a=fixture(),b=fixture(),wrong=fixture(99);
  const managers=[a,b,wrong].map(f=>createLargeWorldRegions(f.world,f.terrain));
  for(const r of managers)r.scatter({id:'loot',kind:'box',count:2,persistent:true});
  const r=managers[0],other=managers[1];const cx=99,cz=99;
  const prop=r.describe(cx,cz)[0]!;
  r.patch(prop.id,{removed:true,value:7});
  const saved=r.snapshot(),json=JSON.stringify(saved);
  assert.ok(Buffer.byteLength(json)<4096);
  warm(r,[0,0]);warm(r,[20000,20000]);assert.deepEqual(r.state(prop.id),{removed:true,value:7});
  other.restore(JSON.parse(json));assert.deepEqual(other.state(prop.id),{removed:true,value:7});
  assert.deepEqual(other.snapshot(),saved);
  assert.throws(()=>managers[2].restore(saved),/does not match/);
  const corrupt=JSON.parse(json);corrupt.regions[0][1][0][0]='unknown';
  assert.throws(()=>other.restore(corrupt),/Unknown persistent prop/);assert.deepEqual(other.snapshot(),saved);
  assert.throws(()=>r.patch('invalid',{removed:true}),/not registered/);
  assert.throws(()=>r.patch(prop.id,{value:'x'.repeat(49)}),/short string/);
  for(let i=0;i<23;i++)r.patch(r.describe(i,0)[0]!.id,{activated:true});
  const full=r.snapshot();assert.equal(r.stats().deltaRegions,24);
  assert.throws(()=>r.patch(r.describe(24,0)[0]!.id,{removed:true}),/limit reached/);
  assert.deepEqual(r.snapshot(),full);
  for(const manager of managers)manager.dispose();for(const f of [a,b,wrong])f.close();
});

test('instanced local meshes dispose on eviction; curated payloads load only near, and release independently of fallback visuals',()=>{
  const f=fixture(34,false),r=createLargeWorldRegions(f.world,f.terrain);
  r.register({id:'utility',at:[4,5],kind:'curated',asset:'utility-box-02',solid:true,persistent:true});
  r.register({id:'far-drum',at:[500,500],kind:'curated',asset:'barrel-03'});
  r.scatter({id:'trees',kind:'tree',count:8});
  r.scatter({id:'rocks',kind:'rock',count:6});
  warm(r,[0,0]);
  assert.equal(f.loads.length,1);assert.equal(f.active.size,1);assert.equal(r.stats().curated,1);
  const meshes:any[]=[];f.world.scene.traverse((o:any)=>{if(o.isInstancedMesh)meshes.push(o);});
  assert.ok(meshes.length>0);assert.ok(meshes.length<=25*5);
  const disposed=new Set<any>(),geometries=new Set<any>();
  let geometryDisposes=0;
  for(const mesh of meshes){
    mesh.addEventListener('dispose',()=>disposed.add(mesh));
    if(!geometries.has(mesh.geometry)){geometries.add(mesh.geometry);mesh.geometry.addEventListener('dispose',()=>geometryDisposes++);}
  }
  const callback=f.loads[0].userData.opts.onLoad;
  callback(); // real model arrival hides its batched fallback; late callback after unload must be harmless
  const before=r.stats();assert.ok(before.colliders>=1);
  r.update([18000,-9000]);callback();
  assert.equal(f.active.size,0);assert.equal(f.releases.length,1);assert.equal(disposed.size,meshes.length);
  assert.equal(geometryDisposes,0,'shared bounded templates stay reusable until region manager disposal');
  warm(r,[500,500]);assert.equal(f.active.size,1);assert.equal(f.loads.at(-1).userData.id,'barrel-03');
  r.dispose();assert.equal(f.active.size,0);assert.equal(geometryDisposes,geometries.size);
  assert.equal(f.world.solids.size,0);
  assert.ok(!f.world.scene.children.some((o:any)=>o.name==='large-world:regions'));
  f.close();
});

test('region catalog and state bounds reject malformed or uncontrolled data',()=>{
  const f=fixture(),r=createLargeWorldRegions(f.world,f.terrain);
  assert.throws(()=>r.register({kind:'box',at:[0,0]}),/Invalid/);
  assert.throws(()=>r.register({id:'huge',at:[0,0],kind:'box',size:[100,1,2]}),/size/);
  assert.throws(()=>r.register({id:'outside',at:[1e6,0],kind:'marker'}),/outside/);
  assert.throws(()=>r.register({id:'unsafe',at:[0,0],kind:'curated',asset:'https://evil.example/model.glb'}),/Unknown curated/);
  r.register({id:'one',at:[0,0],kind:'box'});
  assert.throws(()=>r.register({id:'one',at:[0,0],kind:'box'}),/Duplicate/);
  r.scatter({id:'cap',kind:'tree',count:24});
  assert.throws(()=>r.scatter({id:'extra',kind:'rock',count:1}),/exceeds/);
  assert.throws(()=>r.patch('one',{removed:true}),/not registered/);
  r.dispose();f.close();
});
