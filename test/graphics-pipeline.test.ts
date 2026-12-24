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
