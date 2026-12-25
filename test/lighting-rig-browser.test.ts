import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {test} from 'node:test';
import {launchChrome} from '../genie/browser.ts';

test('WebGL renders real cascaded soft sun shadows, reflected environment and baked spatial irradiance', {timeout:90_000}, async t=>{
  let browser;
  try{browser=await launchChrome({timeout:10_000,args:['--enable-unsafe-swiftshader']});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  try{
    const page=await browser.newPage({viewport:{width:480,height:320}});
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',msg=>{if(msg.type()==='error'||/WebGL.*(?:INVALID|incomplete)/i.test(msg.text()))errors.push(msg.text());});
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='http://lighting.test')return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0}</style><canvas></canvas><script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script>'});
      const file=url.pathname.startsWith('/engine/')?'..'+url.pathname:
        url.pathname.startsWith('/vendor/three/')?'../node_modules/three/'+url.pathname.slice('/vendor/three/'.length):null;
      if(!file||file.includes('..',2))return route.abort();
      try{return await route.fulfill({contentType:'text/javascript',body:await readFile(new URL(file,import.meta.url))});}
      catch{return route.abort();}
    });
    await page.goto('http://lighting.test/');
    const result=await page.evaluate(async()=>{
      const T=await import('three'),{createLightingRig}=await import('/engine/lighting-rig.js');
      const {createSurfaces}=await import('/engine/surfaces.js');
      const W=480,H=320,renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
      renderer.setSize(W,H,false);renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFShadowMap;
      renderer.toneMapping=T.ACESFilmicToneMapping;renderer.outputColorSpace=T.SRGBColorSpace;
      const scene=new T.Scene();scene.background=new T.Color(0x243746);
      const camera=new T.PerspectiveCamera(48,W/H,.1,1000);camera.position.set(6,5.2,9);camera.lookAt(0,.5,-1);
      const state={tier:'high',shadows:true};const world={THREE:T,scene,camera,renderer,graphics:{get:()=>state},surfaces:null as any};
      world.surfaces=createSurfaces(world);
      const rig=createLightingRig(world),materials:any[]=[],meshes:any[]=[];
      const mat=(color:number,roughness=.8,metalness=0)=>{const m=new T.MeshStandardMaterial({color,roughness,metalness});materials.push(m);return m;};
      const stone=mat(0x7d817e),steel=mat(0xbac3c9,.23,.94),wood=mat(0x927652);
      const add=(geometry:any,m:any,x:number,y:number,z:number)=>{
        const mesh=new T.Mesh(geometry,m);mesh.position.set(x,y,z);mesh.castShadow=mesh.receiveShadow=true;
        scene.add(mesh);meshes.push(mesh);return mesh;
      };
      add(new T.BoxGeometry(22,.2,22),stone,0,-.1,-4);
      add(new T.BoxGeometry(1.2,2.5,1.3),wood,0,1.25,0);
      add(new T.SphereGeometry(.83,48,24),steel,-2,.83,-1);
      add(new T.BoxGeometry(1.3,1.2,1.3),wood,2.5,.6,-4);
      add(new T.BoxGeometry(1.7,3,1.7),wood,-1,1.5,-10);
      const gl=renderer.getContext();
      function draw(){
        rig.step(0);renderer.render(scene,camera);
        const rgba=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        let sum=0;for(let i=0;i<rgba.length;i+=4)sum+=.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2];
        const s=scene.getObjectByName('lighting: cascaded sun')?.shadow;
        return {rgba,luma:sum,glError:gl.getError(),stats:rig.stats(),map:s?.map?[s.map.width,s.map.height]:null};
      }
      rig.configure({preset:'daylight',distance:70,softness:3});
      const high=draw();
      state.tier='low';const low=draw();
      state.shadows=false;const unshadowed=draw();
      function changed(a:Uint8Array,b:Uint8Array){
        let n=0;for(let i=0;i<a.length;i+=4)if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>20)n++;return n;
      }
      // Actual directional occlusion must change rendered pixels; environment follows camera zone.
      rig.reflectionZone({at:[6,5.2,9],size:[2,2,2],preset:'dusk'});
      const dusk=draw();
      // Separate test of native baked diffuse from all environment, direct and fill lights.
      rig.configure({preset:'facility',environment:false,intensity:0,ambient:0});
      const dark=draw(),coefficients=new Array(27*2).fill(0);
      // Constant SH lobe, warm on one end, cool on the other. Real interpolated GPU irradiance.
      coefficients[0]=2;coefficients[1]=.5;coefficients[2]=.2;
      coefficients[27]=.2;coefficients[28]=.5;coefficients[29]=2;
      const grid=rig.bakedIrradiance({at:[0,1,-1],size:[14,6,12],resolution:[2,1,1],coefficients});
      const baked=draw();
      const summary=(v:any)=>({luma:Math.round(v.luma),glError:v.glError,stats:v.stats,map:v.map});
      // Restore the useful scene for screenshot evidence.
      rig.removeIrradiance(grid);rig.configure({preset:'daylight',ambient:.18,environment:true,shadows:true,intensity:3});
      rig.removeReflectionZone(1);state.tier='high';state.shadows=true;draw();
      (window as any).disposeRig=()=>{rig.dispose();world.surfaces.dispose();for(const m of meshes){m.removeFromParent();m.geometry.dispose();}for(const m of materials)m.dispose();renderer.dispose();};
      return {high:summary(high),low:summary(low),unshadowed:summary(unshadowed),dusk:summary(dusk),dark:summary(dark),baked:summary(baked),
        shadowPixels:changed(high.rgba,unshadowed.rgba),reflectionPixels:changed(unshadowed.rgba,dusk.rgba),bakedPixels:changed(dark.rgba,baked.rgba)};
    });
    t.diagnostic(JSON.stringify(result));
    if(process.env.PUMP_LIGHTING_EVIDENCE){await mkdir(process.env.PUMP_LIGHTING_EVIDENCE,{recursive:true});await page.screenshot({path:process.env.PUMP_LIGHTING_EVIDENCE+'/lighting-rig-csm.png'});}
    await page.evaluate(()=>{(window as any).disposeRig();});
    assert.deepEqual(errors,[]);
    for(const r of [result.high,result.low,result.unshadowed,result.dusk,result.dark,result.baked])assert.equal(r.glError,0);
    assert.deepEqual(result.high.map,[2048,1024]);assert.deepEqual(result.low.map,[512,256]);assert.equal(result.unshadowed.map,null);
    assert.equal(result.high.stats.cascades,2);assert.ok(result.shadowPixels>150,'sun casters must actually shadow receivers');
    assert.ok(result.reflectionPixels>100,'reflection zone must change rendered pixels');
    assert.ok(result.bakedPixels>1000,'authored SH grid must illuminate many pixels');
    assert.ok(result.baked.luma>result.dark.luma*1.1);
  } finally {await browser.close();}
});
