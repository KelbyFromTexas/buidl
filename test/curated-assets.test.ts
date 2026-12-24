import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { CURATED_ASSETS } from '../engine/curated-assets-catalog.js';
import { curatedAssetFile, readCuratedAsset } from '../server/curated-assets.ts';
import { inspectFile } from '../server/assets.ts';
import { handleGameOrigin } from '../server/frame.ts';
import { launch, serve, GAME } from '../genie/test-game.ts';

test('curated CC0 library contains real verified complete GLBs and 1K PBR maps', async () => {
  assert.equal(CURATED_ASSETS.length,7);
  assert.equal(new Set(CURATED_ASSETS.map(e=>e.id)).size,7);
  assert.ok(CURATED_ASSETS.reduce((sum,e)=>sum+e.bytes,0)<4*1024*1024);
  for(const entry of CURATED_ASSETS){
    assert.equal(entry.license,'CC0-1.0');
    assert.match(entry.source,/^https:\/\/polyhaven\.com\/a\//);
    assert.ok(entry.credit.includes('Poly Haven'));
    assert.ok(entry.sourceFiles.every(f=>/^[0-9a-f]{32}$/.test(f.md5)&&f.size>0));
    const buf=await readCuratedAsset(entry.assetId);
    assert.ok(buf);
    assert.equal(createHash('sha256').update(buf).digest('hex'),entry.sha256);
    assert.equal(entry.assetId.split('.')[0],entry.sha256.slice(0,32));
    assert.equal(buf.length,entry.bytes);
    const facts=inspectFile(buf);
    if(entry.kind==='model') {
      assert.equal(facts.kind,'model');
      assert.equal(facts.triangles,entry.triangles);
      assert.ok(facts.triangles!>1000);
      const json=JSON.parse(buf.subarray(20,20+buf.readUInt32LE(12)).toString());
      assert.ok(json.images.length>=3);
      assert.ok(json.images.every((image:any)=>image.bufferView!==undefined&&!image.uri));
      assert.ok(json.materials.some((m:any)=>m.normalTexture&&m.pbrMetallicRoughness?.baseColorTexture&&m.pbrMetallicRoughness?.metallicRoughnessTexture));
    } else {
      assert.deepEqual([facts.kind,facts.width,facts.height],['picture',1024,1024]);
    }
  }
  for(const id of ['../secret','https://evil.example/a.glb','0'.repeat(32)+'.glb','toString']) {
    assert.equal(curatedAssetFile(id),null);
    assert.equal(await readCuratedAsset(id),null);
  }
});

test('game origin serves verified curated data with immutable digest route and refuses raw alternate paths', async () => {
  const engineDir=new URL('../engine/',import.meta.url).pathname;
  const s=createServer((req,res)=>void handleGameOrigin(req,res,{
    appOrigin:'http://127.0.0.1', gameOrigin:'http://127.0.0.1',engineDir,threeDir:'',rapierDir:'',live:null,
    checkDraftKey:()=>false,mayPlay:async()=>false,
  }));
  await new Promise<void>(r=>s.listen(0,'127.0.0.1',r));
  try {
    const base='http://127.0.0.1:'+(s.address() as AddressInfo).port;
    for(const entry of CURATED_ASSETS){
      const url=base+'/assets/'+entry.assetId;
      const res=await fetch(url);
      assert.equal(res.status,200);
      assert.equal(res.headers.get('access-control-allow-origin'),'*');
      assert.match(res.headers.get('cache-control')!,/immutable/);
      assert.equal(res.headers.get('content-type'),entry.kind==='model'?'model/gltf-binary':'image/jpeg');
      assert.equal(createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex'),entry.sha256);
      const head=await fetch(url,{method:'HEAD'});
      assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);
      assert.equal((await fetch(base+'/engine/curated-library/'+entry.assetId)).status,404);
      assert.equal((await fetch(base+'/engine/%63urated-library/'+entry.assetId)).status,404);
    }
    assert.equal((await fetch(base+'/assets/'+ '0'.repeat(32)+'.glb')).status,404);
    assert.equal((await fetch(base+'/assets/'+CURATED_ASSETS[0]!.assetId,{method:'POST'})).status,405);
  } finally { await new Promise<void>((r,reject)=>s.close(e=>e?reject(e):r())); }
});

test('headless curated API validates IDs, creates deterministic collision and caches bounded texture variants', async () => {
  const w:any=createWorld({THREE,headless:true});
  assert.throws(()=>w.curated.model('toString'),/Unknown/);
  assert.throws(()=>w.curated.model('concrete-damaged-color'),/Unknown/);
  assert.equal(w.curated.list().length,7);
  const root=w.curated.model('barrel-03',{at:[5,7],height:1.2,solid:true});
  assert.deepEqual(root.position.toArray(),[5,0,7]);
  assert.equal(root.userData.curatedStatus,'headless');
  assert.equal(w.solids.size,1);
  w.remove(root);
  assert.equal(w.solids.size,0);
  w.add(root);
  assert.equal(w.solids.size,1);
  const color=w.curated.texture('concrete-damaged-color',{repeat:.2});
  assert.equal(color,w.curated.texture('concrete-damaged-color',{repeat:.2}));
  assert.equal(color.repeat.x,.2);
  assert.equal(color.colorSpace,THREE.SRGBColorSpace);
  const normal=w.curated.texture('concrete-damaged-normal');
  assert.equal(normal.colorSpace,THREE.NoColorSpace);
  root.userData.curatedStatus='ready'; // creator-provided tags cannot spoof trusted status count
  assert.equal((await w.curated.ready()).headless,3);
  for(let i=0;i<30;i++) w.curated.texture('concrete-damaged-roughness',{repeat:i+1});
  assert.throws(()=>w.curated.texture('concrete-damaged-ao'),/limit/);
  w.curated.release(root);
  assert.equal(w.solids.size,0);
  let disposed=0; color.addEventListener('dispose',()=>disposed++);
  w.curated.dispose();w.curated.dispose();
  assert.equal(disposed,1);
  assert.deepEqual(w.curated.status(),{ready:0,loading:0,failed:0,headless:0});
});

test('real sandbox game loads curved textured GLBs and linear PBR maps',{timeout:65000},async t=>{
  if(!process.env.GENIE_CHROME_PATH) return t.skip('Set GENIE_CHROME_PATH for browser verification');
  const game=`import * as THREE from 'three';
  let models,tex;
  export default {title:'Curated render',setup(world){
    world.controller.mode='top';
    globalThis.__curatedVerification='loading';
    world.scene.background=new THREE.Color(0x909090);
    world.scene.add(new THREE.AmbientLight(0xffffff,1.9));
    models=['barrel-03','utility-box-02','metal-toolbox'].map((id,i)=>world.curated.model(id,{at:[(i-1)*1.5,-4],height:1.4}));
    tex=['concrete-damaged-color','concrete-damaged-normal','concrete-damaged-roughness','concrete-damaged-ao'].map(id=>world.curated.texture(id));
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(10,12),new THREE.MeshStandardMaterial({map:tex[0],normalMap:tex[1],roughnessMap:tex[2],aoMap:tex[3]}));
    floor.rotation.x=-Math.PI/2;world.add(floor);
    world.curated.ready().then(status=>{
    if(status.ready!==7)throw new Error('curated assets incomplete '+JSON.stringify(status));
    for(const model of models){
      let textured=false;model.traverse(o=>{if(o.isMesh&&o.material?.map?.image)textured=true;});
      if(!textured)throw new Error(model.name+' missing textured mesh');
    }
    if(tex[0].colorSpace!==THREE.SRGBColorSpace||tex[1].colorSpace!==THREE.NoColorSpace||tex.some(t=>!t.image))throw new Error('curated color space or image');
    globalThis.__curatedVerification='ready';
    }).catch(e=>{globalThis.__curatedVerification=String(e);});
  },update(){}};`;
  const browser=await launch();
  try{
    const frameHtml=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
    const ctx=await browser.newContext({viewport:{width:390,height:240},serviceWorkers:'block'});
    const errors:string[]=[],blocked:string[]=[];
    await ctx.route('**/*',route=>serve(route,game,frameHtml,url=>blocked.push(url)));
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')errors.push(m.text());});
    const assets=new Set<string>();
    page.on('response',r=>{if(r.url().startsWith(GAME+'/assets/')&&r.ok())assets.add(r.url());});
    await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1',{waitUntil:'commit'});
    try { await page.waitForFunction(()=>typeof (globalThis as any).__curatedVerification==='string'&&(globalThis as any).__curatedVerification!=='loading',{},{timeout:40000,polling:250}); }
    catch(e){ throw new Error('Curated verification timed out '+JSON.stringify({errors,blocked,assets:[...assets]}),{cause:e}); }
    const verdict=await page.evaluate(()=>(globalThis as any).__curatedVerification);
    assert.equal(verdict,'ready',JSON.stringify({verdict,errors,blocked,assets:[...assets]}));
    assert.equal(assets.size,7);
    assert.deepEqual(blocked,[]);
    // Mesh/map validation above runs against the actual decoded scene in the sandbox.
    // The screenshot is captured only after the game has rendered the resulting geometry.
    await page.waitForFunction(()=>((window as any).__genie?.frames??0)>1,{},{timeout:20000,polling:250});
    const screenshot=await page.screenshot({type:'png',timeout:10000});
    assert.ok(screenshot.length>1000);
  }finally{await browser.close();}
});
