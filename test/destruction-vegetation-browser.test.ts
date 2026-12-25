import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from '../genie/test-game.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

const GAME = `import * as THREE from 'three';
export default { setup(w){
 w.controller.mode='none';w.controller.genie=false;w.controller.avatars=false;w.graphics.configure({quality:'high'});
 w.camera.position.set(6,3.3,8);w.camera.lookAt(0,1,0);
 w.scene.background=new THREE.Color(0x789eb5);
 w.scene.add(new THREE.HemisphereLight(0xffffff,0x526949,2));
 const sun=new THREE.DirectionalLight(0xffecce,1.6);sun.position.set(4,10,5);w.scene.add(sun);
 const t=w.largeWorld.build({areaSquareMiles:.03,relief:0,baseHeight:0,chunkMeters:64,detailStep:4,viewRings:1,vegetation:{rings:2,density:64,sway:.85}});
 const tree=w.kit.tree({kind:'pine',at:[-3,-2],scale:1.35});
 const box=w.destruction.box({id:'box',at:[0,.9,0],size:[1.8,1.8,1.8],color:0xf7ae51,health:10,pieceHealth:3});
 w.onFrame(()=>{w.camera.position.set(6,3.3,8);w.camera.lookAt(0,1,0);});
 globalThis.fixture={t,tree,box};
 globalThis.phase=0;Object.defineProperty(w,'time',{get:()=>globalThis.phase,set(){}});
}};`;

test('real game frame renders swaying trees, streaming GPU grass and destructible debris on both renderer routes', {timeout:150000},async t=>{
 let browser;
 try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
 t.after(()=>browser.close());
 for(const route of ['webgl','webgpu'] as const){
   const {page,errors}=await openGame(browser,GAME,route,{width:640,height:400});
   try{
     await page.waitForFunction(()=>{const f=(window as any).fixture;return f?.t.stats().vegetation?.cells>0&&f.t.stats().vegetation.pending===0;},undefined,{timeout:60000});
     await frames(page,3);const still=await pixels(browser,page);
     await page.evaluate(()=>{(window as any).phase=1.35;});await frames(page,3);const windy=await pixels(browser,page);
     const windDiff=difference(still,windy);t.diagnostic(route+' wind '+JSON.stringify(windDiff));
     assert.ok(windDiff.mean>.015,'sway should change visible pixels');
     const before=await page.evaluate(()=>{const f=(window as any).fixture,g=(window as any).__genie;return {instances:f.t.stats().vegetation.instances,colliders:g.world.destruction.stats().colliders,renderer:g.renderer};});
     assert.ok(before.instances>150);assert.equal(before.colliders,1);
     await page.evaluate(()=>{(window as any).fixture.box.damage(10);});await frames(page,3);
     const after=await page.evaluate(()=>{const f=(window as any).fixture,g=(window as any).__genie;return {pieces:f.box.remaining,colliders:g.world.destruction.stats().colliders,valid:g.world.materials.check()};});
     assert.ok(after.pieces>0);assert.equal(after.colliders,after.pieces);assert.deepEqual(after.valid,[]);
     const shattered=await pixels(browser,page),d=difference(windy,shattered);assert.ok(d.mean>0.2,'fracture should alter rendered pixels');
     if(process.env.KEEP_SHOTS)await page.screenshot({path:process.env.KEEP_SHOTS+'/destruction-'+route+'.png'});
     t.diagnostic(route+' '+JSON.stringify({before,after}));assert.deepEqual(errors,[]);
   }finally{await page.close();}
 }
});
