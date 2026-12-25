import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {launch,serve,GAME} from '../genie/test-game.ts';
import {CURATED_ASSETS} from '../engine/curated-assets-catalog.js';

test('single-scan field option loads only its four verified photogrammetry maps and keeps streamed geometry', {timeout:80000},async t=>{
  if(!process.env.GENIE_CHROME_PATH)return t.skip('Set GENIE_CHROME_PATH for browser verification');
  // The starter now delegates its defaults to openField(). Exercise the explicit
  // single-scan option through the public build API rather than replacing an
  // obsolete inlined starter configuration (which silently tested the blend).
  const starter=await readFile(new URL('../games-templates/open-world/game.js',import.meta.url),'utf8');
  assert.ok(starter.includes('world.largeWorld.openField()'));
  const raw=starter.replace('world.largeWorld.openField()',"world.largeWorld.build({areaSquareMiles:1000,seed:1337,relief:0,baseHeight:0,appearance:'meadow',chunkMeters:256,detailStep:8,viewRings:2,chunksPerUpdate:2,surface:'meadow-grass',surfaceTint:0xa8cf8a})");
  const fixture=raw.replace('export default {','const starter = {')+`
export default {...starter,setup(world){
  starter.setup(world);
  globalThis.__scanProbe=()=>{
    const m=world.largeWorld.current,mat=m.root.children[0]?.material;
    return {status:mat?.userData.scanStatus,maps:['map','normalMap','roughnessMap','aoMap'].map(k=>mat?.[k]?.image?.width||0),area:m.bounds.areaSquareMiles,loaded:m.stats().terrainChunks};
  }
}};`;
  const browser=await launch();
  try{
    const frameHtml=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
    const ctx=await browser.newContext({viewport:{width:1000,height:560},serviceWorkers:'block'});
    const blocked:string[]=[],errors:string[]=[],assets=new Set<string>();
    await ctx.route('**/*',route=>serve(route,fixture,frameHtml,url=>blocked.push(url)));
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.ok()&&r.url().startsWith(GAME+'/assets/'))assets.add(r.url().split('/').at(-1)!);});
    await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1',{waitUntil:'commit'});
    await page.waitForFunction(()=> (globalThis as any).__scanProbe?.().status==='ready'&&((globalThis as any).__genie?.frames??0)>4,{},{timeout:45000,polling:250});
    const result=await page.evaluate(()=>(globalThis as any).__scanProbe());
    assert.deepEqual(result.maps,[1024,1024,1024,1024]);
    assert.ok(result.area>=999.5&&result.area<=1000);assert.ok(result.loaded<=25&&result.loaded>0);
    const expected=CURATED_ASSETS.filter(r=>r.id.startsWith('meadow-grass-')).map(r=>r.assetId).sort();
    assert.deepEqual([...assets].sort(),expected);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const screenshot=await page.screenshot({type:'png',timeout:12000});assert.ok(screenshot.length>1000);
    if(process.env.PUMP_SCAN_EVIDENCE){await mkdir(process.env.PUMP_SCAN_EVIDENCE,{recursive:true});await writeFile(path.join(process.env.PUMP_SCAN_EVIDENCE,'scanned-open-field.png'),screenshot);}
  }finally{await browser.close();}
});

test('real sandbox renders three scanned material families with existing authored GLB props and high contact shading',{timeout:90000},async t=>{
  if(!process.env.GENIE_CHROME_PATH)return t.skip('Set GENIE_CHROME_PATH for browser verification');
  const fixture = [
    "import * as T from 'three';",
    "export default {setup(w){",
    "w.controller.mode='none';w.controller.avatars=false;w.controller.genie=false;",
    "w.graphics.configure({quality:'high',ambientOcclusion:true,occlusionRadius:0.85,occlusionStrength:0.48,exposure:1.12});",
    "w.camera.position.set(6.8,3.8,6.9);w.camera.lookAt(0,1.10,-.6);",
    "w.scene.background=new T.Color(0x8098aa);w.scene.add(new T.HemisphereLight(0xfffaf1,0x7e8878,2));",
    "const sun=new T.DirectionalLight(0xffecd0,2.7);sun.position.set(4,6,3);sun.castShadow=true;sun.userData.graphicsShadow=true;sun.shadow.mapSize.set(1024,1024);Object.assign(sun.shadow.camera,{left:-7,right:7,top:7,bottom:-7,near:0.1,far:20});w.scene.add(sun);",
    "const stone=w.surfaces.scan('road-asphalt',{meters:9}),brick=w.surfaces.scan('masonry-brick',{meters:6}),wood=w.surfaces.scan('timber-planks',{meters:1.7});",
    "const box=(x,y,z,a,b,c,m)=>{let o=new T.Mesh(new T.BoxGeometry(a,b,c),m);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;w.add(o);return o;};",
    "box(0,-.15,0,9,.3,9,stone);box(-.2,1.5,-3.3,8.6,3,.28,brick);box(-4.35,1.5,-.1,.28,3,6.4,brick);",
    "box(.9,.86,-1.8,2.7,.16,1.1,wood);for(const x of [-.31,2.11])for(const z of [-2.25,-1.35])box(x,.43,z,.15,.86,.15,wood);",
    "w.curated.model('barrel-03',{at:[-2.1,-1.6],height:.94});w.curated.model('utility-box-02',{at:[-3.25,-2.3],height:1.12});w.curated.model('metal-toolbox',{at:[0.5,-1.8],y:.94,height:.35});",
    "globalThis.__surfaceDemo=()=>[stone,brick,wood].map(m=>m.userData.scanStatus);",
    "},update(){}};"
  ].join('\n');
  const browser=await launch();
  try{
    const frameHtml=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
    const ctx=await browser.newContext({viewport:{width:1000,height:640},serviceWorkers:'block'});
    const blocked:string[]=[],errors:string[]=[],assets=new Set<string>();
    await ctx.route('**/*',route=>serve(route,fixture,frameHtml,url=>blocked.push(url)));
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.ok()&&r.url().startsWith(GAME+'/assets/'))assets.add(r.url());});
    await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1',{waitUntil:'commit'});
    await page.waitForFunction(()=> (globalThis as any).__surfaceDemo?.().every((s:string)=>s==='ready') && ((globalThis as any).__genie?.frames??0)>5 && (globalThis as any).__genie?.world.curated.status().ready===15,{},{timeout:60000,polling:250});
    assert.equal(assets.size,15);assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
    const screenshot=await page.screenshot({type:'png',timeout:12000});assert.ok(screenshot.length>1000);
    if(process.env.PUMP_SCAN_EVIDENCE){await mkdir(process.env.PUMP_SCAN_EVIDENCE,{recursive:true});await writeFile(path.join(process.env.PUMP_SCAN_EVIDENCE,'premium-scanned-materials.png'),screenshot);}
  }finally{await browser.close();}
});
