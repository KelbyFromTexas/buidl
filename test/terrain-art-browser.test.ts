import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {CURATED_ASSETS} from '../engine/curated-assets-catalog.js';

test('WebGL terrain renders real scanned blend, instanced grass, decals and distant fallback without shader errors',{timeout:90000},async t=>{
  let browser;
  try{browser=await launchChrome({timeout:10000,args:['--enable-unsafe-swiftshader']});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  try{
    const page=await browser.newPage({viewport:{width:640,height:400}});
    const errors:string[]=[],assets=new Set<string>();
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'||/WebGL.*(?:INVALID|incomplete)|THREE.WebGLProgram/i.test(m.text()))errors.push(m.text());});
    const files=['large-world.js','large-world-regions.js','terrain-edits.js','terrain-blend.js','streamed-vegetation.js','materials.js','decals.js','scanned-surfaces.js','curated-assets.js','curated-assets-catalog.js','assets.js','texture-stream.js'];
    const ids=new Set(CURATED_ASSETS.filter(x=>x.kind==='texture').map(x=>x.assetId));
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!=='http://terrain-art.test')return route.abort();
      if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><canvas></canvas>'});
      if(u.pathname.startsWith('/assets/')&&ids.has(u.pathname.split('/').at(-1)!)){
        const id=u.pathname.split('/').at(-1)!;assets.add(id);
        return route.fulfill({contentType:'image/jpeg',body:await readFile(new URL('../engine/curated-library/'+id,import.meta.url))});
      }
      if(u.pathname.startsWith('/engine/')&&files.includes(u.pathname.split('/').at(-1)!))return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('..'+u.pathname,import.meta.url))});
      if(['/three.module.js','/three.core.js'].includes(u.pathname))return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../node_modules/three/build'+u.pathname,import.meta.url))});
      return route.abort();
    });
    await page.goto('http://terrain-art.test/');
    const result=await page.evaluate(async()=>{
      const T=await import('/three.module.js'),{createLargeWorld}=await import('/engine/large-world.js'),{installCuratedAssets}=await import('/engine/curated-assets.js'),{createDecals}=await import('/engine/decals.js');
      const scene=new T.Scene();let ground=()=>0;
      const world={THREE:T,scene,me:{pos:new T.Vector3()},graphics:{tier:'high'},ground(f){const old=ground;ground=f;return old;},groundAt(x,z){return ground(x,z);},add(o){scene.add(o)},remove(o){o.removeFromParent();}};
      installCuratedAssets(world);
      const terrain=createLargeWorld(world).build({areaSquareMiles:1000,chunkMeters:64,detailStep:2,viewRings:2,seed:821,relief:0,baseHeight:0,terrainBlend:true,vegetation:{density:96,rings:2}});
      for(let i=0;i<60;i++)terrain.update([0,0]);
      const decals=createDecals(world);decals.add({at:[0,0,-1],ground:true,kind:'scuff',size:[5,3],opacity:1});
      const renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),preserveDrawingBuffer:true,antialias:false});
      renderer.setSize(640,400,false);renderer.setClearColor(0x759baa);
      scene.add(new T.HemisphereLight(0xfffbef,0x77745b,2.1));
      const sun=new T.DirectionalLight(0xffe9c2,2);sun.position.set(8,12,4);scene.add(sun);
      const camera=new T.PerspectiveCamera(48,640/400,.1,500);camera.position.set(7,5,8);camera.lookAt(0,0,-1);
      const gl=renderer.getContext();
      function frame(){
        renderer.render(scene,camera);const data=new Uint8Array(640*400*4);
        gl.readPixels(0,0,640,400,gl.RGBA,gl.UNSIGNED_BYTE,data);
        return {data,error:gl.getError(),calls:renderer.info.render.calls};
      }
      const delta=(a,b)=>{let changed=0;for(let i=0;i<a.data.length;i+=4)if(Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2])>8)changed++;return changed;};
      terrain.vegetation.root.visible=false;decals.root.visible=false;
      const before=frame(),fallback=terrain.stats().terrainBlend;
      await world.curated.ready();await Promise.resolve();await Promise.resolve();
      const after=frame(),ready=terrain.stats().terrainBlend;
      terrain.vegetation.root.visible=true;const grass=frame();
      decals.root.visible=true;const marked=frame();
      const instances=terrain.stats().vegetation.instances;
      // At the same far camera position, the material falls back rather than
      // applying full-rate, high-frequency scans over the 1000mi² map.
      terrain.vegetation.root.visible=false;decals.root.visible=false;
      camera.position.set(0,220,0);camera.lookAt(0,0,-.01);const far=frame();
      camera.position.set(7,5,8);camera.lookAt(0,0,-1);terrain.vegetation.root.visible=true;decals.root.visible=true;frame();
      globalThis.__disposeTerrainArt=()=>{decals.dispose();terrain.dispose();world.curated.dispose();renderer.dispose();};
      return {fallback,ready,blendChanged:delta(before,after),grassChanged:delta(after,grass),decalChanged:delta(grass,marked),instances,
        errors:[before.error,after.error,grass.error,marked.error,far.error],calls:[before.calls,after.calls,grass.calls,marked.calls,far.calls]};
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors,[]);assert.deepEqual(result.errors,[0,0,0,0,0]);
    assert.equal(result.fallback,'loading');assert.equal(result.ready,'ready');
    assert.ok(result.blendChanged>10000);assert.ok(result.grassChanged>300);assert.ok(result.decalChanged>40);
    assert.ok(result.instances>800);assert.ok(result.calls[2]>result.calls[1]);assert.ok(result.calls[3]>result.calls[2]);
    const expected=CURATED_ASSETS.filter(x=>/^(meadow-grass|forest-floor|rock-surface)-(color|normal|roughness)$/.test(x.id)).map(x=>x.assetId).sort();
    assert.deepEqual([...assets].sort(),expected);
    const screenshot=await page.screenshot();assert.ok(screenshot.length>1000);
    if(process.env.PUMP_TERRAIN_ART_EVIDENCE){await mkdir(process.env.PUMP_TERRAIN_ART_EVIDENCE,{recursive:true});await writeFile(path.join(process.env.PUMP_TERRAIN_ART_EVIDENCE,'terrain-blend-grass-decals.png'),screenshot);}
    await page.evaluate(()=>globalThis.__disposeTerrainArt());
  }finally{await browser.close();}
});
