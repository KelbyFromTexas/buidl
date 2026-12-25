import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';
import { webgpuPage } from '../server/webgpu.ts';

const game=`import * as T from 'three';
export default {title:'Avatar contact fixture',setup(w){
  w.controller.mode='third';w.controller.genie=false;
  w.sky(0x35576f,0xa3b9c1);w.ground((x,z)=>x*.5);
  w.scene.add(new T.HemisphereLight(0xffffff,0x887c64,2));
  const floor=new T.Mesh(new T.PlaneGeometry(40,40),new T.MeshStandardMaterial({color:0x667c59}));
  floor.rotation.set(-Math.PI/2,0,0);floor.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.atan(.5)));w.add(floor);
  const handle=new T.Mesh(new T.SphereGeometry(.06),new T.MeshStandardMaterial({color:0xeec44b}));
  handle.position.set(.33,1.15,-.25);w.add(handle);globalThis.fixtureHandle=handle;
  w.handTarget('R',handle);
}};`;
for(const gpu of [false,true])test(`standard rig foot contact, reaching and unchanged palette render on ${gpu?'WebGPU renderer route':'legacy WebGL'}`,{timeout:120000},async t=>{
  let browser;
  try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:640,height:400}});
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const original=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  const html=gpu?webgpuPage(original):original;
  await page.route('**/*',r=>serve(r,game,html,u=>errors.push(u)));
  await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(()=>{
    const g=(window as any).__genie,w=g?.world;if(!g?.ready||!w)return false;
    const r=w.avatar().children[0].children[0].userData.rig;
    return r.locomotionStatus().footWeight>1.95&&r.reachStatus().R.weight>.95&&!!r.mesh.material.map;
  },undefined,{timeout:60000});
  const first=await page.evaluate(()=>{
    const g=(window as any).__genie,w=g.world,r=w.avatar().children[0].children[0].userData.rig;
    return {renderer:g.renderer,calls:g.calls,errors:g.errors,palette:r.mesh.material.map.uuid,bone:w.bone('handR').uuid,position:w.me.pos.toArray(),feet:['L','R'].map(side=>{const p=w.bone('foot'+side).getWorldPosition(new w.THREE.Vector3());return Math.abs(p.y-w.groundAt(p.x,p.z)-.08281);}),hand:w.bone('handR').getWorldPosition(new w.THREE.Vector3()).distanceTo((globalThis as any).fixtureHandle.position)};
  });
  assert.ok(first.calls>0);assert.ok(first.feet.every((e:number)=>e<.025),JSON.stringify(first));assert.ok(first.hand<.055,JSON.stringify(first));
  if(gpu)assert.match(first.renderer,/^webgpu/);
  await page.evaluate(()=>{const w=(window as any).__genie.world;w.setAvatarStyle('natural');(globalThis as any).fixtureHandle.position.set(.28,1.22,-.27);});
  await page.waitForFunction(()=>{
    const g=(window as any).__genie,w=g.world,r=w.avatar().children[0].children[0].userData.rig;
    return r.mesh.material.type==='MeshStandardMaterial'&&r.mesh.material.map&&w.bone('handR').getWorldPosition(new w.THREE.Vector3()).distanceTo((globalThis as any).fixtureHandle.position)<.045;
  },undefined,{timeout:30000});
  const second=await page.evaluate(()=>{
    const g=(window as any).__genie,w=g.world,r=w.avatar().children[0].children[0].userData.rig;
    return {renderer:g.renderer,errors:g.errors,palette:r.mesh.material.map.uuid,bone:w.bone('handR').uuid,outline:r.mesh.getObjectByName('outline').visible,position:w.me.pos.toArray()};
  });
  assert.equal(second.palette,first.palette);assert.equal(second.bone,first.bone);assert.equal(second.outline,false);assert.deepEqual(second.position,first.position);
  await page.evaluate(()=>{const w=(window as any).__genie.world;w.handTarget('R',null);w.input.keyDown('Space');});
  await page.waitForFunction(()=>{
    const g=(window as any).__genie,w=g.world,r=w.avatar().children[0].children[0].userData.rig;
    return w.me.pos.y>.2&&r.locomotionStatus().footWeight===0;
  },undefined,{timeout:10000});
  assert.deepEqual([...errors,...first.errors,...second.errors],[]);
  t.diagnostic(JSON.stringify({first,second}));
});
