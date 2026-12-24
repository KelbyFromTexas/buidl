import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';

test('preserveArt actually renders the same palette/shadows while LOD and drawing buffer scale on mobile', {timeout:120_000}, async t=>{
  let browser;
  try { browser=await launch(); } catch(e) { if(process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser unavailable'); }
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:280,height:360},deviceScaleFactor:2,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
  const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  const fixture=`import * as T from 'three'; export default { title:'PreserveArt fixture',
    setup(w){
      w.graphics.configure({preserveArt:true,quality:'high',exposure:1.1});
      w.controller.mode='none'; w.controller.genie=false; w.me.data.identity=73;
      const mat=new T.MeshStandardMaterial({color:0x8b7754,roughness:.8});
      const g=new T.Group(), fine=new T.Mesh(new T.SphereGeometry(2,24,16),mat), simple=new T.Mesh(new T.SphereGeometry(2,8,6),mat);
      fine.name='visual-near'; simple.name='visual-far'; g.add(fine,simple); w.add(g); g.name='identity-root';
      w.graphics.trackLOD(g,{levels:[{object:fine,distance:0},{object:simple,distance:30}]});
      const ambient=new T.HemisphereLight(0xdef2ff,0x665544,1.4);
      const light=new T.DirectionalLight(0xffe1bf,2); light.castShadow=true; light.userData.graphicsShadow=true;
      light.position.set(2,5,4); w.scene.add(ambient,light);
      w.camera.position.set(0,0,8); w.camera.lookAt(g.position);
    }
  };`;
  await page.route('**/*',r=>serve(r,fixture,html,u=>errors.push(u)));
  await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(()=>(window as any).__genie?.ready,undefined,{timeout:50_000});
  const read=()=>page.evaluate(()=>{
    const s=(window as any).__genie,w=s.world,r=w.renderer;
    const a=w.scene.getObjectByName('visual-near'),b=w.scene.getObjectByName('visual-far');
    return {tier:w.graphics.tier, reduced:w.graphics.reducedMotion, shadows:r.shadowMap.enabled, colorA:a.material.color.getHex(),colorB:b.material.color.getHex(),
      near:a.visible,far:b.visible,sameMaterial:a.material===b.material, width:r.domElement.width, frame:s.frames,diagnostics:w.graphics.get().diagnostics,
      identity:w.me.data.identity, exposure:r.toneMappingExposure, errors:s.errors};
  });
  const high=await read(); assert.equal(high.tier,'high'); assert.equal(high.near,true); assert.equal(high.sameMaterial,true);
  assert.equal(high.reduced,true); assert.equal(high.shadows,true);assert.ok(high.diagnostics.measured);
  const change=async(tier:string,z:number,frames:number)=>{
    await page.evaluate(({tier,z})=>{const w=(window as any).__genie.world; w.graphics.configure({quality:tier});w.camera.position.z=z;}, {tier,z});
    await page.waitForFunction(f=>(window as any).__genie.frames>f+4,frames,{timeout:30_000});
    return read();
  };
  const low=await change('low',25,high.frame);
  assert.equal(low.tier,'low'); assert.equal(low.far,true); assert.equal(low.near,false); assert.equal(low.shadows,true); assert.ok(low.width < high.width);
  const balanced=await change('balanced',8,low.frame);
  assert.equal(balanced.near,true); assert.ok(balanced.width>low.width); assert.equal(balanced.shadows,true);
  for(const row of [high,low,balanced]){
    assert.equal(row.identity,73); assert.equal(row.colorA,0x8b7754);assert.equal(row.colorB,row.colorA);
    assert.equal(row.exposure,1.1); assert.deepEqual(row.errors,[]);
  }
  assert.deepEqual(errors,[]);
  t.diagnostic(JSON.stringify({high,low,balanced}));
});
