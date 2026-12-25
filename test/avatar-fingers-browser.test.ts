import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {GAME,serve,launch} from '../genie/test-game.ts';
import {webgpuPage} from '../server/webgpu.ts';
const game=`import * as T from 'three'; export default {title:'Articulated avatar',setup(w){
  w.controller.mode='third';w.controller.distance=3.5;w.controller.genie=false;w.sky(0x34556d,0x9cb9cf);
  w.scene.add(new T.HemisphereLight(0xffffff,0x878467,2));w.kit.terrain({size:20});
  w.setAvatarHands('articulated');w.grip('R','open');
  globalThis.npcFixture=w.npcAvatar({name:'Guide',at:[1,0,-1],look:{skin:0xc98a5e,color:0xaa2266}});
  globalThis.npcFixture.userData.setGrip('R','point');
},update(w,dt){globalThis.npcFixture.userData.rig.update(dt,{idle:1},{speed:0});}};`;
// The fixture's game callbacks use update(world, dt), as in the runtime frame.
for(const gpu of [false,true])test(`rendered shared finger skeleton on ${gpu?'WebGPU route':'WebGL'}`,{timeout:120000},async t=>{
  let browser;try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:640,height:400}});const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const original=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8'),html=gpu?webgpuPage(original):original;
  await page.route('**/*',r=>serve(r,game,html,u=>errors.push(u)));await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(()=>{const g=(window as any).__genie,w=g?.world;if(!g?.ready)return false;const r=w.avatar().children[0].children[0].userData.rig;return r.gripStatus().R.index[0]<.1&&!!r.mesh.material.map&&g.calls>0;},undefined,{timeout:60000});
  const snap=()=>page.evaluate(()=>{const g=(window as any).__genie,w=g.world,r=w.avatar().children[0].children[0].userData.rig,h=r.bones.handR.getObjectByName('articulated-hand-R');h.updateMatrixWorld(true);h.skeleton.update();return {renderer:g.renderer,errors:g.errors,calls:g.calls,palette:h.material.map.uuid,bone:w.bone('indexR1').uuid,vertex:h.getVertexPosition(h.geometry.attributes.position.count-1,new w.THREE.Vector3()).toArray(),root:w.me.pos.toArray(),npc:(globalThis as any).npcFixture.userData.label};});
  const open=await snap();if(gpu)assert.match(open.renderer,/^webgpu/);assert.equal(open.npc,'NPC · Guide');assert.ok(open.calls>0);
  await page.evaluate(()=>{const w=(window as any).__genie.world;w.grip('R','fist');w.setAvatarStyle('natural');});
  await page.waitForFunction(()=>{const w=(window as any).__genie.world,r=w.avatar().children[0].children[0].userData.rig;return r.gripStatus().R.index[1]>99&&r.mesh.material.type==='MeshStandardMaterial'&&!!r.mesh.material.map;},undefined,{timeout:30000});
  const fist=await snap();assert.equal(fist.bone,open.bone);assert.equal(fist.palette,open.palette);assert.deepEqual(fist.root,open.root);assert.ok(Math.hypot(...fist.vertex.map((v:number,i:number)=>v-open.vertex[i]))>.01);
  await page.evaluate(()=>{(window as any).__genie.world.setAvatarHands('classic');});
  await page.waitForFunction(()=>!(window as any).__genie.world.bone('indexR1'),undefined,{timeout:5000});
  assert.deepEqual([...errors,...open.errors,...fist.errors],[]);t.diagnostic(JSON.stringify({open,fist}));
});
