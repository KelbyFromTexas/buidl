// Exercise a real renderer, not just JS light counts.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {launchChrome} from '../genie/browser.ts';

test('WebGL interior preserves its local light composition across quality and responds visibly to power', {timeout:60_000}, async t=>{
  let browser;
  try{browser=await launchChrome({timeout:10_000,args:['--enable-unsafe-swiftshader']});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  try{
    const page=await browser.newPage({viewport:{width:160,height:112}});
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',msg=>{if(msg.type()==='error'||/WebGL.*(?:INVALID|incomplete)/i.test(msg.text()))errors.push(msg.text());});
    const sources={
      '/engine/interior-lighting.js':'../engine/interior-lighting.js',
      '/engine/surfaces.js':'../engine/surfaces.js',
      '/engine/industrial-surfaces.js':'../engine/industrial-surfaces.js','/engine/outdoor-surfaces.js':'../engine/outdoor-surfaces.js','/engine/tiles.js':'../engine/tiles.js','/engine/tiles-wasm.js':'../engine/tiles-wasm.js',
      '/engine/scanned-surfaces.js':'../engine/scanned-surfaces.js',
      '/engine/curated-assets-catalog.js':'../engine/curated-assets-catalog.js',
      '/three.module.js':'../node_modules/three/build/three.module.js',
      '/three.core.js':'../node_modules/three/build/three.core.js',
    };
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='http://interior.test')return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><canvas></canvas>'});
      const file=sources[url.pathname as keyof typeof sources];
      if(!file)return route.abort();
      return route.fulfill({contentType:'text/javascript',body:await readFile(new URL(file,import.meta.url))});
    });
    await page.goto('http://interior.test/');
    const result=await page.evaluate(async()=>{
      const T=await import('/three.module.js'), {createInteriorLighting}=await import('/engine/interior-lighting.js');
      const {createSurfaces}=await import('/engine/surfaces.js');
      const W=160,H=112,renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:false});
      renderer.setSize(W,H,false);renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
      renderer.toneMapping=T.ACESFilmicToneMapping;renderer.outputColorSpace=T.SRGBColorSpace;
      const scene=new T.Scene();scene.background=new T.Color(0x1d2428);
      const camera=new T.PerspectiveCamera(56,W/H,0.1,30);camera.position.set(0,1.65,4);camera.lookAt(0,0.55,-2.8);
      const state={tier:'high',shadows:true,preserveArt:true,exposure:1};
      const graphics={get:()=>({...state}),configure:(s:any)=>{Object.assign(state,s);renderer.toneMappingExposure=state.exposure;}};
      const world={THREE:T,scene,camera,graphics,surfaces:null as any};
      world.surfaces=createSurfaces(world);
      const lights=createInteriorLighting(world);
      lights.configure({ambient:0.22,fog:0.012});
      const mat=new T.MeshStandardMaterial({color:0xa6a5a0,roughness:.86,metalness:0});
      const steel=new T.MeshStandardMaterial({color:0x63717a,roughness:.5,metalness:.35});
      const meshes:any[]=[];
      function box(s:number[],p:number[],material=mat){
        const m=new T.Mesh(new T.BoxGeometry(...s),material);m.position.set(...p);m.castShadow=m.receiveShadow=true;scene.add(m);meshes.push(m);return m;
      }
      box([5,.2,9],[0,-.1,-1]);
      box([5,3,.22],[0,1.5,-5.6]);
      box([.22,3,9],[-2.5,1.5,-1]);
      box([.22,3,9],[2.5,1.5,-1]);
      box([1.0,1.0,1.0],[-.65,.5,-2],steel);
      box([0.85,1.45,0.85],[1.3,.725,-3.5],steel);
      const warm=lights.fixture({at:[0,2.85,-1.0],style:'warm',intensity:30,range:10,visible:false});
      const fluorescent=lights.fixture({at:[-1.4,2.85,-4.5],style:'fluorescent',intensity:18,range:9,visible:false});
      lights.step(0);
      const gl=renderer.getContext();
      function draw(){
        renderer.render(scene,camera);
        const rgba=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        let luma=0,lit=0,bright=0,red=0,blue=0;
        for(let i=0;i<rgba.length;i+=4){
          const v=0.2126*rgba[i]+0.7152*rgba[i+1]+0.0722*rgba[i+2];
          luma+=v;red+=rgba[i];blue+=rgba[i+2];if(v>25)lit++;if(v>150)bright++;
        }
        const shadow=scene.getObjectByName('facility: pooled practical 0')?.shadow;
        return {luma,lit,bright,red,blue,glError:gl.getError(),calls:renderer.info.render.calls,
          shadowSize:shadow?.mapSize.x,shadowAllocated:!!shadow?.map,stats:lights.stats()};
      }
      const high=draw();assertEnvironment();
      function assertEnvironment(){if(scene.environment?.name!=='surface probe: facility')throw Error('room probe missing');}
      state.tier='low';lights.step(1/60);const mobile=draw();
      lights.setPower(warm,false);lights.setPower(fluorescent,false);lights.step(0);const off=draw();
      lights.dispose();world.surfaces.dispose();
      for(const m of meshes){m.removeFromParent();m.geometry.dispose();}
      mat.dispose();steel.dispose();renderer.dispose();
      return {high,mobile,off};
    });
    t.diagnostic(JSON.stringify(result));assert.deepEqual(errors,[]);
    for(const sample of Object.values(result))assert.equal(sample.glError,0);
    assert.equal(result.high.stats.active,2);assert.equal(result.mobile.stats.active,2);assert.equal(result.off.stats.active,0);
    assert.equal(result.high.stats.shadowLights,1);assert.equal(result.mobile.stats.shadowLights,1);
    assert.equal(result.high.shadowSize,1024);assert.equal(result.mobile.shadowSize,512);
    assert.equal(result.high.shadowAllocated,true);assert.equal(result.mobile.shadowAllocated,true);
    assert.ok(result.high.luma>result.off.luma*1.15,'direct lights must brighten rendered corridor');
    assert.ok(Math.abs(result.mobile.luma/result.high.luma-1)<0.17,'adaptive tier changes preserve light composition');
    assert.ok(result.high.bright>result.off.bright+300,'motivated practicals produce brighter pools');
    assert.ok(result.off.lit>1000,'indirect fill leaves the playable scene visible without practicals');
  }finally{await browser.close();}
});
