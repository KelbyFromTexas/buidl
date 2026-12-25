import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';

test('industrial materials render real texels in WebGL without shader failures',{timeout:120000},async t=>{
 let browser;
 try{browser=await launchChrome({timeout:12000,args:['--enable-unsafe-swiftshader']});}
 catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
 try{
  const page=await browser.newPage({viewport:{width:768,height:540}}),errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'||/WebGL.*(?:INVALID|incomplete)/i.test(m.text()))errors.push(m.text());});
  const js:Record<string,string>={
   '/engine/industrial-surfaces.js':'../engine/industrial-surfaces.js','/engine/outdoor-surfaces.js':'../engine/outdoor-surfaces.js','/engine/tiles.js':'../engine/tiles.js','/engine/tiles-wasm.js':'../engine/tiles-wasm.js',
   '/engine/surfaces.js':'../engine/surfaces.js',
   '/engine/scanned-surfaces.js':'../engine/scanned-surfaces.js',
   '/engine/curated-assets-catalog.js':'../engine/curated-assets-catalog.js',
   '/three.module.js':'../node_modules/three/build/three.module.js',
   '/three.core.js':'../node_modules/three/build/three.core.js'};
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin!=='http://materials.test')return route.abort();
   if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0;background:#0c1115;color:#ddd;font:14px system-ui}canvas{display:block}</style><canvas></canvas>'});
   if(!js[u.pathname])return route.abort();
   return route.fulfill({contentType:'text/javascript',body:await readFile(new URL(js[u.pathname],import.meta.url))});
  });
  await page.goto('http://materials.test/');
  const result=await page.evaluate(async()=>{
   const T=await import('/three.module.js'),{createSurfaces}=await import('/engine/surfaces.js');
   const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
   renderer.setSize(768,540,false);renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.25;
   const scene=new T.Scene();scene.background=new T.Color(0x0c1115);
   const camera=new T.PerspectiveCamera(36,768/540,.1,20);camera.position.set(.2,.15,7.8);
   const surfaces=createSurfaces({THREE:T,scene});
   surfaces.environment('facility');
   scene.add(new T.HemisphereLight(0xbccbd5,0x59504a,1.15));
   const light=new T.DirectionalLight(0xffdfba,2.3);light.position.set(-3,4,5);scene.add(light);
   const cool=new T.DirectionalLight(0x9ad7ed,1);cool.position.set(4,-2,3);scene.add(cool);
   const meshes=surfaces.industrialKinds.map((kind:string,i:number)=>{
    const g=surfaces.meterUV(new T.BoxGeometry(1.70,1.3,.13));
    const m=surfaces.material(kind),mesh=new T.Mesh(g,m);
    mesh.position.set((i%3-1)*1.89,(1-Math.floor(i/3))*1.48,0);
    mesh.rotation.set(-.04,.09,0);
    scene.add(mesh);return {mesh,m,kind};
   });
   // Render real mapped cards then deliberately flatten them, compare pixel values.
   const gl=renderer.getContext();
   function frame(){renderer.render(scene,camera);const buf=new Uint8Array(768*540*4);gl.readPixels(0,0,768,540,gl.RGBA,gl.UNSIGNED_BYTE,buf);return {buf,err:gl.getError(),calls:renderer.info.render.calls};}
   const textured=frame();
   for(const {mesh,kind} of meshes)mesh.material=surfaces.material(kind,{detail:false});
   const flat=frame();let changed=0;
   for(let i=0;i<flat.buf.length;i+=4)if(Math.abs(flat.buf[i]-textured.buf[i])+Math.abs(flat.buf[i+1]-textured.buf[i+1])+Math.abs(flat.buf[i+2]-textured.buf[i+2])>12)changed++;
   for(const {mesh,m} of meshes){mesh.material.dispose();mesh.material=m;}
   frame(); // leave visible mapped swatches for the evidence screenshot
   return {calls:textured.calls,err:textured.err,flatErr:flat.err,changed,stats:surfaces.industrialStats()};
  });
  assert.deepEqual(errors,[]);
  assert.equal(result.err,0);assert.equal(result.flatErr,0);assert.equal(result.calls,9);
  assert.ok(result.changed>20000,'at least 20k pixels should change when mapped materials are flattened');
  assert.equal(result.stats.tileSets,9);
  if(process.env.PUMP_INDUSTRIAL_SHOTS){await mkdir(process.env.PUMP_INDUSTRIAL_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.PUMP_INDUSTRIAL_SHOTS,'industrial-pbr-board.png')});}
  t.diagnostic(JSON.stringify(result));
 }finally{await browser.close();}
});

test('curated concrete uses all four real on-demand scan maps at their measured tile scale',{timeout:120000},async t=>{
 let browser;
 try{browser=await launchChrome({timeout:12000,args:['--enable-unsafe-swiftshader']});}
 catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
 try {
  const page=await browser.newPage({viewport:{width:160,height:120}}), errors:string[]=[], assets:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'||/WebGL.*(?:INVALID|incomplete)/i.test(m.text()))errors.push(m.text());});
  const files=['surfaces.js','industrial-surfaces.js','outdoor-surfaces.js','tiles.js','tiles-wasm.js','curated-assets.js','curated-assets-catalog.js','assets.js','scanned-surfaces.js','texture-stream.js'];
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.origin!=='http://scans.test')return route.abort();
   if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><canvas></canvas>'});
   if(/^\/assets\/[0-9a-f]{32}\.jpg$/.test(u.pathname)){
    assets.push(u.pathname);
    return route.fulfill({contentType:'image/jpeg',headers:{'access-control-allow-origin':'*'},body:await readFile(new URL('../engine/curated-library/'+u.pathname.split('/').at(-1),import.meta.url))});
   }
   if(files.includes(u.pathname.split('/').at(-1)!)&&u.pathname.startsWith('/engine/'))return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('..'+u.pathname,import.meta.url))});
   if(['/three.module.js','/three.core.js'].includes(u.pathname))return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../node_modules/three/build'+u.pathname,import.meta.url))});
   return route.abort();
  });
  await page.goto('http://scans.test/');
  const r=await page.evaluate(async()=>{
   const T=await import('/three.module.js'),{createSurfaces}=await import('/engine/surfaces.js'),{installCuratedAssets}=await import('/engine/curated-assets.js');
   const scene=new T.Scene(), world={THREE:T,scene};
   const s=createSurfaces(world);installCuratedAssets(world);
   const m=s.material('concreteStained');const first=m.map;
   const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:false,preserveDrawingBuffer:true});renderer.setSize(160,120,false);
   const cam=new T.PerspectiveCamera(45,160/120,.1,30);cam.position.set(0,0,7);
   scene.add(new T.HemisphereLight(0xffffff,0x666666,2));
   const dir=new T.DirectionalLight(0xffffff,1.5);dir.position.set(3,3,4);scene.add(dir);
   const mesh=new T.Mesh(s.meterUV(new T.PlaneGeometry(5,5)),m);scene.add(mesh);
   const gl=renderer.getContext();const frame=()=>{
    renderer.render(scene,cam);const pixels=new Uint8Array(160*120*4);gl.readPixels(0,0,160,120,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;
   };
   const before=frame(), fallback=m.userData.curatedMaterialStatus;
   await world.curated.ready();await Promise.resolve();await Promise.resolve();
   const after=frame();let changed=0;
   for(let i=0;i<after.length;i+=4)if(Math.abs(after[i]-before[i])+Math.abs(after[i+1]-before[i+1])+Math.abs(after[i+2]-before[i+2])>12)changed++;
   const out={changed,error:gl.getError(),fallback,ready:m.userData.curatedMaterialStatus,swap:m.map!==first,metalness:m.metalness,
    maps:[m.map,m.normalMap,m.roughnessMap,m.aoMap].map(t=>({id:t.userData.curatedId,width:t.image.width,repeat:t.repeat.x,colorSpace:t.colorSpace}))};
   mesh.geometry.dispose();m.dispose();s.dispose();world.curated.dispose();renderer.dispose();return out;
  });
  assert.deepEqual(errors,[]);
  assert.equal(new Set(assets).size,4);assert.equal(assets.length,4);
  assert.equal(r.error,0);assert.equal(r.fallback,'loading');assert.equal(r.ready,'ready');assert.equal(r.swap,true);assert.equal(r.metalness,0);
  assert.deepEqual(r.maps.map(x=>x.repeat),[.2,.2,.2,.2]);assert.deepEqual(r.maps.map(x=>x.width),[1024,1024,1024,1024]);
  assert.deepEqual(r.maps.map(x=>x.colorSpace),['srgb','','','']);assert.ok(r.changed>1000);
  t.diagnostic(JSON.stringify(r));
 }finally{await browser.close();}
});
