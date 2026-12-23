import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSnapshotRenderer, normalizeSnapshot, normalizeCamera, inFrustum, createAssetCache, createThreeAdapter, createBestAdapter, createWebGPUAdapter } from '../portable/render/index.mjs';
import { primitiveVertices, modelMatrix, viewProjection } from '../portable/render/geometry.mjs';
import { makeWorld, stepBeacon } from '../portable/demo/game.mjs';

const entity = (id: string, position = [0,0,0], shape = 'box', options: any = {}) => ({
  id, components: {
    transform: { position, rotation: [0,0,0], scale: [1,1,1], ...options.transform },
    render: { shape, color: '#44ffaa', size: [1,1,1], ...options.render },
  },
});
const snapshot = (tick: number, ...entities: any[]) => ({version:1,tick,entities});
const camera = {position:[0,0,5],target:[0,0,0],fov:60,near:.1,far:100};
const capture = () => {
  const frames: any[] = [], sizes: any[] = [];
  let disposed = 0;
  const adapter = {kind:'observer', resize(s:any){sizes.push(s)}, render(frame:any){frames.push(frame);return {drawCalls:frame.items.length}}, dispose(){disposed++}};
  return {adapter,frames,sizes,get disposed(){return disposed}};
};

test('render descriptor validation is immutable, versioned, renderer neutral, and rejects malformed records', () => {
  const original = snapshot(0, entity('a'), {id:'logical-only',components:{health:{value:10}}});
  const normalized = normalizeSnapshot(original);
  assert.equal(normalized.entities.length,1);
  assert.equal(normalized.entities[0].material.type,'unlit');
  assert.equal(normalized.entities[0].material.color,'#44ffaa');
  original.entities[0].components.transform.position[0]=17;
  assert.equal(normalized.entities[0].transform.position[0],0);
  assert.equal(Object.isFrozen(normalized.entities[0].transform.position),true);
  for (const bad of [
    {...original,version:2}, snapshot(-1,entity('a')), snapshot(1,entity('a'),entity('a')),
    snapshot(1,entity('a',[NaN,0,0])), snapshot(1,entity('a',Array(3))), snapshot(1,entity('a',[0,0,0],'cylinder')),
    snapshot(1,entity('a',[0,0,0],'box',{render:{size:[0,1,1]}})),
    snapshot(1,entity('a',[0,0,0],'box',{render:{color:'red'}})),
  ]) assert.throws(()=>normalizeSnapshot(bad));
});

test('snapshot display interpolation, shortest rotations, removals and stale ticks', () => {
  const mock = capture();
  const r = createSnapshotRenderer({adapter:mock.adapter,camera,quality:{cull:false}});
  r.submit(snapshot(1,entity('a',[0,0,0],'box',{transform:{rotation:[0,0,Math.PI-0.1]}}),entity('gone')));
  r.submit(snapshot(2,entity('a',[4,0,0],'box',{transform:{rotation:[0,0,-Math.PI+0.1],scale:[3,1,1]}}),entity('new',[9,0,0])));
  assert.equal(r.submit(snapshot(1,entity('stale'))),false);
  const stats = r.render({alpha:0.5});
  const [a,b]=mock.frames.at(-1).items;
  assert.deepEqual(a.transform.position,[2,0,0]);assert.deepEqual(a.transform.scale,[2,1,1]);
  assert.ok(Math.abs(a.transform.rotation[2]-Math.PI)<1e-8);
  assert.deepEqual(b.transform.position,[9,0,0]);
  assert.deepEqual([...mock.frames.at(-1).liveIds],['a','new']);
  assert.equal(stats.interpolated,1);assert.equal(stats.tick,2);assert.equal(stats.drawCalls,2);
  r.submit(snapshot(2,entity('a',[6,0,0])));
  r.render({alpha:0.5});
  assert.deepEqual(mock.frames.at(-1).items[0].transform.position,[3,0,0],'same tick retains prior distinct tick');
  assert.throws(()=>r.submit(snapshot(3,entity('bad',[0,NaN,0]))));
  assert.equal(r.render().tick,2,'failed validation cannot replace last good state');
  r.dispose();r.dispose();assert.equal(mock.disposed,1);assert.throws(()=>r.render());
});

test('presentation culling conservatively keeps boundary objects and has quality override', () => {
  const mock=capture();
  const r=createSnapshotRenderer({adapter:mock.adapter,camera,width:100,height:100,pixelRatio:3,quality:'low'});
  r.submit(snapshot(1,entity('visible'),entity('behind',[0,0,8]),entity('outside',[100,0,0]),
    entity('boundary',[3.1,0,0]),entity('hidden',[0,0,0],'box',{render:{visible:false}})));
  let stats=r.render();
  assert.deepEqual([stats.submitted,stats.visible,stats.culled,stats.hidden],[5,2,2,1]);
  assert.deepEqual(mock.frames.at(-1).items.map((e:any)=>e.id),['visible','boundary']);
  assert.equal(mock.sizes.at(-1).pixelRatio,1);
  r.setQuality({cull:false,pixelRatioLimit:2});
  stats=r.render();assert.deepEqual([stats.visible,stats.culled],[4,0]);assert.equal(mock.sizes.at(-1).pixelRatio,2);
  assert.throws(()=>r.setCamera({position:[0,0,0],target:[0,0,0]}));
  assert.throws(()=>r.resize(0,100));r.dispose();
});

test('reference counted assets share resources, release exactly once, and dispose late async results', async () => {
  const disposed: string[]=[];
  const cache=createAssetCache({dispose:(v:any)=>disposed.push(v)});
  let attempts=0;
  const acquire=()=>cache.acquire('texture',()=>{attempts++;return 'asset'});
  const a=acquire(),b=acquire();
  assert.equal(a.value,b.value);assert.equal(attempts,1);
  a.release();a.release();assert.deepEqual(disposed,[]);b.release();assert.deepEqual(disposed,['asset']);
  let finish:any;
  const late=cache.acquire('late',()=>new Promise(r=>{finish=r}));
  late.release();finish('late-result');await late.value;await Promise.resolve();
  assert.deepEqual(disposed,['asset','late-result']);
  const failing=cache.acquire('transient',()=>Promise.reject(new Error('temporary')));
  await assert.rejects(failing.value);
  const retry=cache.acquire('transient',()=> 'new');
  cache.dispose();cache.dispose();retry.release();
  assert.deepEqual(disposed,['asset','late-result','new']);
  assert.equal(cache.stats().entries,0);assert.throws(()=>cache.acquire('closed',()=>null));
});

test('Three adapter uses actual THREE scene objects with shared geometry/materials and cleanup', () => {
  // Real THREE.Scene/Mesh/geometry/material. The driver merely observes scene
  // submission headlessly; no assertion claims graphics device execution.
  let draws=0,pixelRatio=0,ownerDisposed=0;
  const driver:any={setPixelRatio(v:number){pixelRatio=v},setSize(){},render(scene:any,camera:any){assert.equal(camera.isPerspectiveCamera,true);draws=scene.children.filter((o:any)=>o.visible).length},dispose(){ownerDisposed++}};
  const adapter=createThreeAdapter({renderer:driver}),renderer=createSnapshotRenderer({adapter,camera,quality:'low',pixelRatio:2});
  renderer.submit(snapshot(1,entity('one',[0,0,0]),entity('two',[1,0,0])));
  let stats=renderer.render();
  const one:any=adapter.scene.getObjectByName('one'),two:any=adapter.scene.getObjectByName('two');
  assert.ok(one.isMesh&&two.isMesh);assert.equal(one.geometry,two.geometry);assert.equal(one.material,two.material);
  assert.equal(stats.geometries,1);assert.equal(stats.materials,1);assert.equal(draws,2);assert.equal(pixelRatio,1);
  let geometryDisposals=0,materialDisposals=0;
  one.geometry.addEventListener('dispose',()=>geometryDisposals++);
  one.material.addEventListener('dispose',()=>materialDisposals++);
  renderer.submit(snapshot(2,entity('two',[100,0,0])));stats=renderer.render();
  assert.equal(draws,0);assert.equal(adapter.scene.children.length,1);assert.equal(two.visible,false);
  assert.equal(geometryDisposals,0);assert.equal(materialDisposals,0);
  renderer.submit(snapshot(3,entity('two',[1,0,0])));renderer.render();
  assert.equal(adapter.scene.getObjectByName('two'),two,'culling did not recreate mesh');
  renderer.submit(snapshot(4,entity('two',[1,0,0],'sphere',{render:{color:'#ffffff'}})));renderer.render();
  assert.equal(geometryDisposals,1);assert.equal(materialDisposals,1);
  renderer.dispose();renderer.dispose();assert.equal(adapter.scene.children.length,0);assert.equal(ownerDisposed,0,'injected renderer belongs to host');
});

test('native primitive geometry and camera/model math match Three transforms and WebGPU clip depth', () => {
  assert.equal(primitiveVertices('box').length/9,12);
  assert.equal(primitiveVertices('plane').length/9,2);
  assert.equal(primitiveVertices('sphere',24).length/9,2*24*(12-1));
  const item=normalizeSnapshot(snapshot(1,entity('x',[1,2,3],'box',{transform:{rotation:[.3,.6,-.4],scale:[2,3,-4]},render:{size:[.5,2,.5]}}))).entities[0];
  const expected=new THREE.Matrix4().compose(new THREE.Vector3(1,2,3),new THREE.Quaternion().setFromEuler(new THREE.Euler(.3,.6,-.4,'XYZ')),new THREE.Vector3(1,6,-2));
  modelMatrix(item).forEach((n,i)=>assert.ok(Math.abs(n-expected.elements[i])<1e-6));
  const c=normalizeCamera(camera),vp=new THREE.Matrix4().fromArray(viewProjection(c,1));
  const near=new THREE.Vector3(0,0,4.9).applyMatrix4(vp),far=new THREE.Vector3(0,0,-95).applyMatrix4(vp);
  assert.ok(Math.abs(near.z)<1e-5);assert.ok(Math.abs(far.z-1)<1e-5);assert.equal(inFrustum(item,c,1),true);
});

test('unsupported native WebGPU is explicit and Auto chooses an actual Three adapter', async () => {
  await assert.rejects(createWebGPUAdapter({gpu:null,canvas:{}}),{name:'WebGPUUnavailableError'});
  // Observer tests backend selection without making graphics claims.
  const fallback=await createBestAdapter({prefer:'webgpu',gpu:null,renderer:{setPixelRatio(){},setSize(){},render(){}}});
  assert.equal(fallback.kind,'three-webgl');assert.match(fallback.fallbackReason,/unavailable/);fallback.dispose();
});

test('real portable Beacon world snapshots feed the renderer without changing authoritative state', () => {
  const world=makeWorld(),mock=capture(),r=createSnapshotRenderer({adapter:mock.adapter,camera,quality:{cull:false}});
  r.submit(world.snapshot());
  const after=stepBeacon(world,{p1:{moveX:1,moveZ:0,interact:false}});
  const saved=JSON.stringify(after);
  r.submit(after);
  const stats=r.render({alpha:0.25});
  assert.equal(stats.submitted,after.entities.length);
  assert.ok(mock.frames.at(-1).items.find((item:any)=>item.id==='p1'));
  assert.equal(JSON.stringify(world.snapshot()),saved,'presentation state did not mutate the game world');
  assert.equal(JSON.stringify(after),saved,'presentation state did not mutate source snapshot');
  r.dispose();
});
