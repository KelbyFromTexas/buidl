import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {deflateSync} from 'node:zlib';
import path from 'node:path';
import {GAME,serve,launch} from '../genie/test-game.ts';

const LOW='a'.repeat(32)+'.png',MID='b'.repeat(32)+'.png',HIGH='c'.repeat(32)+'.png';
function png(w:number,h:number,rgb:number[]){
  const crc=(b:Buffer)=>{let n=-1;for(const byte of b){n^=byte;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return (n^-1)>>>0;};
  const chunk=(name:string,data:Buffer)=>{const type=Buffer.from(name),head=Buffer.alloc(4),sum=Buffer.alloc(4);head.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([head,type,data,sum]);};
  const head=Buffer.alloc(13);head.writeUInt32BE(w,0);head.writeUInt32BE(h,4);head[8]=8;head[9]=2;
  const rows=Buffer.alloc(h*(1+w*3));for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let c=0;c<3;c++)rows[y*(1+w*3)+1+x*3+c]=rgb[c]!;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
const fixture=`import * as T from 'three'; export default {setup(w){
  w.graphics.configure({quality:'high'});
  w.controller.mode='none';w.controller.avatars=false;w.controller.genie=false;
  w.camera.position.set(0,5,18);w.camera.lookAt(0,0,0);
  w.scene.background=new T.Color(0x182732);
  w.scene.add(new T.HemisphereLight(0xd7edff,0x6b7478,2.1));
  const light=new T.DirectionalLight(0xfff1d3,1.7);light.position.set(5,9,7);w.scene.add(light);
  const root=new T.Group(),sphereRoot=new T.Group();
  const shared=new T.BoxGeometry(.75,.75,.75),material=new T.MeshStandardMaterial({color:0x799b9c,roughness:.65});
  const repeated=[];
  for(let z=0;z<5;z++)for(let x=0;x<10;x++){const m=new T.Mesh(shared,material);m.position.set((x-4.5)*.95,.15,(z-2)*1.15);root.add(m);repeated.push(m);}
  const detailed=new T.Mesh(new T.SphereGeometry(1.4,64,32),new T.MeshStandardMaterial({color:0xcaa065}));
  sphereRoot.position.set(0,1,-9);sphereRoot.add(detailed);
  w.add(root);w.add(sphereRoot);
  const stream=w.streamTexture({low:'${LOW}',balanced:'${MID}',high:'${HIGH}',role:'color'});
  const fallback=new T.DataTexture(new Uint8Array([225,62,44,255]),1,1);
  fallback.needsUpdate=true;
  const compressed=w.graphics.compressedTexture({format:'bc1',width:4,height:4,role:'linear',mips:[new Uint8Array([0,248,0,0,0,0,0,0])],fallback});
  const a=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:stream}));a.position.set(-5,1,0);w.add(a);
  const b=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:compressed}));b.position.set(5,1,0);w.add(b);
  w.optimProbe={root,repeated,sphereRoot,detailed,stream,compressed};w.me.data.probe=921;
}};`;
test('real WebGL: static decoration batches, projected LOD, streamed images and native-size spatial upscale',{timeout:120_000},async t=>{
  let browser;try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:640,height:360},deviceScaleFactor:2});
  const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  const errors:string[]=[],downloads:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'||m.text().includes('Optional visual effects unavailable'))errors.push(m.text());});
  const images=new Map([[LOW,png(16,16,[40,132,70])],[MID,png(32,32,[40,132,70])],[HIGH,png(64,64,[40,132,70])]]);
  await page.route('**/*',r=>{
    const id=new URL(r.request().url()).pathname.split('/').at(-1)!;
    if(images.has(id)){downloads.push(id);return r.fulfill({body:images.get(id),contentType:'image/png',headers:{'access-control-allow-origin':'*'}});}
    return serve(r,fixture,html,u=>errors.push(u));
  });
  await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(()=> (window as any).__genie?.ready,undefined,{timeout:45000});
  await page.waitForFunction(()=> (window as any).__genie.world.optimProbe.stream.userData.streamTier==='high');
  const read=()=>page.evaluate(()=>{
    const s=(window as any).__genie,w=s.world,p=w.optimProbe,r=w.renderer;
    return {calls:s.calls,triangles:s.triangles,frame:s.frames,q:w.graphics.get(),canvasWidth:r.domElement.width,
      stream:p.stream.image?.width,streamCounts:w.textureStreamStatus(),compressed:!!p.compressed.isCompressedTexture,
      glError:r.getContext().getError(),probe:w.me.data.probe,errors:s.errors};
  });
  // Isolate the explicit manual batch path. The default renderer can already
  // group identical decorations automatically; that path has its own parity test.
  const startFrame=await page.evaluate(()=>{
    const s=(window as any).__genie;
    if(s.renderer!=='webgl'||!s.flocks)throw Error('Expected the native WebGL batching path');
    s.flocks.off=true;return s.frames;
  });
  await page.waitForFunction((n:number)=>(window as any).__genie.frames>=n+3,startFrame);
  const before=await read();
  assert.deepEqual(downloads,[LOW,HIGH],'only low and selected high texture are fetched');
  assert.equal(before.stream,64);assert.equal(before.probe,921);assert.equal(before.glError,0,JSON.stringify({before,errors}));
  if(before.q.diagnostics.textureCompression.includes('bc1:linear'))assert.equal(before.compressed,true);
  const screenshotBefore=await page.screenshot();
  await page.evaluate(()=>{const w=(window as any).__genie.world,p=w.optimProbe;w.graphics.batchStaticDecor(p.root,p.repeated,{static:true});});
  await page.waitForFunction((n:number)=> (window as any).__genie.calls<n-40,before.calls);
  const batched=await read();
  assert.equal(batched.triangles,before.triangles);assert.equal(batched.q.diagnostics.staticBatches,1);assert.equal(batched.q.diagnostics.batchedMeshDrawsAvoided,49);
  const afterBatch=await page.screenshot();
  const batchDifference=screenshotBefore.equals(afterBatch)?0:await page.evaluate(async({a,b})=>{
    async function pixels(encoded:string){
      const im=await createImageBitmap(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],{type:'image/png'}));
      const canvas=new OffscreenCanvas(im.width,im.height),ctx=canvas.getContext('2d')!;
      ctx.drawImage(im,0,0);im.close();return ctx.getImageData(0,0,canvas.width,canvas.height).data;
    }
    const x=await pixels(a),y=await pixels(b);let changed=0;
    for(let i=0;i<x.length;i+=4)if(Math.max(...[0,1,2].map(c=>Math.abs(x[i+c]!-y[i+c]!)))>2)changed++;
    return changed/(x.length/4);
  },{a:screenshotBefore.toString('base64'),b:afterBatch.toString('base64')});
  assert.ok(batchDifference<.002,'instancing must preserve appearance: '+batchDifference);
  await page.evaluate(()=>{const w=(window as any).__genie.world,p=w.optimProbe;w.graphics.trackPrimitiveLOD(p.sphereRoot,p.detailed,{static:true,screenPixels:[180,90]});});
  await page.waitForFunction((n:number)=> (window as any).__genie.triangles<n-1000,batched.triangles);
  const simplified=await read();assert.equal(simplified.q.diagnostics.generatedLODGroups,1);assert.ok(simplified.triangles<batched.triangles*.55);
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({spatialUpscale:true,renderScale:.65}));
  await page.waitForFunction(()=> (window as any).__genie.graphics?.upscaleActive===true);
  const upscaled=await read();assert.equal(upscaled.q.pixelRatio,1.3);assert.equal(upscaled.q.displayPixelRatio,2);assert.equal(upscaled.canvasWidth,1280);
  assert.equal(upscaled.probe,921);assert.equal(upscaled.glError,0);
  const afterUpscale=await page.screenshot();
  const background=await page.evaluate(async ({a,b})=>{
    const pixel=async (encoded:string)=>{
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),im=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const canvas=new OffscreenCanvas(im.width,im.height),ctx=canvas.getContext('2d')!;
      ctx.drawImage(im,0,0);im.close();return [...ctx.getImageData(0,0,1,1).data];
    };
    return [await pixel(a),await pixel(b)];
  },{a:screenshotBefore.toString('base64'),b:afterUpscale.toString('base64')});
  assert.deepEqual(background[0],background[1],'spatial-only must not change the authored scene background');
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({quality:'balanced'}));
  await page.waitForFunction(()=> (window as any).__genie.world.optimProbe.stream.userData.streamTier==='balanced');
  const balanced=await read();assert.equal(balanced.stream,32);assert.ok(downloads.includes(MID));
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({quality:'low'}));
  await page.waitForFunction(()=> (window as any).__genie.graphics?.tier==='low'&&(window as any).__genie.world.optimProbe.stream.userData.streamTier==='low');
  const low=await read();assert.equal(low.stream,16);assert.equal(low.canvasWidth,640);assert.equal(low.q.spatialUpscale,false);assert.equal(low.probe,921);
  const assets=process.env.PUMP_GRAPHICS_ARTIFACT_DIR;
  if(assets){await mkdir(assets,{recursive:true});for(const [name,buffer] of [['optimization-before.png',screenshotBefore],['optimization-batched.png',afterBatch],['optimization-upscaled.png',afterUpscale]] as const)await writeFile(path.join(assets,name),buffer);}
  assert.deepEqual([...before.errors,...batched.errors,...upscaled.errors,...low.errors,...errors],[]);
  t.diagnostic(JSON.stringify({before,batched,batchDifference,simplified,upscaled,balanced,low,downloads}));
});
