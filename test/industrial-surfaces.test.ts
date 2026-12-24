import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import { createSurfaces } from '../engine/surfaces.js';
import { industrialKinds, industrialRecipe, industrialTile } from '../engine/industrial-surfaces.js';
import { createWorld } from '../engine/runtime.js';

test('industrial materials expose nine physically mapped presets without altering established scene style',()=>{
 const world=createWorld({THREE:T,headless:true,seed:31});
 const baseline=createWorld({THREE:T,headless:true,seed:31});
 assert.deepEqual(world.surfaces.industrialStats(),{tileSets:0,repeatViews:0,bytes:0});
 for(const kind of industrialKinds) {
  const m=world.surfaces.material(kind);
  assert.ok(m.isMeshStandardMaterial);
  assert.equal(m.map.colorSpace,T.SRGBColorSpace);
  assert.equal(m.normalMap.colorSpace,T.NoColorSpace);
  assert.equal(m.roughnessMap.colorSpace,T.NoColorSpace);
  assert.equal(m.roughnessMap,m.aoMap);assert.equal(m.roughnessMap,m.metalnessMap);
  assert.equal(m.map.image.width,256);assert.equal(m.map.wrapS,T.RepeatWrapping);
  assert.equal(m.map.generateMipmaps,true);
  assert.equal(m.map,world.surfaces.material(kind).map);
  assert.notEqual(m,world.surfaces.material(kind));
 }
 assert.equal(world.scene.environment,null);
 assert.equal(world.rand(),baseline.rand());
 assert.equal(world.surfaces.industrialStats().bytes,9*256*256*4*3);
 assert.equal(world.surfaces.material('dampConcrete',{detail:false}).map,null);
 world.surfaces.dispose();
 assert.equal(world.surfaces.industrialStats().tileSets,0);
});

test('authored wear levels are deterministic, roughness is distinct from metalness, dampness is non-metallic',()=>{
 const a=industrialTile('paintedSteel',.5), b=industrialTile('paintedSteel',.5), c=industrialTile('paintedSteel',1);
 assert.deepEqual(a,b);
 assert.notDeepEqual(a.albedo,c.albedo);
 assert.notDeepEqual(a.orm,c.orm);
 const damp=industrialTile('dampConcrete',.75),dry=industrialTile('concrete',.75);
 let wetR=0, dryR=0, paintMetal=0, steelMetal=0;
 const steel=industrialTile('bareSteel',.5);
 for(let i=0;i<damp.orm.length;i+=4) {
  wetR+=damp.orm[i+1]; dryR+=dry.orm[i+1];
  paintMetal+=a.orm[i+2];steelMetal+=steel.orm[i+2];
  assert.equal(damp.orm[i+2],0);
  assert.ok(damp.normal[i+2]>128);
 }
 assert.ok(wetR < dryR*.85);assert.ok(paintMetal < steelMetal*.4);
 assert.equal(industrialRecipe('concrete',{wear:.51}).wear,.5);
 assert.equal(industrialRecipe('concrete',{wear:Infinity}).wear,.25);
 assert.throws(()=>industrialRecipe('constructor'),/Unknown/);
});

test('meter calibration uses each native box face dimension, leaves original vertex orientation and is idempotent',()=>{
 const surfaces=createSurfaces({THREE:T,scene:new T.Scene()});
 const box=new T.BoxGeometry(6,4,2);
 assert.equal(surfaces.meterUV(box),box);
 const uv=box.getAttribute('uv'), n=box.getAttribute('normal');
 for(let start=0;start<uv.count;start+=4){
  const u:number[]=[],v:number[]=[];
  for(let j=start;j<start+4;j++){u.push(uv.getX(j));v.push(uv.getY(j));}
  const width=Math.abs(n.getX(start))>.5?2:6;
  const height=Math.abs(n.getY(start))>.5?2:4;
  assert.equal(Math.max(...u)-Math.min(...u),width);
  assert.equal(Math.max(...v)-Math.min(...v),height);
 }
 const snapshot=Array.from(uv.array);surfaces.meterUV(box);assert.deepEqual(Array.from(uv.array),snapshot);
 const plane=surfaces.meterUV(new T.PlaneGeometry(10,7));
 assert.equal(Math.max(...Array.from(plane.attributes.uv.array).filter((_,i)=>i%2===0)),10);
 assert.throws(()=>surfaces.meterUV(new T.SphereGeometry()),/supports/);
});

test('repeat views share actual texture source and cap allocation; caller maps are never disposed',()=>{
 const surfaces=createSurfaces({THREE:T,scene:new T.Scene()});
 const base=surfaces.material('ceramicTile'),repeat=surfaces.material('ceramicTile',{meters:[3,4]});
 assert.equal(repeat.map.source,base.map.source);
 assert.deepEqual(repeat.map.repeat.toArray(),[3,4]);
 assert.equal(repeat.map,surfaces.material('ceramicTile',{meters:[3,4]}).map);
 const external=new T.Texture();let externalFreed=0,freed=0;external.addEventListener('dispose',()=>externalFreed++);
 const m=surfaces.material('ceramicTile',{maps:{map:external}});
 assert.equal(m.map,external);
 repeat.map.addEventListener('dispose',()=>freed++);base.map.addEventListener('dispose',()=>freed++);
 for(let i=0;i<95;i++)surfaces.material('ceramicTile',{meters:[i+5,2]});
 assert.equal(surfaces.industrialStats().repeatViews,96);
 assert.throws(()=>surfaces.material('ceramicTile',{meters:[2,5]}),/repeat limit/);
 surfaces.dispose();surfaces.dispose();
 assert.equal(freed,2);assert.equal(externalFreed,0);
});

test('facility probe is an optional lower-radiance indoor reflection; can be restored',()=>{
 const scene=new T.Scene(),s=createSurfaces({THREE:T,scene});
 const indoor=s.environment('facility'),outside=s.environment('daylight');
 function peak(tex:any){return Math.max(...tex.image[2].mipmaps[0].data.map((x:number)=>T.DataUtils.fromHalfFloat(x)));}
 assert.ok(peak(indoor)<peak(outside));
 s.environment(null);assert.equal(scene.environment,null);
});

test('curated concrete scans replace the complete fallback set only after all maps are ready; disposal and failures preserve ownership',async()=>{
 const maps:Map<string,T.Texture>=new Map();
 let finish!:()=>void, promise=new Promise<void>(r=>finish=r);
 const scene=new T.Scene(), curated={
  texture(id:string, options:{repeat:number}) {
   assert.equal(options.repeat,.2);
   if(!maps.has(id)){ const t=new T.Texture();t.userData.curatedStatus='loading';maps.set(id,t); }
   return maps.get(id);
  },ready:()=>promise
 };
 const surfaces=createSurfaces({THREE:T,scene,curated});
 const mat=surfaces.material('concreteStained'), fallback=mat.map;
 const untouched=surfaces.material('concreteStained',{curated:false});
 assert.equal(mat.userData.curatedMaterialStatus,'loading');assert.equal(fallback,untouched.map);
 const gone=surfaces.material('concreteStained');gone.dispose();
 for(const tex of maps.values())tex.userData.curatedStatus='ready';
 finish();await Promise.resolve();await Promise.resolve();
 assert.equal(mat.userData.curatedMaterialStatus,'ready');
 assert.equal(mat.map,maps.get('concrete-damaged-color'));assert.equal(mat.metalness,0);assert.equal(mat.metalnessMap,null);
 assert.equal(gone.map,fallback);
 let freed=0;for(const tex of maps.values())tex.addEventListener('dispose',()=>freed++);
 const failed=surfaces.material('concreteStained');
 maps.get('concrete-damaged-normal')!.userData.curatedStatus='failed';
 await Promise.resolve();await Promise.resolve();
 assert.equal(failed.userData.curatedMaterialStatus,'fallback');assert.equal(failed.map,fallback);
 surfaces.dispose();assert.equal(freed,0);
});
