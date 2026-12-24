import test from 'node:test';
import assert from 'node:assert/strict';
import { testGame } from '../genie/test-game.ts';
import { createCandidateQualityGate } from '../genie/candidate-quality.ts';
import { launchChrome } from '../genie/browser.ts';

test('actual frame screenshots gate a hidden scene while preserving the running-game evidence', {timeout:260_000}, async t=>{
 try{const b=await launchChrome();await b.close();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome unavailable');}
 const visible=`export default {title:'Visual fixture',setup(w){
   const {THREE}=w; w.sky(0x294b75,0x93c8d0);w.ground(()=>0);w.controller.mode='top';
   const floor=new THREE.Mesh(new THREE.BoxGeometry(20,.2,20),new THREE.MeshBasicMaterial({color:0x286950}));floor.position.y=-.1;w.add(floor);
   const cube=new THREE.Mesh(new THREE.BoxGeometry(2,3,2),new THREE.MeshBasicMaterial({color:0xf3aa39}));cube.position.set(2,1.5,-3);w.add(cube);
   w.shared.score=0;w.shared.won=false;w.hud.text('objective','Collect the amber beacon','top-left');
 },update(w){if(w.input.pressed('KeyE'))w.shared.score++;if(w.input.pressed('KeyF')&&w.shared.score>0)w.shared.won=true;if(w.input.pressed('KeyR')){w.shared.score=0;w.shared.won=false;}}};
 export const playtest={version:1,steps:[{name:'Ready',stage:'start',expect:{shared:'score',equals:0}},{name:'Objective input',stage:'progress',key:'KeyE',holdMs:500,expect:{shared:'score',equals:1}},{name:'Finish',stage:'finish',key:'KeyF',holdMs:500,expect:{shared:'won',equals:true}},{name:'Retry',stage:'retry',key:'KeyR',holdMs:500,expect:{shared:'score',equals:0}}]};`;
 const gate=createCandidateQualityGate('');gate.requireVisualReview();gate.requireVerticalSlice();
 const good=await testGame(visible,{gameplay:true,visual:true,timeoutMs:110_000,viewport:{width:390,height:220}});
 assert.equal(good.ok,true,JSON.stringify(good.errors));assert.equal(good.visual?.status,'observed',JSON.stringify(good.visual));assert.equal(good.visual.frames.length,2);assert.equal(good.visual.sceneCraft?.length,2);assert.ok(good.visual.sceneCraft!.every(s=>s.counts.meshes>0));
 assert.equal(gate.check(visible,good).ok,true);
 const hidden=visible.replace("w.shared.score=0;",`const cover=document.createElement('div');cover.style.cssText='position:fixed;inset:0;background:#000;z-index:2147483647;pointer-events:none';document.body.append(cover);w.shared.score=0;`);
 const blank=await testGame(hidden,{gameplay:true,visual:true,timeoutMs:110_000,viewport:{width:390,height:220}});
 assert.equal(blank.ok,true,JSON.stringify(blank.errors));assert.equal(blank.visual?.status,'blank');
 assert.equal(gate.check(hidden,blank).ok,false,'a running mechanic behind a blank screen cannot pass visual completion');
 t.diagnostic(JSON.stringify({visible:good.visual,hidden:blank.visual}));
});
