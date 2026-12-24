import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createAtmospherics} from '../engine/atmospherics.js';
const fixture=()=>({THREE,scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),time:0,graphics:{tier:'high',reducedMotion:false},skyMesh:null as THREE.Mesh|null});
test('atmosphere is opt-in, restores fog and legacy sky and owns only its resources',()=>{
  const world=fixture(), originalFog=new THREE.FogExp2(0x999999,.01), background=new THREE.Color(0x134567);
  world.scene.fog=originalFog;world.scene.background=background;
  const legacy=new THREE.Mesh(new THREE.SphereGeometry(),new THREE.MeshBasicMaterial());world.skyMesh=legacy;world.scene.add(legacy);
  const a=createAtmospherics(world);assert.equal(world.scene.children.length,1);assert.equal(world.scene.fog,originalFog);
  a.configure({fogDensity:.04,sunElevation:999,cloudCover:NaN});assert.equal(a.get().sunElevation,90);assert.equal(a.get().cloudCover,.35);
  const sky=world.scene.getObjectByName('atmosphere: analytic sky') as THREE.Mesh;
  assert.ok(sky);assert.equal(legacy.visible,false);assert.equal(world.scene.background,background);
  a.configure({sunElevation:10});assert.equal(world.scene.getObjectByName(sky.name),sky);
  let released=0;sky.geometry.addEventListener('dispose',()=>released++);sky.material.addEventListener('dispose',()=>released++);
  world.camera.position.set(10000,10,-500);a.step();assert.deepEqual(sky.position.toArray(),world.camera.position.toArray());
  a.disable();assert.equal(released,2);assert.equal(world.scene.fog,originalFog);assert.equal(legacy.visible,true);
  a.configure();const external=new THREE.Fog(0xffffff,1,50);world.scene.fog=external;a.dispose();a.dispose();assert.equal(world.scene.fog,external);
});
test('water and cloud samples bounded and timed deterministically; mobility does not change geometry',()=>{
  const world=fixture(), a=createAtmospherics(world);const m=a.water({width:Infinity,length:-2,at:[5,2,7]});
  assert.equal(m.geometry.attributes.position.count,4);assert.deepEqual(m.position.toArray(),[5,2,7]);assert.equal(a.stats().enabled,false);
  world.time=12;a.configure({wind:.1});const u=m.material.uniforms;
  assert.ok(Math.abs(u.phase.value-1.2)<1e-12);assert.equal(u.time.value,12);a.step();assert.equal(u.time.value,12);
  world.graphics.reducedMotion=true;world.graphics.tier='low';a.step();world.time=18;a.step();assert.equal(u.time.value,12);assert.equal(a.stats().cloudOctaves,2);
  world.graphics.reducedMotion=false;world.graphics.tier='balanced';a.step();assert.equal(u.time.value,18);assert.equal(a.stats().cloudOctaves,3);
  for(let i=1;i<24;i++)a.water();assert.throws(()=>a.water(),/limit/);
  assert.equal(a.stats().waters,24);let disposed=0;m.geometry.addEventListener('dispose',()=>disposed++);m.material.addEventListener('dispose',()=>disposed++);
  assert.equal(a.removeWater(m),true);assert.equal(a.removeWater(m),false);assert.equal(disposed,2);a.dispose();assert.equal(world.scene.children.length,0);
});
test('explicit material patch preserves previous hooks and unwinds on material/world disposal',()=>{
  const world=fixture(),a=createAtmospherics(world);const m=new THREE.MeshStandardMaterial(), before=m.onBeforeCompile,key=m.customProgramCacheKey;
  const arbitrary=new THREE.ShaderMaterial();assert.equal(a.fogMaterial(arbitrary),false);
  assert.equal(a.fogMaterial(m),true);assert.equal(a.fogMaterial(m),true);assert.equal(a.stats().heightFogMaterials,1);
  const shader={vertexShader:'#include <fog_pars_vertex>\n#include <fog_vertex>',fragmentShader:'#include <fog_pars_fragment>\n#include <fog_fragment>',uniforms:{}};
  m.onBeforeCompile(shader as any,null as any);assert.match(shader.vertexShader,/pumpFogY/);assert.match(shader.fragmentShader,/heightHaze/);
  assert.equal(a.unpatch(m),true);assert.equal(m.onBeforeCompile,before);assert.equal(m.customProgramCacheKey,key);
  a.fogMaterial(m);m.dispose();assert.equal(a.stats().heightFogMaterials,0);assert.equal(m.onBeforeCompile,before);
  a.dispose();arbitrary.dispose();
});

test('precipitation is opt-in, bounded, independent of world random and deterministic across camera motion',()=>{
  const world=fixture(), a=createAtmospherics(world);assert.equal(a.stats().precipitationCount,0);assert.equal(world.scene.children.length,0);
  a.precipitation({type:'rain',intensity:1,wind:[999,-999]});const rain=world.scene.getObjectByName('atmosphere: local rain') as THREE.LineSegments;
  assert.ok(rain.isLineSegments);assert.equal(rain.geometry.attributes.position.count,1440);assert.equal(rain.geometry.drawRange.count,1440);assert.equal(a.stats().precipitationCount,720);
  assert.deepEqual(rain.material.uniforms.wind.value.toArray(),[8,-8]);assert.equal(world.scene.children.length,1);
  world.time=7.3;world.camera.position.set(12345678,101,-12345678);a.step();const before=rain.material.uniforms.cameraOffset.value.toArray();const fall=rain.material.uniforms.fall.value;
  assert.deepEqual(rain.position.toArray(),world.camera.position.toArray());assert.ok(before.every((n:number)=>n>=0&&n<36));
  a.step();assert.deepEqual(rain.material.uniforms.cameraOffset.value.toArray(),before);assert.equal(rain.material.uniforms.fall.value,fall);
  world.graphics.tier='low';a.step();assert.equal(a.stats().precipitationCount,160);assert.equal(rain.geometry.attributes.position.count,1440);
  world.graphics.reducedMotion=true;a.step();assert.equal(rain.visible,false);assert.equal(a.stats().precipitationCount,0);
  world.graphics.reducedMotion=false;world.graphics.tier='balanced';a.precipitation({intensity:.5});assert.equal(rain.visible,true);assert.equal(a.stats().precipitationCount,180);assert.equal(world.scene.children[0],rain);
  let released=0;rain.geometry.addEventListener('dispose',()=>released++);rain.material.addEventListener('dispose',()=>released++);
  a.precipitation({type:'snow',intensity:1});assert.equal(released,2);const snow=world.scene.getObjectByName('atmosphere: local snow') as THREE.Points;
  assert.ok(snow.isPoints);assert.equal(snow.geometry.attributes.position.count,720);assert.equal(a.stats().precipitationCount,360);
  assert.throws(()=>a.precipitation({type:'hail'}),/Unknown precipitation/);assert.equal(world.scene.children[0],snow);
  a.precipitation({intensity:0});assert.equal(world.scene.children.length,0);assert.equal(a.stats().precipitation,'none');
  a.precipitation({type:'snow'});a.dispose();a.dispose();assert.equal(world.scene.children.length,0);assert.throws(()=>a.precipitation({type:'rain'}),/disposed/);
});
