import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {launchChrome} from '../genie/browser.ts';

test('tile-local vertices retain the same camera-relative WebGL silhouette at origin and ±25.45km', {timeout:60_000}, async t=>{
  let browser;
  try {browser=await launchChrome({timeout:10_000,args:['--enable-unsafe-swiftshader']});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  try{
    const page=await browser.newPage({viewport:{width:128,height:96}});
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',msg=>{if(msg.type()==='error'||/WebGL.*(?:INVALID|incomplete)/i.test(msg.text()))errors.push(msg.text());});
    const sources={'/three.module.js':'../node_modules/three/build/three.module.js','/three.core.js':'../node_modules/three/build/three.core.js'};
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!=='http://large-world-precision.test')return route.abort();
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><canvas></canvas>'});
      const file=sources[url.pathname as keyof typeof sources];
      if(!file)return route.abort();
      return route.fulfill({contentType:'text/javascript',body:await readFile(new URL(file,import.meta.url))});
    });
    await page.goto('http://large-world-precision.test/');
    const result=await page.evaluate(async()=>{
      const T=await import('/three.module.js');
      const W=128,H=96,renderer=new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:false});
      renderer.setSize(W,H,false);renderer.setClearColor(0x101416);
      const scene=new T.Scene(),camera=new T.PerspectiveCamera(50,W/H,.025,2000);
      // 8cm mesh at sub-meter camera distance magnifies millimeter visual
      // changes enough to measure, while still using a normal relative matrix.
      const root=new T.Group(),geometry=new T.BoxGeometry(.08,.08,.05),material=new T.MeshBasicMaterial({color:0xd6ecf2});
      const object=new T.Mesh(geometry,material);root.add(object);
      // Also cover instancing with local translations, never global f32 transforms.
      const instances=new T.InstancedMesh(geometry,material,1);
      const local=new T.Matrix4().makeTranslation(-.09,.035,0);instances.setMatrixAt(0,local);root.add(instances);scene.add(root);
      const edge=Math.sqrt(1000)*1609.344/2,gl=renderer.getContext();
      function draw(originX:number,originZ:number,dx:number){
        root.position.set(originX,1,originZ);object.position.set(.047+dx,0,0);
        camera.position.set(originX,1,originZ+.28);camera.lookAt(originX,1,originZ);
        renderer.render(scene,camera);
        const rgba=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        let lit=0,centroid=0;
        for(let i=0;i<W*H;i++){
          const o=i*4;
          if(rgba[o]>120){
            lit++;centroid+=i%W;
          }
        }
        return {rgba,lit,centroid:centroid/lit,error:gl.getError()};
      }
      const local0=draw(0,0,0),edge0=draw(edge,-edge,0),edge1=draw(edge,-edge,.001),local1=draw(0,0,.001);
      const diff=(a:Uint8Array,b:Uint8Array)=>{let count=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i])count++;return count;};
      const out={lit:local0.lit,edgeDiff:diff(local0.rgba,edge0.rgba),movedEdgeDiff:diff(local1.rgba,edge1.rgba),
        motionDiff:diff(edge0.rgba,edge1.rgba),centroidMotion:edge1.centroid-edge0.centroid,errors:[local0.error,edge0.error,edge1.error,local1.error]};
      instances.dispose();geometry.dispose();material.dispose();renderer.dispose();
      return out;
    });
    t.diagnostic(JSON.stringify(result));assert.deepEqual(errors,[]);
    assert.deepEqual(result.errors,[0,0,0,0]);assert.ok(result.lit>100);
    assert.ok(result.edgeDiff<=8,'same scene should rasterize the same at map edge');
    assert.ok(result.movedEdgeDiff<=8,'same moved scene should rasterize the same at map edge');
    assert.ok(result.motionDiff>0,'one millimeter move must remain visible in close-up at map edge');
  }finally{await browser.close();}
});
