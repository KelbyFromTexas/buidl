import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME, serve, launch } from '../genie/test-game.ts';

const fixture=`import * as T from 'three';
export default {setup(w){
  w.graphics.configure({quality:'high', exposure:1.05, ambientOcclusion:false, occlusionRadius:.95, occlusionStrength:.6});
  // Identical bloom/output/AA baseline so the image difference isolates AO.
  w.fx.post({bloom:.000001,threshold:10});
  w.controller.mode='none'; w.controller.avatars=false;w.controller.genie=false;
  w.camera.position.set(5.2,4.05,6.5);w.camera.lookAt(0,.78,0);
  w.scene.background=new T.Color(0x27323c);
  w.scene.add(new T.HemisphereLight(0xe6efff,0x76808d,1.6));
  const key=new T.DirectionalLight(0xfff3df,1.3);
  key.position.set(3,6,4);w.scene.add(key);
  const m=new T.MeshStandardMaterial({color:0xa8b2ad,roughness:.74});
  const accent=new T.MeshStandardMaterial({color:0x8da7b0,roughness:.56});
  const warm=new T.MeshStandardMaterial({color:0xc4aa86,roughness:.69});
  const box=(x,y,z,sx,sy,sz,mat)=>{const b=new T.Mesh(new T.BoxGeometry(sx,sy,sz),mat);b.position.set(x,y,z);w.add(b);return b;};
  box(0,-.1,0,7,.2,6,m);
  box(0,1,-2.65,7,2,.3,m);
  box(-3.35,1,0,.3,2,5,m);
  box(-1.35,.5,-.35,1,1,1.1,accent);
  box(-1.35,1.25,-.35,.7,.5,.8,accent);
  box(.45,.45,-.45,1.4,.9,1.5,warm);
  box(.98,.8,.75,.3,1.6,.32,m);
  box(.15,.35,1.35,.8,.7,.8,m);
  w.me.data.contactProbe=731;
}};`;

test('real WebGL contact occlusion adds measurable localized grounding, survives quality changes, releases buffers',{timeout:120_000},async t=>{
  let browser;
  try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:640,height:360},deviceScaleFactor:1});
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'||m.text().includes('Optional visual effects unavailable'))errors.push(m.text());});
  const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  await page.route('**/*',r=>serve(r,fixture,html,u=>errors.push(u)));
  await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(()=> (window as any).__genie?.ready,undefined,{timeout:45000});
  const read=()=>page.evaluate(()=>{
    const s=(window as any).__genie,w=s.world;
    return {q:s.graphics,calls:s.calls,textures:w.renderer.info.memory.textures,frame:s.frames,errors:s.errors,probe:w.me.data.contactProbe};
  });
  const baseline=await read();assert.equal(baseline.q.occlusionRequested,false);
  const before=await page.screenshot({animations:'disabled'});
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({ambientOcclusion:true}));
  await page.waitForFunction(()=> (window as any).__genie.graphics?.occlusionActive===true,undefined,{timeout:30_000});
  const high=await read();assert.equal(high.q.occlusionTaps,12);assert.equal(high.probe,731);
  assert.ok(high.calls>baseline.calls,'the actual effect pass draws');
  const enhanced=await page.screenshot({animations:'disabled'});
  const delta=await page.evaluate(async ({a,b})=>{
    async function pixels(encoded:string){
      const binary=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      const image=await createImageBitmap(new Blob([binary],{type:'image/png'}));
      const canvas=new OffscreenCanvas(image.width,image.height),ctx=canvas.getContext('2d')!;
      ctx.drawImage(image,0,0);image.close();return ctx.getImageData(0,0,canvas.width,canvas.height).data;
    }
    const p=await pixels(a),q=await pixels(b);
    let darkened=0,brightened=0,unchanged=0,max=0,net=0;
    for(let i=0;i<p.length;i+=4){
      const d=(p[i]!-q[i]!+p[i+1]!-q[i+1]!+p[i+2]!-q[i+2]!)/3;
      if(d>3)darkened++;else if(d< -3)brightened++;else unchanged++;
      max=Math.max(max,d);net+=d;
    }
    return {darkened,brightened,unchanged,max,net,total:p.length/4};
  },{a:before.toString('base64'),b:enhanced.toString('base64')});
  assert.ok(delta.darkened>200,JSON.stringify(delta));
  assert.ok(delta.unchanged>delta.total*.65,'most pixels keep the authored lighting: '+JSON.stringify(delta));
  assert.ok(delta.darkened>delta.brightened*3,JSON.stringify(delta));
  assert.ok(delta.max>8,JSON.stringify(delta));
  const evidence=process.env.PUMP_VISUAL_ARTIFACT_DIR;
  if(evidence){await mkdir(evidence,{recursive:true});await writeFile(path.join(evidence,'contact-occlusion-before.png'),before);await writeFile(path.join(evidence,'contact-occlusion-high.png'),enhanced);}
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({quality:'balanced'}));
  await page.waitForFunction(()=> (window as any).__genie.graphics?.occlusionTaps===6);
  const balanced=await read();assert.equal(balanced.probe,731);
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({quality:'low'}));
  await page.waitForFunction((f:number)=> (window as any).__genie.frames>f+3 && (window as any).__genie.graphics?.tier==='low',balanced.frame);
  const low=await read();assert.equal(low.q.occlusionActive,false);assert.equal(low.q.occlusionTaps,0);
  assert.ok(low.calls<high.calls);assert.ok(low.textures<high.textures);assert.equal(low.probe,731);
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({quality:'high'}));
  await page.waitForFunction(()=> (window as any).__genie.graphics?.occlusionActive===true);
  const restored=await read();assert.equal(restored.probe,731);
  // AO must work without a bloom request and without stale effect targets.
  await page.evaluate(()=> (window as any).__genie.world.fx.post({bloom:0}));
  await page.waitForFunction(({frame,direct,glow})=> (window as any).__genie.frames>frame+3 &&
    (window as any).__genie.graphics?.occlusionActive===true &&
    (window as any).__genie.calls>direct && (window as any).__genie.calls<glow,
    {frame:restored.frame,direct:low.calls,glow:restored.calls});
  const aoOnly=await read();assert.ok(aoOnly.calls<restored.calls);assert.equal(aoOnly.probe,731);
  const software=await page.evaluate(()=>{
    const gl=(window as any).__genie.world.renderer.getContext(),ext=gl.getExtension('WEBGL_debug_renderer_info');
    return !!ext && /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)));
  });
  await page.evaluate(()=> (window as any).__genie.world.graphics.configure({quality:'auto'}));
  await page.waitForFunction((f:number)=> (window as any).__genie.frames>f+2 && (window as any).__genie.graphics?.adaptive===true,aoOnly.frame);
  const automatic=await read();assert.equal(automatic.probe,731);
  if(software){assert.equal(automatic.q.tier,'low');assert.equal(automatic.q.occlusionActive,false);}
  assert.deepEqual([...baseline.errors,...high.errors,...low.errors,...restored.errors,...aoOnly.errors,...automatic.errors,...errors],[]);
  t.diagnostic(JSON.stringify({delta,high,balanced,low,restored,aoOnly,automatic,software}));
});
