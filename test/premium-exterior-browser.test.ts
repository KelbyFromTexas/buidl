import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {launch,serve,GAME} from '../genie/test-game.ts';

test('integrated premium environment renders authored props, scans, sky, cascaded sun, streamed grass and water together',{timeout:130000},async t=>{
  if(!process.env.GENIE_CHROME_PATH)return t.skip('Set GENIE_CHROME_PATH for browser verification');
  const source=await readFile(new URL('../bench/premium-exterior.mjs',import.meta.url),'utf8');
  const browser=await launch();
  try{
    const frameHtml=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
    const ctx=await browser.newContext({viewport:{width:960,height:540},serviceWorkers:'block'});
    const blocked:string[]=[],errors:string[]=[];
    await ctx.route('**/*',route=>serve(route,source,frameHtml,url=>blocked.push(url)));
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1',{waitUntil:'commit'});
    try{await page.waitForFunction(()=>{
      const g=(globalThis as any).__genie,w=g?.world,m=w?.largeWorld.current,c=g?.curated;
      return g?.frames>10 && c?.ready>=32 && c?.loading===0 && c?.failed===0&&m?.stats().terrainBlend==='ready'&&m?.stats().vegetation.pending===0;
    },{},{timeout:65000,polling:250});}catch(e){throw new Error('Premium scene not ready: '+JSON.stringify({errors,blocked,status:await page.evaluate(()=>{const g=(globalThis as any).__genie;return {status:g?.status,frames:g?.frames,errors:g?.errors,curated:g?.curated,terrain:g?.world?.largeWorld?.current?.stats()};}).catch(()=>null)}),{cause:e});}
    const read=await page.evaluate(()=>{
      const g=(globalThis as any).__genie,w=g.world,m=w.largeWorld.current;
      return {terrain:m.stats(),atmosphere:w.atmospherics.stats(),lighting:w.lighting.stats(),graphics:w.graphics.get(),curated:g.curated,decals:w.decals.stats(),errors:g.errors,calls:g.calls,triangles:g.triangles};
    });
    assert.ok(read.lighting.cascades===2);assert.ok(read.atmosphere.waters===1);assert.ok(read.decals.active===4);
    assert.ok(read.terrain.terrainChunks<=25&&read.terrain.vegetation.cells<=25);assert.equal(read.curated.failed,0);
    assert.deepEqual(errors,[]);assert.deepEqual(read.errors,[]);assert.deepEqual(blocked,[]);
    const shot=await page.screenshot({type:'png',timeout:30000});
    if(process.env.PUMP_ROADMAP_EVIDENCE){await mkdir(process.env.PUMP_ROADMAP_EVIDENCE,{recursive:true});await writeFile(path.join(process.env.PUMP_ROADMAP_EVIDENCE,'premium-exterior-benchmark.png'),shot);}
    t.diagnostic(JSON.stringify(read));
  }finally{await browser.close();}
});
