// Local-only QA: render the repository's actual starters through the same secured frame as Play.
// Usage: GENIE_CHROME_PATH=/path/to/chrome node bench/graphics-scenes.mjs <checkout> <new-output-dir> baseline|candidate [shot-label ...]
// Another checkout needs the same installed dependencies. The bench itself never fetches assets or starts a provider.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const [sourceArg, outputArg, variant, ...labels] = process.argv.slice(2);
if (!sourceArg || !outputArg || !['baseline','candidate'].includes(variant)) throw Error('Expected <checkout> <new-output-dir> baseline|candidate');
const source = path.resolve(sourceArg), output = path.resolve(outputArg);
const { launch, serve, GAME, NO_POINTER_LOCK } = await import(pathToFileURL(path.join(source,'genie/test-game.ts')));
const frameHtml = await readFile(path.join(source,'engine/frame.html'),'utf8');
const shots = {
  field: { start:[0,0,0], at:[7,4.2,10], look:[0,1,-4] },
  blank: { start:[0,0,9], at:[11,8.5,12], look:[0,0.8,-1] },
  colossus: { start:[0,0,18], at:[4,5.3,20], look:[0,4.4,0] }
};
const jobs = Object.keys(shots).map(scene=>({scene, label:scene+'-desktop', width:900,height:506, touch:false, reduced:false, quality:'high'}));
jobs.push({scene:'field',label:'field-phone-reduced',width:390,height:740,touch:true,reduced:true,quality:'auto'});
for (const label of labels) assert.ok(jobs.some(j=>j.label===label),'Unknown shot: '+label);
await mkdir(output,{recursive:true});
const all=[];
const browser=await launch();
try {
 for(const job of jobs.filter(j=>!labels.length || labels.includes(j.label))){
  const {scene,label,width,height,touch,reduced,quality}=job;
  const code=await readFile(path.join(source,'games-templates',scene,'game.js'),'utf8');
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,hasTouch:touch,isMobile:touch,reducedMotion:reduced?'reduce':'no-preference',serviceWorkers:'block',acceptDownloads:false});
  try {
   const issues=[];
   await context.route('**/*', route=>serve(route,code,frameHtml,url=>issues.push('Unserved '+url)).catch(e=>issues.push(String(e))));
   await context.routeWebSocket(/.*/, ws=>{issues.push('Unexpected WebSocket');return ws.close();});
   await context.addInitScript(NO_POINTER_LOCK);
   await context.addInitScript(({shot,quality})=>{
    // Fixed simulation step, same shot and RNG seed. Freeze after exactly 20 draws so the
    // screenshot and counters refer to one game frame. Actual wall time is sampled independently.
    let state=11939;
    Math.random=()=>((state=Math.imul(state,1664525)+1013904223|0)>>>0)/4294967296;
    const raf=requestAnimationFrame.bind(window), wallNow=performance.now.bind(performance);
    let sim=1000,lastNative=-1,hostStart,previous=0;
    // The engine initializes its first delta from performance.now(). Pin the start as well as
    // subsequent rAF timestamps; otherwise differing shader compile times change the initial pose.
    Object.defineProperty(performance,'now',{value:()=>sim});
    const samples=[];
    window.__graphicsSample={samples,finished:false};
    window.requestAnimationFrame=callback=>raf(real=>{
      const status=window.__genie,w=status?.world;
      if(w && callback.name==='frame' && !window.__graphicsSample.started){
       window.__graphicsSample.started=true;
       w.graphics?.configure({quality});
       w.me.pos.fromArray(shot.start); w.me.yaw=0;
       const scene=w.scene,old=scene.onBeforeRender;
       scene.onBeforeRender=function(...args){
         old.apply(this,args);
         if(args[2]===w.camera){
           w.camera.position.fromArray(shot.at);
           w.camera.lookAt(...shot.look);
           w.camera.updateMatrixWorld(true);
         }
       };
      }
      if(status && status.frames>=20){window.__graphicsSample.finished=true;return;}
      if(w && real!==lastNative){sim+=1000/60;lastNative=real;}
      callback(sim);
      if(status?.frames>0 && status.frames!==previous){
       const now=wallNow(); if(previous>=5) samples.push(now-hostStart);
       previous=status.frames;hostStart=now;
      }
    });
   },{shot:shots[scene],quality});
   const page=await context.newPage();page.on('pageerror',e=>issues.push(e.message));page.on('console',m=>{if(m.type()==='error')issues.push(m.text())});
   await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1',{waitUntil:'domcontentloaded',timeout:60000});
   await page.waitForFunction(()=>window.__graphicsSample.finished || window.__genie?.status==='error',null,{timeout:120000,polling:100});
   const metrics=await page.evaluate(()=>{
     const g=window.__genie,w=g.world,gl=w?.renderer?.getContext(),ext=gl?.getExtension('WEBGL_debug_renderer_info');
     return {status:g.status,errors:g.errors,frames:g.frames,drawCalls:g.calls,triangles:g.triangles,graphics:w?.graphics?.get()??null,
      simulationSeconds:w?.time,player:w?.me.pos.toArray(),camera:w?.camera.position.toArray(),rotation:w?.camera.quaternion.toArray(),fov:w?.camera.fov,touch:w?.input.touch,mediaReduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
      renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):null,view:[innerWidth,innerHeight],buffer:gl?[gl.drawingBufferWidth,gl.drawingBufferHeight]:[],
      intervals:window.__graphicsSample.samples};
   });
   assert.deepEqual(issues.concat(metrics.errors),[],label+' browser/engine errors');
   assert.deepEqual([metrics.player[0],metrics.player[2]],[shots[scene].start[0],shots[scene].start[2]],label+' unstable player position');
   assert.equal(metrics.status,'running');assert.equal(metrics.frames,20);assert.deepEqual(metrics.camera,shots[scene].at);
   assert.ok(Math.abs(metrics.simulationSeconds-20/60)<1e-6,label+' unstable simulation timestamp: '+metrics.simulationSeconds);
   assert.ok(metrics.drawCalls>0 && metrics.triangles>0,label+' did not draw geometry');
   assert.deepEqual(metrics.view,[width,height]);assert.equal(metrics.mediaReduced,reduced);
   if(variant==='candidate'){
    if(quality==='high') assert.equal(metrics.graphics?.tier,'high');
    if(reduced) assert.equal(metrics.graphics?.reducedMotion,true);
    if(quality==='auto' && /swiftshader|llvmpipe/i.test(metrics.renderer||'')) assert.equal(metrics.graphics?.tier,'low');
   }
   const png=await page.screenshot({type:'png',path:path.join(output,label+'.png'),animations:'disabled',timeout:60000});
   const intervals=metrics.intervals;delete metrics.intervals;
   assert.ok(intervals.length>0 && intervals.every(ms=>Number.isFinite(ms) && ms>0),label+' invalid wall samples');
   const sorted=intervals.toSorted((a,b)=>a-b);
   const item={...job,...metrics,sampledFrames:intervals.length,wallFps:Number((1000*intervals.length/intervals.reduce((a,b)=>a+b,0)).toFixed(2)),
    medianFrameMs:Number(sorted[Math.floor(sorted.length*.5)].toFixed(2)),p95FrameMs:Number(sorted[Math.floor(sorted.length*.95)].toFixed(2)),
    screenshotSha256:createHash('sha256').update(png).digest('hex'),programSha256:createHash('sha256').update(code).digest('hex')};
   all.push(item);
   console.log(JSON.stringify({label,drawCalls:item.drawCalls,triangles:item.triangles,wallFps:item.wallFps,tier:item.graphics?.tier}));
  }finally{await context.close();}
 }
 await writeFile(path.join(output,'metrics.json'),JSON.stringify({variant,chromium:browser.version(),seed:11939,simulationStep:'1/60s',method:'20 game frames; wall FPS samples after 5 warmup frames. CSS viewport emulation, not physical device certification.',results:all},null,2)+'\n');
}finally{await browser.close();}
