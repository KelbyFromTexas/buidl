import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {test} from 'node:test';
import {launchChrome} from '../genie/browser.ts';

test('WebGL draws physical sky variation, clouds, haze, animated water and local rain/snow without errors',{timeout:60_000},async t=>{
  let browser;
  try{browser=await launchChrome({timeout:10_000,args:['--enable-unsafe-swiftshader']});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  try{
    const page=await browser.newPage({viewport:{width:192,height:128}}),errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'||/WebGL.*(?:INVALID|incomplete)/i.test(m.text()))errors.push(m.text());});
    const files={'/engine/atmospherics.js':'../engine/atmospherics.js','/three.module.js':'../node_modules/three/build/three.module.js','/three.core.js':'../node_modules/three/build/three.core.js'};
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());if(u.origin!=='http://atmosphere.test')return route.abort();
      if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><canvas></canvas>'});
      const file=files[u.pathname as keyof typeof files];if(!file)return route.abort();return route.fulfill({contentType:'text/javascript',body:await readFile(new URL(file,import.meta.url))});
    });await page.goto('http://atmosphere.test/');
    const result=await page.evaluate(async()=>{
      const T=await import('/three.module.js'),{createAtmospherics}=await import('/engine/atmospherics.js');
      const W=192,H=128,renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:false});renderer.setSize(W,H,false);renderer.toneMapping=T.ACESFilmicToneMapping;renderer.outputColorSpace=T.SRGBColorSpace;
      const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,W/H,.3,1000);camera.position.set(0,4,12);camera.lookAt(0,7,-14);
      const graphics={tier:'high',reducedMotion:false};const world={THREE:T,scene,camera,time:0,graphics};const a=createAtmospherics(world);
      const gl=renderer.getContext();
      function draw(){a.step();renderer.render(scene,camera);const rgba=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,rgba);return [...rgba];}
      function difference(x:number[],y:number[],start=0,end=W*H){let n=0;for(let i=start*4;i<end*4;i+=4)n+=Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2]);return n/((end-start)*3);}
      function sample(p:number[],x:number,y:number){return p.slice((y*W+x)*4,(y*W+x)*4+3);}
      a.configure({cloudCover:0,sunElevation:32,sunAzimuth:180,fogDensity:0});const clear=draw();
      a.configure({cloudCover:1});const cloudy=draw();a.configure({sunElevation:-10,cloudCover:0});const night=draw();
      a.configure({sunElevation:35,cloudCover:.2,fogDensity:0});camera.lookAt(0,0,-7);
      const water=a.water({width:200,length:200,ripple:.8,depth:4});const lake=draw();const preview=renderer.domElement.toDataURL('image/png');world.time=3;const ripple=draw();graphics.tier='low';const low=draw();graphics.reducedMotion=true;const frozen=draw();world.time=8;const frozen2=draw();
      a.removeWater(water);graphics.tier='high';graphics.reducedMotion=false;
      const material=new T.MeshBasicMaterial({color:0x100807});a.fogMaterial(material);
      const cube=new T.Mesh(new T.BoxGeometry(5,5,5),material);cube.position.set(0,2,-25);scene.add(cube);camera.lookAt(cube.position);
      a.configure({fogDensity:0});const noFog=draw();a.configure({fogDensity:.1,fogHeight:25,fogColor:0xc0d5e0});const dense=draw();a.configure({fogHeight:2,fogBase:-30});const above=draw();
      cube.removeFromParent();a.disable();scene.background=new T.Color(0x111922);camera.lookAt(0,4,-10);world.time=3;
      const dry=draw();a.precipitation({type:'rain',intensity:1,wind:[1,-.3]});const rain=draw();const rainStats=a.stats();world.time=3.4;const rainMoved=draw();
      graphics.tier='low';draw();const rainLow=a.stats();graphics.tier='high';a.precipitation({type:'snow',intensity:1});const snow=draw();const snowStats=a.stats();
      graphics.reducedMotion=true;const weatherReduced=draw();
      const out={preview,rain:difference(dry,rain),rainMotion:difference(rain,rainMoved),snow:difference(dry,snow),weatherReduced:difference(dry,weatherReduced),rainStats,rainLow,snowStats,cloud: difference(clear,cloudy),night:difference(clear,night),gradient:difference(clear,clear.slice(W*4).concat(clear.slice(0,W*4))),clearZenith:sample(clear,W/2,H-2),clearHorizon:sample(clear,W/2,H/2),ripple:difference(lake,ripple,0,W*H/2),mobile:difference(ripple,low,0,W*H/2),frozen:difference(frozen,frozen2),fog:sample(dense,W/2,H/2),clearCube:sample(noFog,W/2,H/2),aboveFog:sample(above,W/2,H/2),glError:gl.getError()};
      a.dispose();cube.geometry.dispose();material.dispose();renderer.dispose();return out;
    });
    const {preview,...metrics}=result;if(process.env.PUMP_ATMOSPHERE_PREVIEW)await writeFile(process.env.PUMP_ATMOSPHERE_PREVIEW,Buffer.from(preview.split(',')[1],'base64'));
    t.diagnostic(JSON.stringify(metrics));assert.deepEqual(errors,[]);assert.equal(result.glError,0);
    assert.ok(result.cloud>3);assert.ok(result.night>15);assert.notDeepEqual(result.clearZenith,result.clearHorizon);
    assert.ok(result.ripple>.1);assert.ok(result.mobile<30);assert.equal(result.frozen,0);
    assert.ok(result.rain>.02);assert.ok(result.rainMotion>.02);assert.ok(result.snow>.02);assert.equal(result.weatherReduced,0);
    assert.equal(result.rainStats.precipitationCount,720);assert.equal(result.rainLow.precipitationCount,160);assert.equal(result.snowStats.precipitationCount,720);
    assert.ok(result.fog[0]>result.clearCube[0]+40);assert.ok(Math.abs(result.aboveFog[0]-result.clearCube[0])<10);
  }finally{await browser.close();}
});
