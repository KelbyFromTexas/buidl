import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createFx } from '../engine/fx.js';

function fixture(tier='high', reducedMotion=false) {
  const scene=new THREE.Scene(), timers=new Set<() => void>();
  const w={THREE,time:0,graphics:{tier,reducedMotion},
    add: (o:THREE.Object3D) => {scene.add(o);return o;}, remove:(o:THREE.Object3D)=>o.removeFromParent(),
    every: (_dt:number,fn:()=>void) => {timers.add(fn); return ()=>timers.delete(fn);},
    rand:()=>assert.fail('decorative FX consumed gameplay randomness')};
  return { w,scene,timers,fx:createFx(w),tick(n=1){for(let i=0;i<n;i++){w.time+=.05;for(const fn of timers)fn();}} };
}
test('particle presets reuse per-shape masks until the last handle is stopped',()=>{
  const {fx,scene,timers,tick}=fixture();
  const fire=fx.emitter('fire'), otherFire=fx.emitter('fire'), rain=fx.emitter('rain');
  assert.equal(fire.object.material.map, otherFire.object.material.map);
  assert.notDeepEqual(fire.object.material.map.image.data,rain.object.material.map.image.data);
  let freed=0; fire.object.material.map.addEventListener('dispose',()=>freed++);
  tick(8);
  assert.equal(fire.object.geometry.attributes.color.itemSize,4);
  assert.ok(fire.object.geometry.drawRange.count>0);
  assert.ok(fire.object.geometry.attributes.color.array.some((v:number,i:number)=>i%4===3 && v>0 && v<1));
  fire.stop(); fire.stop(); assert.equal(freed,0);
  fx.dispose(); fx.dispose(); assert.equal(freed,1); assert.equal(scene.children.length,0); assert.equal(timers.size,0);
});
test('bad particle inputs remain finite and the world budget is reclaimable',()=>{
  const {fx,scene,tick}=fixture();
  let allocated=0;
  const effects=Array.from({length:36},()=>fx.emitter('sparkle',{life:1e99,rate:1e99,size:NaN,gravity:Infinity}));
  for(const {object} of effects) allocated+=object.geometry.attributes.position?.count??0;
  assert.equal(allocated,4800); assert.equal(scene.children.length,8);
  tick(5);
  assert.ok(effects[0].object.geometry.attributes.position.array.every(Number.isFinite));
  effects[0].stop();
  assert.ok(fx.emitter('smoke').object.parent);
  for(const e of effects)e.stop();
  fx.dispose();
});
test('emission density follows the player profile and changes without a restart',()=>{
  const f=fixture(), e=f.fx.emitter('snow',{rate:100,life:4}); f.tick(10);
  const count=e.object.geometry.drawRange.count; f.w.graphics.reducedMotion=true; f.tick(10);
  const delta=e.object.geometry.drawRange.count-count;
  assert.ok(count>=48 && delta>=8 && delta<=12);
  f.tick(200);
  assert.ok(e.object.geometry.drawRange.count<=82, 'expired particles should not still draw');
  f.fx.dispose();
});
test('repeated impacts share a bounded mesh, expire, and become quiet stationary marks with reduced motion',()=>{
  const f=fixture();
  for(let n=0;n<70;n++)f.fx.impact({at:[2,0,3],duration:.5});
  f.tick();
  assert.equal(f.scene.children.length,1); assert.equal(f.timers.size,1);
  const mesh=f.scene.children[0] as THREE.Mesh<THREE.BufferGeometry,THREE.MeshBasicMaterial>;
  assert.equal(mesh.geometry.drawRange.count,16*(32*6+6*3));
  let freed=0; mesh.material.addEventListener('dispose',()=>freed++);
  f.tick(11); assert.equal(freed,1); assert.equal(f.timers.size,0); assert.equal(f.scene.children.length,0);
  f.w.graphics.reducedMotion=true;
  const e=f.fx.impact({at:[0,0,0]}); f.tick();
  const g=(f.scene.children[0] as THREE.Mesh).geometry;
  const p=g.attributes.position.array.slice(0,32*6*3);
  assert.equal(g.drawRange.count,32*6); f.tick(2);
  assert.deepEqual(g.attributes.position.array.slice(0,p.length),p);
  e.stop(); e.stop(); assert.equal(f.scene.children.length,0);
});
test('water waves run on the graphics card: no timer, no uploads, fewer low-tier vertices, still under reduced motion',()=>{
  const f=fixture('low',true), water=f.fx.water({wave:.3});
  const {position,normal}=water.geometry.attributes, versions=[position.version,normal.version];
  assert.equal(normal.count,25*25); assert.equal(f.timers.size,0);
  const shader:any={uniforms:{},vertexShader:'#include <beginnormal_vertex> #include <begin_vertex>',fragmentShader:'#include <normal_fragment_begin> #include <emissivemap_fragment>'};
  water.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader,/objectNormal = normalize/); assert.equal(shader.uniforms.waterWave.value,.3);
  f.tick(4);assert.equal(shader.uniforms.waterTime.value,0,'reduced motion holds the water still');
  f.w.graphics.reducedMotion=false;f.tick();assert.equal(shader.uniforms.waterTime.value,f.w.time);assert.ok(f.w.time>0);
  assert.deepEqual([position.version,normal.version],versions);
  water.stop();water.stop();assert.equal(water.parent,null);
});
test('trails taper into fixed buffers, fall quiet at rest and disappear under reduced motion',()=>{
  const f=fixture(), e=f.fx.trail({duration:.3});
  const g=e.object.geometry;
  assert.equal(g.drawRange.count,0);
  for(let i=0;i<5;i++){e.at.x+=1;f.tick();}
  assert.equal(g.drawRange.count,30); assert.equal(g.attributes.position.count,64);
  assert.ok(g.attributes.position.array.every(Number.isFinite));
  assert.ok(g.attributes.color.getW(0)<g.attributes.color.getW(10));
  f.tick(10); assert.equal(g.drawRange.count,0);
  e.at.z=5;f.tick();e.at.z=6;f.tick();assert.ok(g.drawRange.count>0);
  f.w.graphics.reducedMotion=true;f.tick();assert.equal(g.drawRange.count,0);
  f.fx.dispose(); assert.equal(f.timers.size,0);assert.equal(f.scene.children.length,0);
});
