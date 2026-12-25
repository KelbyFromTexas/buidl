import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {createGraphics,graphicsDriver} from '../engine/graphics.js';
import {createTextureStreams} from '../engine/texture-stream.js';
import {resolveTemporal} from '../portable/render/temporal-resolve.mjs';
import {probePortableGPU} from '../portable/render/webgpu-probe.mjs';

test('projected automatic primitive LOD preserves original identity, bounds and lifetime; larger view selects detail',()=>{
  const scene=new T.Scene(),root=new T.Group();
  const geometry=new T.SphereGeometry(1,64,32),material=new T.MeshStandardMaterial();
  const original=new T.Mesh(geometry,material);original.position.set(2,0,0);root.add(original);scene.add(root);
  const distant=new T.PerspectiveCamera(70,1,.1,500);distant.position.set(0,0,40);distant.lookAt(root.position);
  const g=createGraphics(),d=graphicsDriver(g);d.bind('high',()=>{});d.viewport(640,480,1,false);
  const before=new T.Box3().setFromObject(root);
  assert.equal(g.trackPrimitiveLOD(root,original,{static:true}),true);
  assert.equal(root.children.length,3);assert.equal(original.geometry,geometry);
  assert.ok(new T.Box3().setFromObject(root).min.distanceTo(before.min)<1e-5);
  assert.ok(new T.Box3().setFromObject(root).max.distanceTo(before.max)<1e-5);
  const all=root.children.slice();let disposed=0;
  for(const child of all.slice(1))child.geometry.addEventListener('dispose',()=>disposed++);
  d.updateLOD(distant);
  assert.equal(original.visible,false);
  assert.ok(root.children.at(-1).visible);
  const triangles=m=>(m.geometry.index?.count??m.geometry.attributes.position.count)/3;
  assert.ok(triangles(root.children.at(-1))<triangles(original)*.25);
  // Same world distance, enlarged projected size: must switch to original.
  distant.zoom=12;distant.updateProjectionMatrix();
  for(let i=0;i<5;i++)d.updateLOD(distant);
  assert.equal(original.visible,true);
  g.untrackLOD(root);
  assert.deepEqual(root.children,[original]);assert.equal(disposed,2);assert.equal(original.material,material);
  const altered=new T.Mesh(new T.SphereGeometry(1,64,32),material);altered.geometry.translate(0,.1,0);root.add(altered);
  assert.equal(g.trackPrimitiveLOD(root,altered,{static:true}),false,'modified geometry must not be reconstructed');
});

test('static batch takes one instanced draw worth of shared objects, restores originals, refuses unsafe shapes and mismatches',()=>{
  const g=createGraphics(),d=graphicsDriver(g),root=new T.Group();
  const geo=new T.BoxGeometry(),mat=new T.MeshStandardMaterial();
  const meshes=Array.from({length:20},(_,i)=>{const m=new T.Mesh(geo,mat);m.position.set(i,0,0);root.add(m);return m;});
  const bounds=new T.Box3().setFromObject(root);
  assert.equal(g.batchStaticDecor(root,meshes,{}),null);
  meshes[1].material=new T.MeshStandardMaterial();assert.equal(g.batchStaticDecor(root,meshes,{static:true}),null);meshes[1].material=mat;
  const batch=g.batchStaticDecor(root,meshes,{static:true});
  assert.ok(batch.isInstancedMesh);assert.equal(batch.count,20);assert.equal(batch.geometry,geo);assert.equal(batch.material,mat);
  assert.ok(meshes.every(m=>!m.visible&&m.parent===root));
  const matrix=new T.Matrix4();batch.getMatrixAt(19,matrix);assert.equal(matrix.elements[12],19);
  assert.ok(new T.Box3().setFromObject(root).equals(bounds));
  assert.equal(g.get().diagnostics.batchedMeshDrawsAvoided,19);
  d.unbind();assert.ok(meshes.every(m=>m.visible));assert.equal(root.children.length,20);
});

test('spatial upscale separates render pixels from bounded display pixels and disables on low/staged/no HDR',()=>{
  const g=createGraphics(),d=graphicsDriver(g);
  d.bind('high',()=>{});d.viewport(1280,720,2,false);
  assert.equal(g.get().spatialUpscale,false);
  g.configure({spatialUpscale:true,renderScale:.7,upscaleStrength:1});
  assert.equal(g.get().pixelRatio,1.4);assert.equal(g.get().displayPixelRatio,2);assert.equal(g.get().upscaleStrength,.5);
  assert.equal(g.get().upscaleActive,false);d.upscaleRendered(true);assert.equal(g.get().upscaleActive,true);
  for(let i=0;i<60;i++)d.sample(30);
  assert.equal(g.tier,'high');assert.ok(g.get().pixelRatio<1.4,'resolution first');
  d.setPlayer('low');assert.equal(g.get().spatialUpscale,false);assert.equal(g.get().upscaleActive,false);
  d.setPlayer('high');d.viewport(1280,720,2,true);assert.equal(g.get().spatialUpscale,false);
  d.viewport(3840,2160,3,false);assert.ok(3840*2160*g.get().displayPixelRatio**2<=5_242_880+1);
  d.bind('high',()=>{},false);assert.equal(g.get().spatialUpscale,false);
});

test('GPU compressed blocks require actual matching capabilities, exact mip sizes and a fallback',()=>{
  const g=createGraphics(),d=graphicsDriver(g),fallback=new T.Texture();
  const opts={format:'bc1',width:4,height:4,role:'color',mips:[new Uint8Array(8)],fallback};
  assert.equal(g.compressedTexture(opts),fallback);
  d.textureCapabilities({extensions:{has:s=>s==='WEBGL_compressed_texture_s3tc'},capabilities:{maxTextureSize:4096}});
  assert.equal(g.compressedTexture(opts),fallback,'linear support alone cannot claim sRGB support');
  const tex=g.compressedTexture({...opts,role:'linear'});
  assert.ok(tex.isCompressedTexture);assert.equal(tex.format,T.RGB_S3TC_DXT1_Format);assert.equal(tex.colorSpace,T.NoColorSpace);
  assert.equal(g.get().diagnostics.compressedTextureBytes,8);
  assert.throws(()=>g.compressedTexture({...opts,mips:[new Uint8Array(7)]}),/mip byte length/);
  const input=new Uint8Array(8).fill(7),owned=g.compressedTexture({...opts,role:'linear',mips:[input]});input[0]=0;
  assert.equal(owned.mipmaps[0].data[0],7);
  g.releaseCompressedTexture(tex);assert.equal(g.get().diagnostics.compressedTextureBytes,8);
  d.unbind();assert.equal(g.get().diagnostics.compressedTextureBytes,0);
});

const flush=()=>new Promise(r=>setImmediate(r));
test('streaming loads only tier variants with bounded concurrency, drops stale high decode and retains identity',async()=>{
  const requests:string[]=[],resolve=new Map<string,(img:any)=>void>();
  const stream=createTextureStreams(T,{validAsset:(s)=>typeof s==='string'&&s.endsWith('.webp'),loadImage:id=>{requests.push(id);return new Promise(r=>resolve.set(id,r));}});
  const tex=stream.texture({low:'l.webp',balanced:'b.webp',high:'h.webp',role:'normal'});
  assert.equal(tex.colorSpace,T.NoColorSpace);
  stream.setTier('high');await flush();assert.deepEqual(requests,['l.webp']);
  const low={width:256,height:256};resolve.get('l.webp')!(low);await flush();
  assert.equal(tex.image,low);assert.deepEqual(requests,['l.webp','h.webp']);
  stream.setTier('low');resolve.get('h.webp')!({width:2048,height:2048});await flush();
  assert.equal(tex.image,low);assert.equal(tex.userData.streamTier,'low');
  stream.setTier('balanced');await flush();
  const mid={width:1024,height:1024};resolve.get('b.webp')!(mid);await flush();assert.equal(tex.image,mid);
  stream.setTier('low');assert.equal(tex.image,low);
  const same=stream.texture({low:'l.webp',balanced:'b.webp',high:'h.webp',role:'normal'});assert.equal(same,tex);
  stream.texture({low:'2.webp'});stream.texture({low:'3.webp'});stream.texture({low:'4.webp'});await flush();
  assert.equal(stream.status().active,2);assert.equal(stream.status().queued,1);
  stream.dispose();assert.equal(stream.status().streams,0);
});

test('temporal reference rejects cuts, disocclusions, offscreen motion and clamps history to the neighborhood',()=>{
  const current=new Float32Array([.2,.2,.2,1,.5,.5,.5,1,.8,.8,.8,1]);
  const history=new Float32Array([.9,.9,.9,1,.95,.95,.95,1,.4,.4,.4,1]);
  const depth=new Float32Array([2,2,2]),historyDepth=new Float32Array([8,2,2]),motion=new Float32Array([0,0,0,0,9,0]);
  const result=resolveTemporal({width:3,height:1,current,currentDepth:depth,history,historyDepth,motion});
  assert.equal(result.accepted,1);assert.equal(result.rejected,2);
  assert.equal(result.color[0],current[0]);assert.ok(result.color[4]!<.81);assert.ok(result.color[4]!>current[4]!);
  assert.equal(result.color[8],current[8]);assert.equal(result.color[7],1);
  assert.deepEqual(resolveTemporal({width:3,height:1,current,currentDepth:depth,history,historyDepth,motion,reset:true}).color,current);
});

test('portable WebGPU capability probe does not request a device or claim native game parity',async()=>{
  assert.equal((await probePortableGPU({})).available,false);
  assert.equal((await probePortableGPU({requestAdapter:async()=>null})).available,false);
  const res=await probePortableGPU({requestAdapter:async()=>({features:new Set(['texture-compression-bc','timestamp-query','unknown']),limits:{maxTextureDimension2D:4096},requestDevice(){throw Error('Do not acquire device');}})});
  assert.deepEqual(res,{available:true,features:['texture-compression-bc','timestamp-query'],limits:{maxTextureDimension2D:4096}});
});

test('stationary temporal prototype restarts jitter and invalidates history after camera movement, resize, scene change or staging',async()=>{
  const {createStationaryTemporalPrototype}=await import('../portable/render/temporal-resolve.mjs');
  const t=createStationaryTemporalPrototype(),camera=new T.Matrix4().toArray();
  const desc={width:1,height:1,camera,sceneRevision:'world1'};
  const color=new Float32Array([.4,.4,.4,1]),depth=new Float32Array([1]);
  const first=t.begin(desc);assert.equal(first.history,false);t.commit(first,color,depth);
  const stable=t.begin(desc);assert.equal(stable.history,true);assert.notDeepEqual(stable.jitter,first.jitter);t.commit(stable,color,depth);
  const moved=t.begin({...desc,camera:new T.Matrix4().makeTranslation(1,0,0).toArray()});
  assert.equal(moved.history,false);assert.deepEqual(moved.jitter,first.jitter);t.commit(moved,color,depth);
  const resized=t.begin({...desc,width:2});assert.equal(resized.history,false);
  assert.throws(()=>t.commit(moved,color,depth),/Stale/);
  t.commit(resized,new Float32Array([...color,...color]),new Float32Array([1,1]));
  const stage=t.begin({...desc,staged:true});assert.equal(stage.history,false);assert.deepEqual(stage.jitter,[0,0]);t.commit(stage,color,depth);
  const after=t.begin(desc);assert.equal(after.history,false);t.commit(after,color,depth);
  const changed=t.begin({...desc,sceneRevision:'world2'});assert.equal(changed.history,false);
});
