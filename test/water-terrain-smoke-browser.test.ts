import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GAME, serve, launch} from '../genie/test-game.ts';
import {webgpuPage} from '../server/webgpu.ts';

const code=`import * as THREE from 'three';
export default {
 setup(w){
   w.graphics.configure({quality:'high'});w.controller.genie=false;
   w.sky(0x5b9cbf,0xbacdec);
   const terrain=w.largeWorld.build({areaSquareMiles:.02,chunkMeters:64,detailStep:2,viewRings:1,baseHeight:0,relief:0});
   terrain.edits.dig({at:[4,0],radius:6,depth:2});
   const water=w.fx.shallowWater.build({at:[4,0],cells:[10,10],cellMeters:1,auto:true});
   water.fill(4.5,.5,2); water.fill(3.5,.5,1);
   const wake=w.fx.waterEffects;
   wake.stream({from:[-2,3,-4],to:[-2,0,-1],width:1});
   wake.splash({at:[-2,0,-1],strength:3});
   const boat=new THREE.Mesh(new THREE.BoxGeometry(.7,.2,1.5),new THREE.MeshStandardMaterial({color:0x6c4325}));
   boat.position.set(3,0,1);w.add(boat);wake.track(boat,{level:0});
   w.every(.05,()=>{boat.position.x+=.13;});
   const wall=new THREE.Mesh(new THREE.BoxGeometry(.3,3,6),new THREE.MeshStandardMaterial({color:0x8b9aa8}));
   wall.position.set(-3,1.5,-4);w.addSolid(wall);
   const room=w.fx.roomSmoke.build({at:[-3,1.5,-4],size:[6,3,6],cells:[12,6,12],auto:true});
   room.inject([-4,1,-4],3);
   w.fx.emitter('smoke',{at:[-4,.7,-4],collider:room,speed:1,life:3});
   globalThis.probe={terrain,water,wake,room};
 }
};`;
for(const backend of ['webgl','webgpu']){
 test('actual game frame renders editable terrain, water accents and room smoke on '+backend,{timeout:120_000},async t=>{
   let browser;
   try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
   t.after(()=>browser.close());
   const page=await browser.newPage({viewport:{width:480,height:270}});
   const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
   let html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');if(backend==='webgpu')html=webgpuPage(html);
   await page.route('**/*',r=>serve(r,code,html,u=>errors.push(u)));
   await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
   await page.waitForFunction(()=> (window as any).__genie?.ready&&(window as any).probe?.water.stats().steps>2,undefined,{timeout:60_000});
   const got=await page.evaluate(()=>{const g=(window as any).__genie,p=(window as any).probe;
     return {renderer:g.renderer,height:p.terrain.heightAt(4,0),water:p.water.stats(),wake:p.wake.stats(),smoke:p.room.stats(),errors:g.errors};});
   t.diagnostic(JSON.stringify(got));
   assert.match(got.renderer,new RegExp('^'+backend));assert.equal(got.height,-2);
   assert.ok(got.water.wet>2&&got.wake.vertices>0&&got.wake.wakes>0&&got.smoke.drawn>0&&got.smoke.blocked>0);
   assert.deepEqual([...got.errors,...errors],[]);
   const out=process.env.PUMP_WATER_SMOKE_SCREENSHOT_DIR;
   if(out)await page.screenshot({path:out+'/water-smoke-'+backend+'.png'});
 });
}
