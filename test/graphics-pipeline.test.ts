import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { bufferRatio, createGraphics, deviceTier, graphicsDriver, rendererDevice, syncKitShadows } from '../engine/graphics.js';

test('auto uses constrained budgets for small devices and software, without requiring renderer identification', () => {
  assert.equal(deviceTier({}), 'high');
  assert.equal(deviceTier({ coarse:true }), 'balanced');
  assert.equal(deviceTier({ textureLimit: 2048 }), 'low');
  assert.equal(deviceTier({ memory: 2 }), 'low');
  assert.equal(rendererDevice({capabilities:{maxTextureSize:8192},getContext(){return { getExtension:()=>({}), getParameter:()=> 'ANGLE / SwiftShader' };}}, {}, false), 'low');
  assert.equal(rendererDevice({capabilities:{maxTextureSize:8192},getContext(){throw Error('unavailable');}}, {}, false), 'high');
  const ratio = bufferRatio('high', 3840, 2160, 3, false);
  assert.ok(3840 * 2160 * ratio ** 2 <= 5_242_880 + 1);
  assert.equal(bufferRatio('high', 640, 480, 2, true), 1);
  assert.equal(bufferRatio('high', 640, 480, 2, false), 2);
});

test('authoring works headless, validates settings, and player tier never stomps authored exposure', () => {
  const w = createWorld({THREE, headless:true}), g = w.graphics, d = graphicsDriver(g);
  g.configure({ quality:'balanced', exposure:1.2 });
  const before = g.get();
  g.configure({ quality:'toString', exposure:'NaN' }); g.get().tier = 'low';
  assert.deepEqual(g.get(), before);
  d.bind('low', () => {}); d.setPlayer('high');
  assert.equal(g.tier, 'high');
  g.configure({quality:'low', exposure:200}); assert.equal(g.tier, 'high');
  assert.equal(g.get().exposure, 4);
  d.setPlayer({}); assert.equal(g.tier,'high');
  d.setPlayer('auto'); assert.equal(g.tier, 'low'); assert.equal(g.get().bloom,false);
  d.reduced(true); assert.equal(g.reducedMotion,true);
  d.bind('high', () => {}, false); d.setPlayer('high');
  assert.equal(g.get().bloom, false, 'unsupported HDR targets must never be requested');
});

test('adaptive quality waits for sustained pressure, recovers slowly and respects fixed or staged frames', () => {
  const g = createGraphics(), d = graphicsDriver(g), frames = (count: number, ms: number) => { while (count-- > 0) d.sample(ms); };
  d.bind('balanced', () => {});
  frames(59, 35); assert.equal(g.tier, 'balanced');
  frames(1, 35); assert.equal(g.tier, 'low');
  frames(479, 16); assert.equal(g.tier, 'low');
  frames(1, 16); assert.equal(g.tier, 'balanced');
  frames(480, 16); assert.equal(g.tier, 'balanced', 'never exceeds initial hardware estimate');
  d.viewport(800,600,2,true); frames(90,40); assert.equal(g.tier,'balanced');
  d.viewport(800,600,2,false); d.setPlayer('high'); frames(90,40); assert.equal(g.tier,'high');
});

test('only kit shadow targets are resized and released on a tier transition', () => {
  const scene = new THREE.Scene(), kit = new THREE.DirectionalLight(), user = new THREE.DirectionalLight();
  kit.userData.graphicsShadow = true; scene.add(kit, user);
  let freed = 0;
  kit.shadow.map = new THREE.WebGLRenderTarget(1,1);
  kit.shadow.map.addEventListener('dispose', () => freed++);
  const originalUserSize = user.shadow.mapSize.clone();
  syncKitShadows(scene,1024);
  assert.equal(freed,1); assert.equal(kit.shadow.map,null); assert.equal(kit.shadow.mapSize.x,1024);
  assert.ok(user.shadow.mapSize.equals(originalUserSize));
  syncKitShadows(scene,0); assert.equal(freed,1);
});

test('contact occlusion is opt-in, bounded by depth-buffer/sample budgets, disabled on low/staged/unsupported contexts',()=>{
  const g=createGraphics(),d=graphicsDriver(g);
  d.bind('high',()=>{});
  assert.equal(g.get().occlusionRequested,false);
  assert.equal(g.get().ambientOcclusion,false);
  d.viewport(3840,2160,2,false);
  g.configure({ambientOcclusion:true,occlusionRadius:100,occlusionStrength:100});
  assert.equal(g.get().ambientOcclusion,true);
  assert.equal(g.get().occlusionTaps,12);
  assert.equal(g.get().occlusionRadius,2.5);
  assert.equal(g.get().occlusionStrength,.7);
  assert.ok(3840*2160*g.get().pixelRatio**2<=g.get().diagnostics.limits.bufferPixels+1);
  assert.equal(g.get().diagnostics.limits.bufferPixels,3_145_728);
  assert.equal(g.get().occlusionActive,false);
  d.occlusionRendered(true);assert.equal(g.get().occlusionActive,true);
  d.setPlayer('balanced');assert.equal(g.get().occlusionTaps,6);
  assert.equal(g.get().diagnostics.limits.bufferPixels,1_572_864);
  d.setPlayer('low');assert.equal(g.get().ambientOcclusion,false);assert.equal(g.get().occlusionActive,false);
  assert.equal(g.get().occlusionRequested,true);
  d.setPlayer('high');assert.equal(g.get().ambientOcclusion,true);
  d.viewport(800,480,2,true);assert.equal(g.get().ambientOcclusion,false);
  d.viewport(800,480,2,false);assert.equal(g.get().ambientOcclusion,true);
  d.bind('high',()=>{},false);assert.equal(g.get().ambientOcclusion,false);
  assert.equal(g.get().occlusionRequested,true);
  g.configure({ambientOcclusion:'false',occlusionRadius:NaN,occlusionStrength:-20});
  assert.equal(g.get().occlusionRequested,true);assert.equal(g.get().occlusionStrength,0);
  d.bind('high',()=>{},true);
  assert.equal(g.get().ambientOcclusion,false);
  assert.equal(g.get().diagnostics.limits.bufferPixels,5_242_880);
});

test('sustained pressure can degrade and restore an opted-in occlusion pass without touching exposure',()=>{
  const g=createGraphics(),d=graphicsDriver(g);
  d.bind('high',()=>{}); g.configure({ambientOcclusion:true,exposure:1.37});
  for(let i=0;i<60;i++)d.sample(30);
  assert.equal(g.tier,'balanced');assert.equal(g.get().occlusionTaps,6);
  for(let i=0;i<60;i++)d.sample(30);
  assert.equal(g.tier,'low');assert.equal(g.get().ambientOcclusion,false);
  assert.equal(g.get().exposure,1.37);
  for(let i=0;i<480;i++)d.sample(16);
  assert.equal(g.tier,'balanced');assert.equal(g.get().ambientOcclusion,true);
  assert.equal(g.get().exposure,1.37);
});
