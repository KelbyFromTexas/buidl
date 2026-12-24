import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {launch,serve,GAME} from '../genie/test-game.ts';
import {CURATED_ASSETS} from '../engine/curated-assets-catalog.js';

test('universal premium starter combines atmosphere, cascaded lighting, blended terrain and streamed grass without changing map limits',{timeout:100000},async t=>{
  if(!process.env.GENIE_CHROME_PATH)return t.skip('Set GENIE_CHROME_PATH for browser verification');
  const source=await readFile(new URL('../games-templates/open-world/game.js',import.meta.url),'utf8');
  const browser=await launch();
  try{
    const frameHtml=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
    const ctx=await browser.newContext({viewport:{width:1000,height:560},serviceWorkers:'block'});
    const blocked:string[]=[],errors:string[]=[],assets=new Set<string>();
    await ctx.route('**/*',route=>serve(route,source,frameHtml,url=>blocked.push(url)));
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    page.on('response',r=>{if(r.ok()&&r.url().startsWith(GAME+'/assets/'))assets.add(r.url().split('/').at(-1)!);});
    await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1',{waitUntil:'commit'});
    await page.waitForFunction(()=>{
      const g=(globalThis as any).__genie,w=g?.world,m=w?.largeWorld.current;
      return g?.frames>5&&g?.curated?.ready===9&&m?.stats().terrainBlend==='ready'&&m?.stats().vegetation?.cells>0;
    },{},{timeout:55000,polling:250});
    const capture=()=>page.evaluate(()=>{
      const g=(globalThis as any).__genie,w=g.world,m=w.largeWorld.current;
      return {terrain:m.stats(),atmosphere:w.atmospherics.stats(),lighting:w.lighting.stats(),locomotion:w.anim.locomotion,graphics:w.graphics.get(),position:w.me.pos.toArray(),errors:g.errors,frame:g.frames};
    });
    const low=await capture();assert.ok(low.terrain.areaSquareMiles>=999.5&&low.terrain.areaSquareMiles<=1000);assert.ok(low.terrain.terrainChunks<=25);
    assert.ok(low.atmosphere.enabled);assert.ok(low.lighting.configured);assert.ok(low.locomotion.enabled);
    assert.ok(low.terrain.vegetation.cells<=25);assert.ok(low.terrain.vegetation.instances<=1400);
    assert.deepEqual(low.errors,[]);assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
    const expected=CURATED_ASSETS.filter(r=>['meadow-grass','forest-floor','rock-surface'].some(k=>r.id.startsWith(k+'-'))&&r.role!=='ao').map(r=>r.assetId).sort();
    assert.deepEqual([...assets].sort(),expected);
    const lowShot=await page.screenshot({type:'png',timeout:12000});
    await page.evaluate(()=> (globalThis as any).__genie.world.graphics.configure({quality:'high'}));
    await page.waitForFunction((f:number)=>{
      const g=(globalThis as any).__genie;
      return g.frames>f+8&&g.world.lighting.stats().cascades===2&&g.world.graphics.get().occlusionActive===true&&g.world.largeWorld.current.stats().vegetation.pending===0;
    },low.frame,{timeout:30000,polling:250});
    const high=await capture();assert.ok(high.terrain.terrainChunks<=25&&high.terrain.vegetation.cells<=25);
    assert.equal(high.terrain.areaSquareMiles,low.terrain.areaSquareMiles);
    assert.deepEqual(high.position,low.position);assert.deepEqual(high.errors,[]);assert.deepEqual(errors,[]);
    const highShot=await page.screenshot({type:'png',timeout:12000});
    if(process.env.PUMP_ROADMAP_EVIDENCE){
      await mkdir(process.env.PUMP_ROADMAP_EVIDENCE,{recursive:true});
      await writeFile(path.join(process.env.PUMP_ROADMAP_EVIDENCE,'premium-open-field-auto.png'),lowShot);
      await writeFile(path.join(process.env.PUMP_ROADMAP_EVIDENCE,'premium-open-field-high.png'),highShot);
    }
    t.diagnostic(JSON.stringify({auto:{terrain:low.terrain,graphics:low.graphics.tier},high:{terrain:high.terrain,lighting:high.lighting,graphics:high.graphics.tier}}));
  }finally{await browser.close();}
});
