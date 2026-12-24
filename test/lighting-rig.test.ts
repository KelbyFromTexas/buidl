import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {createLightingRig,packIrradiance} from '../engine/lighting-rig.js';
import {createSurfaces} from '../engine/surfaces.js';

function fixture(){
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(70,1,.1,1000);
  const g={tier:'high',shadows:true};
  const world={THREE:T,scene,camera,renderer:{capabilities:{maxTextureSize:4096}},graphics:{get:()=>g},surfaces:null as any};
  world.surfaces=createSurfaces(world);
  return {world,scene,camera,g,lighting:createLightingRig(world)};
}
test('native two-cascade sun follows bounded quality budget and frustum, preserves existing lights and sky',()=>{
  const {scene,camera,g,lighting,world}=fixture();
  const sky=new T.Color(0x333333);scene.background=sky;
  const custom=new T.PointLight();scene.add(custom);
  assert.equal(scene.children.length,1);
  lighting.configure({preset:'daylight',distance:120,softness:3});
  const sun:any=scene.getObjectByName('lighting: cascaded sun');
  assert.equal(sun.isSunLight,true);assert.equal(sun.shadow.getViewportCount(),2);
  assert.equal(sun.shadow.camera.far,120);assert.equal(sun.shadow.radius,3);
  assert.equal(scene.environment,world.surfaces.probe('daylight'));
  assert.equal(world.surfaces.probe('dusk').name,'surface probe: dusk');
  assert.equal(scene.environment,world.surfaces.probe('daylight'));
  assert.equal(scene.background,sky);assert.equal(custom.parent,scene);
  scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);sun.shadow.updateMatrices(sun,camera);
  assert.ok(sun.shadow.getCamera(0).right<sun.shadow.getCamera(1).right);
  const first=sun.shadow.getCamera(0).position.clone();camera.position.x=200;camera.updateMatrixWorld(true);
  sun.shadow.updateMatrices(sun,camera);
  assert.ok(first.distanceTo(sun.shadow.getCamera(0).position)>100);
  assert.equal(lighting.stats().shadowSize,1024);
  sun.shadow.map=new T.WebGLRenderTarget(2048,1024);let freed=false;sun.shadow.map.addEventListener('dispose',()=>freed=true);
  g.tier='balanced';lighting.step(.016);assert.equal(lighting.stats().shadowSize,512);assert.equal(freed,true);
  world.renderer.capabilities.maxTextureSize=512;lighting.step(.016);assert.equal(lighting.stats().shadowSize,256);
  g.shadows=false;lighting.step(.016);assert.equal(lighting.stats().cascades,0);
  assert.equal(sun.intensity,3);
  lighting.dispose();assert.equal(scene.environment,null);assert.equal(scene.children.length,1);
  world.surfaces.dispose();
});

test('reflection zones are bounded, stable near boundary, and respect later explicit environment ownership',()=>{
  const {scene,camera,lighting,world}=fixture();
  const previous=world.surfaces.environment('studio');scene.environmentIntensity=.7;
  lighting.configure({preset:'daylight'});
  const one=lighting.reflectionZone({at:[10,0,0],size:[6,6,6],preset:'facility',intensity:.5});
  const two=lighting.reflectionZone({at:[10,0,0],size:[2,2,2],preset:'dusk',priority:1});
  camera.position.x=10;lighting.step(0);
  assert.equal(lighting.stats().reflectionZone,two);assert.equal(scene.environment,world.surfaces.probe('dusk'));
  camera.position.x=11.1;lighting.step(0);assert.equal(lighting.stats().reflectionZone,two);
  camera.position.x=11.5;lighting.step(0);assert.equal(lighting.stats().reflectionZone,one);
  assert.equal(scene.environmentIntensity,.5);
  camera.position.x=17;lighting.step(0);assert.equal(lighting.stats().reflectionZone,null);
  assert.equal(scene.environment,world.surfaces.probe('daylight'));
  lighting.dispose();assert.equal(scene.environment,previous);assert.equal(scene.environmentIntensity,.7);
  lighting.configure();world.surfaces.environment('dusk');lighting.step(0);
  assert.equal(scene.environment,world.surfaces.probe('dusk'));lighting.dispose();
  assert.equal(scene.environment,world.surfaces.probe('dusk'));
  assert.throws(()=>lighting.reflectionZone({size:[1,0,1],at:[0,0,0],preset:'studio'}),RangeError);
  world.surfaces.dispose();
});

test('authored SH atlas has padded slices, signed HDR coefficients, fixed bounds; lightmap textures remain caller-owned',()=>{
  const {scene,lighting,world}=fixture();
  const coeffs=Array.from({length:54},(_,i)=>i===1?-0.5:i===27?2:0);
  const tex=packIrradiance(T,[1,1,2],coeffs);
  assert.deepEqual([tex.image.width,tex.image.height,tex.image.depth],[1,1,28]);
  const f=(slice:number,c:number)=>T.DataUtils.fromHalfFloat(tex.image.data[slice*4+c]);
  assert.equal(f(0,1),-.5);assert.equal(f(1,1),-.5);
  assert.equal(f(2,0),2);assert.equal(f(3,0),2);tex.dispose();
  assert.throws(()=>packIrradiance(T,[9,1,1],[]),RangeError);
  assert.throws(()=>packIrradiance(T,[1,1,2],coeffs.slice(1)),RangeError);
  const grid=lighting.bakedIrradiance({at:[0,1,0],size:[8,4,8],resolution:[1,1,2],coefficients:coeffs});
  assert.equal(grid.isLightProbeGrid,true);assert.equal(grid.boundingBox.min.y,-1);
  let freed=false;grid.texture.addEventListener('dispose',()=>freed=true);
  const geo=new T.BoxGeometry(),original=new T.MeshStandardMaterial();
  geo.setAttribute('uv1',geo.getAttribute('uv').clone());
  const mesh=new T.Mesh(geo,original);scene.add(mesh);
  const map=new T.Texture();let sourceFreed=false;map.addEventListener('dispose',()=>sourceFreed=true);
  assert.throws(()=>lighting.applyLightmap(mesh,map,{channel:2}),RangeError);
  lighting.applyLightmap(mesh,map,{intensity:1.5});
  assert.notEqual(mesh.material,original);assert.notEqual(mesh.material.lightMap,map);
  assert.equal(mesh.material.lightMap?.channel,1);assert.equal(map.channel,0);
  assert.equal(mesh.material.lightMapIntensity,1.5);
  lighting.dispose();assert.equal(freed,true);assert.equal(sourceFreed,false);assert.equal(mesh.material,original);
  geo.dispose();original.dispose();map.dispose();world.surfaces.dispose();
});
