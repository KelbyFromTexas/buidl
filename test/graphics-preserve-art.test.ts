import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createGraphics, graphicsDriver } from '../engine/graphics.js';

const frames=(d: any,count: number,ms: number)=>{ for (let i=0;i<count;i++) d.sample(ms); };
test('preserveArt scales resolution before changing tier, retains authored bloom/shadows/exposure, and recovers slowly', () => {
  const g=createGraphics(), d=graphicsDriver(g);
  const shadowSizes:number[]=[];
  g.configure({preserveArt:true,exposure:1.3}); d.bind('high',(_,shadow)=>shadowSizes.push(shadow));
  d.viewport(600,400,2,false);
  frames(d,59,34); assert.equal(g.get().resolutionScale,1);
  frames(d,1,34); assert.equal(g.get().resolutionScale,.85); assert.equal(g.tier,'high');
  frames(d,120,34); assert.equal(g.get().resolutionScale,.6); assert.equal(g.tier,'high');
  frames(d,60,34); assert.equal(g.tier,'balanced'); assert.equal(g.get().resolutionScale,.6);
  frames(d,60,34); assert.equal(g.tier,'low'); assert.equal(g.get().shadows,true);
  assert.equal(shadowSizes.at(-1),512); assert.equal(g.get().bloom,true);
  assert.equal(g.get().exposure,1.3);
  frames(d,479,16); assert.equal(g.tier,'low');
  frames(d,1,16); assert.equal(g.tier,'balanced'); assert.equal(g.get().resolutionScale,.6);
  frames(d,480,16); assert.equal(g.tier,'high');
  frames(d,480*3,16); assert.equal(g.get().resolutionScale,1);
  d.viewport(600,400,2,true); frames(d,120,40); assert.equal(g.get().resolutionScale,1);
  d.viewport(600,400,2,false); d.setPlayer('low'); frames(d,600,50);
  assert.equal(g.get().resolutionScale,1); assert.equal(g.tier,'low');
  d.bind('low',()=>{},false); assert.equal(g.get().bloom,false, 'cannot request a missing HDR buffer');
  d.reduced(true); assert.equal(g.reducedMotion,true);
});

test('diagnostics report observed counters and advisory budgets rather than fabricating capability claims',()=>{
  const g=createGraphics(),d=graphicsDriver(g); d.bind('low',()=>{});
  assert.equal(g.get().diagnostics.measured,false);
  d.observe({calls:210,triangles:226_000,textures:50,geometries:12});
  const result=g.get().diagnostics; assert.equal(result.measured,true);
  assert.deepEqual(result.over,['calls','triangles','textures']);
  assert.equal(result.averageMs,null);
  frames(d,30,30); assert.equal(g.get().diagnostics.averageMs,30);
  result.over.length=0; result.limits.calls=0;
  assert.equal(g.get().diagnostics.limits.calls,180);
  assert.equal(g.get().diagnostics.over.length,3);
  d.observe({calls:NaN,triangles:-1,textures:'x'} as any);
  assert.equal(g.get().diagnostics.calls,210);
});

test('registered visual LODs change at far distances with hysteresis, not collision/transform/material or root visibility changes',()=>{
  const g=createGraphics(),d=graphicsDriver(g),scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const root=new THREE.Group(), near=new THREE.Group(),far=new THREE.Group(),collision=new THREE.Object3D();
  scene.add(root); root.add(near,far,collision);
  g.configure({preserveArt:true,quality:'high'}); d.bind('high',()=>{});
  assert.equal(g.trackLOD(root,{levels:[{object:near,distance:0},{object:far,distance:30}]}),true);
  const move=(z:number)=>{camera.position.z=z;for(let i=0;i<4;i++) d.updateLOD(camera);};
  move(31); assert.equal(near.visible,true); assert.equal(far.visible,false);
  move(35); assert.equal(far.visible,true);
  move(29); assert.equal(far.visible,true); // avoid boundary thrash
  move(24); assert.equal(near.visible,true);
  d.setPlayer('low'); move(25); assert.equal(far.visible,true);
  move(8); assert.equal(near.visible,true);
  assert.equal(collision.visible,true); assert.equal(root.position.z,0);
  root.visible=false;move(35);assert.equal(root.visible,false);
  assert.equal(g.get().diagnostics.trackedLODs,1); assert.equal(g.get().diagnostics.simplifiedLODs,1);
  g.untrackLOD(root); assert.equal(near.visible,true); assert.equal(far.visible,true);
  assert.equal(g.get().diagnostics.trackedLODs,0);
  assert.equal(g.trackLOD(root,{levels:[{object:near,distance:0},{object:far,distance:2}]}),false);
  assert.equal(g.trackLOD(root,{levels:[{object:near,distance:0},{object:near,distance:30}]}),false);
  assert.equal(g.trackLOD(root,{levels:[{object:near,distance:0},{object:far,distance:30}]}),true);
  root.remove(far);move(30);
  assert.equal(g.get().diagnostics.trackedLODs,0);
});

test('registration is bounded and unbind tears down LOD references',()=>{
  const g=createGraphics(),d=graphicsDriver(g),scene=new THREE.Scene();
  const track=()=>{
    const r=new THREE.Group(), a=new THREE.Group(), b=new THREE.Group();r.add(a,b);scene.add(r);
    return g.trackLOD(r,{levels:[{object:a,distance:0},{object:b,distance:30}]});
  };
  for (let i=0;i<128;i++) assert.equal(track(),true);
  assert.equal(track(),false);d.unbind();
  assert.equal(g.get().diagnostics.trackedLODs,0);
});

test('where frames can be added up, size goes before quality, but only while that helps', () => {
  const run = (cost: (scale: number) => number) => {
    const g = createGraphics(), d = graphicsDriver(g)!; d.bind('high', () => {}, true, true); d.viewport(1000, 600, 1, false);
    const seen: string[] = [];
    for (let i = 0; i < 60 * 9; i++) { const s = g.get(); d.sample(cost(s.resolutionScale)); const now = `${s.tier} ${s.resolutionScale}`; if (seen.at(-1) !== now) seen.push(now); }
    return seen;
  };
  const pixels = run((scale) => 4 + 24 * scale), script = run(() => 34);
  assert.ok(pixels.every((s) => s.startsWith('high')), pixels.join()); assert.ok(pixels.length > 1);
  // and when nothing at all helped, quality is not what takes the time: back to where it began, and it stays there
  assert.deepEqual(script, ['high 1', 'high 0.85', 'high 0.7', 'high 0.6', 'balanced 1', 'low 1', 'high 1']);
  // a 60 Hz display shows 33 ms for everything between 17 and 33
  const steps = run((scale) => (27 * scale > 16.7 ? 33.3 : 16.7)); assert.ok(steps.every((s) => s.startsWith('high')), steps.join());
});
