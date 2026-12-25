import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createLargeWorld} from '../engine/large-world.js';
import {createDecals} from '../engine/decals.js';
import {createTerrainBlend,terrainBlendWeights} from '../engine/terrain-blend.js';

function fixture(headless=false){
  let ground=(x:number,z:number)=>x*.1+z*.04;
  const world={headless,THREE:T,scene:new T.Scene(),me:{pos:new T.Vector3()},graphics:{tier:'high'},
    ground(f:any){const before=ground;ground=f;return before;},groundAt(x:number,z:number){return ground(x,z);},
    add(o:T.Object3D){this.scene.add(o);},remove(o:T.Object3D){o.removeFromParent();}};
  return {world,api:createLargeWorld(world)};
}
const terrainMesh=(m:any,x:number,z:number)=>m.root.children.find((o:any)=>o.userData.largeWorldTerrain?.x===x&&o.userData.largeWorldTerrain?.z===z);
function settle(m:any,at:any){
  for(let i=0;i<100&&(m.stats().pending||m.stats().vegetation?.pending);i++){
    m.update(at);const v=m.stats().vegetation;if(v){assert.ok(v.lastBuilt<=v.maxCellsPerUpdate);assert.ok(v.cells<=v.maxCells);assert.ok(v.instances<=v.maxInstances);}
  }
  assert.equal(m.stats().pending,0);if(m.stats().vegetation)assert.equal(m.stats().vegetation.pending,0);
}
const signature=(m:any)=>m.vegetation.root.children.map((mesh:any)=>({name:mesh.name,count:mesh.count,matrices:[...mesh.instanceMatrix.array.slice(0,mesh.count*16)],colors:[...mesh.instanceColor?.array.slice(0,mesh.count*3)??[]]})).sort((a:any,b:any)=>a.name.localeCompare(b.name));

test('blended terrain shares exact world UV/weights on adjacent and mixed LOD edges, unchanged height and bounded buffers',()=>{
  const {world,api}=fixture(),legacy=fixture(true);
  const m=api.build({areaSquareMiles:1000,chunkMeters:64,detailStep:2,viewRings:2,seed:5,terrainBlend:true,vegetation:{density:32,rings:2}});
  const n=legacy.api.build({areaSquareMiles:1000,chunkMeters:64,detailStep:2,viewRings:2,seed:5});
  settle(m,[0,0]);
  const {x,z}=m.stats().center,a=terrainMesh(m,x,z),b=terrainMesh(m,x+1,z),c=terrainMesh(m,x+2,z);
  assert.ok(a&&b&&c);
  const ar=a.userData.largeWorldTerrain,br=b.userData.largeWorldTerrain,cr=c.userData.largeWorldTerrain;
  const data=(o:any,index:number)=>[...o.geometry.attributes.uv.array.slice(index*2,index*2+2),...o.geometry.attributes.terrainWeight.array.slice(index*3,index*3+3)];
  for(let row=0;row<ar.rows;row++)assert.deepEqual(data(a,row*ar.cols+ar.cols-1),data(b,row*br.cols));
  for(let row=0;row<cr.rows;row++)assert.deepEqual(data(b,Math.min(row*2,br.rows-1)*br.cols+br.cols-1),data(c,row*cr.cols));
  for(const [x,z] of [[0,0],[51.37,22.71],[-14000,20000]])assert.equal(m.heightAt(x,z),n.heightAt(x,z));
  for(const w of [terrainBlendWeights(0,0,0,0),terrainBlendWeights(1,1,200,1),terrainBlendWeights(.6,.2,40,.5)]) {
    assert.ok(w.every(v=>v>=0&&v<=1));assert.ok(Math.abs(w.reduce((a,b)=>a+b,0)-1)<1e-6);
  }
  assert.throws(()=>api.build({terrainBlend:true,surface:'meadow-grass'}));assert.equal(api.current,m);
  assert.throws(()=>api.build({vegetation:{density:1000}}));assert.equal(api.current,m);
  assert.equal(m.stats().terrainBlend,'fallback');assert.ok(world.scene.children.includes(m.root));
  api.dispose();legacy.api.dispose();assert.equal(world.scene.children.length,0);
});

test('asynchronous terrain map activation preserves extensions registered while loading and does not revive disposed materials',async()=>{
  const maps:T.Texture[]=[];let done!:()=>void;
  const wait=new Promise<void>(resolve=>{done=resolve;});
  const world={THREE:T,headless:false,curated:{texture(){const t=new T.Texture();t.userData.curatedStatus='loading';maps.push(t);return t;},ready:()=>wait}};
  const mat=createTerrainBlend(world,{distance:90}),old=mat.onBeforeCompile,key=mat.customProgramCacheKey;
  let wrapperCalls=0;
  const wrap=(shader:any,renderer:any)=>{wrapperCalls++;old.call(mat,shader,renderer);};
  mat.onBeforeCompile=wrap;mat.customProgramCacheKey=()=>key.call(mat)+'-extension';
  assert.equal(mat.customProgramCacheKey(),'terrain-blend-fallback-extension');
  const late=createTerrainBlend(world);late.dispose();
  for(const t of maps)t.userData.curatedStatus='ready';
  done();await wait;await Promise.resolve();
  assert.equal(mat.onBeforeCompile,wrap);assert.equal(mat.customProgramCacheKey(),'terrain-blend-v2-extension');
  assert.equal(mat.userData.terrainBlendStatus,'ready');assert.equal(late.userData.terrainBlendStatus,'loading');
  const shader={uniforms:{},vertexShader:`#include <common>
#include <uv_vertex>`,fragmentShader:`#include <common>
#include <color_fragment>
#include <roughnessmap_fragment>
#include <normal_fragment_maps>`};
  mat.onBeforeCompile(shader as any,null as any);
  assert.equal(wrapperCalls,1);assert.ok(shader.fragmentShader.includes('terrainNoise'));assert.ok(shader.fragmentShader.includes('textureGrad'));
  assert.equal(Object.keys(shader.uniforms).length,10);
  mat.dispose();for(const t of maps)t.dispose();
});

test('dense instancing is deterministic across teleports, bounded, adaptive, and releases buffers',()=>{
  const {world,api}=fixture(),b=fixture();
  const opts={areaSquareMiles:1000,chunkMeters:64,detailStep:4,viewRings:1,seed:711,vegetation:{density:64,rings:2,cellsPerUpdate:2}};
  const m=api.build(opts),n=b.api.build(opts);
  settle(m,[0,0]);settle(n,[0,0]);
  assert.equal(m.stats().vegetation.cells,25);assert.ok(m.stats().vegetation.instances>500);
  const first=signature(m);assert.deepEqual(first,signature(n));
  assert.ok(m.vegetation.root.children.every((o:any)=>o.isInstancedMesh&&o.userData.visualOnly&&!o.castShadow));
  let evicted=0,geometryDisposed=0,materialsDisposed=0;
  const meshes=m.vegetation.root.children;
  for(const mesh of meshes)mesh.addEventListener('dispose',()=>evicted++);
  meshes[0].geometry.addEventListener('dispose',()=>geometryDisposed++);
  meshes[0].material.addEventListener('dispose',()=>materialsDisposed++);
  m.update([20000,-20000]);settle(m,[20000,-20000]);assert.equal(evicted,25);
  assert.ok(m.stats().vegetation.peakCells<=25);
  m.update([0,0]);settle(m,[0,0]);assert.deepEqual(signature(m),first);
  world.graphics.tier='low';m.update([0,0]);settle(m,[0,0]);assert.equal(m.stats().vegetation.cells,9);
  world.graphics.tier='high';m.update([0,0]);settle(m,[0,0]);assert.deepEqual(signature(m),first);
  api.dispose();assert.equal(geometryDisposed,1);assert.equal(materialsDisposed,1);assert.equal(m.stats().vegetation.cells,0);b.api.dispose();
  const h=fixture(true),hm=h.api.build(opts);assert.equal(hm.stats().vegetation.instances,0);assert.equal(hm.root.children.length,0);h.api.dispose();
});

test('vegetation exclusion pads are bounded, copied and deterministic; grass stays away from building and road',()=>{
  const {api}=fixture(),other=fixture();
  const exclusions=[{at:[0,0],size:[6,8]},{at:[11,3],size:[3,30]}];
  const opts={areaSquareMiles:1000,chunkMeters:64,detailStep:4,viewRings:1,seed:7,vegetation:{density:64,rings:2,exclusions}};
  const m=api.build(opts),n=other.api.build(opts);
  exclusions[0].at[0]=100;exclusions[1].size[0]=99999;exclusions.push({at:[0,0],size:[10000,10000]});
  settle(m,[0,0]);settle(n,[0,0]);assert.deepEqual(signature(m),signature(n));
  let count=0;const matrix=new T.Matrix4();
  for(const mesh of m.vegetation.root.children){
    for(let i=0;i<mesh.count;i++){
      mesh.getMatrixAt(i,matrix);const x=matrix.elements[12]+mesh.position.x,z=matrix.elements[14]+mesh.position.z;
      assert.ok(Math.abs(x)>4.2||Math.abs(z)>5.2);assert.ok(Math.abs(x-11)>2.7||Math.abs(z-3)>16.2);count++;
    }
  }
  assert.ok(count>0);
  for(const bad of [Array(65).fill({at:[0,0],size:[1,1]}),[{at:[0,NaN],size:[1,1]}],[{at:[0,0],size:[-1,1]}],[{at:[0,0],size:[1,1],unknown:true}]]){
    assert.throws(()=>api.build({vegetation:{exclusions:bad}}));assert.equal(api.current,m);
  }
  api.dispose();other.api.dispose();
});

test('ground/planar decals conform, pool reuse and FIFO eviction bound GPU resources, cleanup is idempotent',()=>{
  const {world}=fixture(),d=createDecals(world);
  const id=d.add({at:[4,0,2],size:[2,3],ground:true,rotation:.4,kind:'moss'});
  let first=d.root.children[0] as T.Mesh;
  const p=first.geometry.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i)+first.position.x,z=p.getZ(i)+first.position.z,y=p.getY(i)+first.position.y;
    assert.ok(Math.abs(y-world.groundAt(x,z)-.035)<1e-6);
  }
  const mat=first.material as T.MeshStandardMaterial;
  assert.equal(mat.depthTest,true);assert.equal(mat.depthWrite,false);assert.equal(mat.polygonOffset,true);
  assert.equal(d.remove(id),true);assert.equal(d.remove(id),false);assert.equal(first.visible,false);
  const id2=d.add({at:[0,1,0],normal:[1,0,0],kind:'scuff',lifetime:1});
  assert.equal(d.root.children[0],first);assert.equal(d.stats().pooled,1);
  assert.ok(Math.abs(p.getX(0)-.012)<1e-6);
  d.update(.5);assert.equal(d.stats().active,1);d.update(.5);assert.equal(d.stats().active,0);assert.equal(d.remove(id2),false);
  const ids=Array.from({length:110},()=>d.add({at:[0,0,0],kind:'dirt'}));
  assert.equal(d.stats().active,96);assert.equal(d.stats().pooled,96);assert.equal(d.root.children.length,96);assert.equal(d.remove(ids[0]),false);
  let freed=0;for(const o of d.root.children as T.Mesh[])o.geometry.addEventListener('dispose',()=>freed++);
  assert.throws(()=>d.add({at:[0,0,0],normal:[0,0,0]}));assert.equal(d.stats().active,96);
  d.clear();assert.equal(d.stats().active,0);assert.equal(d.stats().pooled,96);
  d.dispose();d.dispose();assert.equal(freed,96);assert.equal(d.stats().pooled,0);assert.equal(world.scene.children.length,0);
  const h=createDecals(fixture(true).world);h.add({at:[0,0,0]});assert.equal(h.root.children.length,0);assert.equal(h.stats().textures,0);h.dispose();
});

test('wind uniforms freeze under reduced motion, stay GPU-portable, and invalidation rebuilds only touched cells',()=>{
  const {world,api}=fixture();const opts={areaSquareMiles:.01,chunkMeters:64,detailStep:4,viewRings:1,seed:77,vegetation:{density:48,rings:2,sway:.65,windSpeed:2}};
  const m=api.build(opts);settle(m,[0,0]);
  const root=m.vegetation.root,material=root.children[0].material;
  const effect=material.gpu.effects.find((e:any)=>e.name==='streamedGrass');assert.ok(effect);
  const v=effect.values, matrices=signature(m);
  (world as any).time=2;m.update([0,0]);assert.equal(v.time.value,2);
  world.graphics.tier='low';(world.graphics as any).reducedMotion=true;(world as any).time=8;m.update([0,0]);assert.equal(v.time.value,2);assert.equal(v.amplitude.value,.65*.45);
  world.graphics.tier='high';(world.graphics as any).reducedMotion=false;m.update([0,0]);settle(m,[0,0]);assert.equal(v.time.value,8);assert.deepEqual(signature(m),matrices);
  assert.throws(()=>api.build({...opts,vegetation:{sway:2}}));assert.throws(()=>api.build({...opts,vegetation:{windSpeed:NaN}}));
  const cells=m.stats().vegetation.cells;m.vegetation.invalidate({minX:.1,maxX:.2,minZ:.1,maxZ:.2});assert.equal(m.stats().vegetation.cells,cells-1);settle(m,[0,0]);assert.deepEqual(signature(m),matrices);
  api.dispose();
});
