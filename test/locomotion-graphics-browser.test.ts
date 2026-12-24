import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';

test('real WebGL avatar uses enhanced gait and terrain foot contact with no gameplay root motion',{timeout:90000},async t=>{
  let browser;
  try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:640,height:400}});
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  const fixture=`import * as T from 'three';
  export default { title:'Terrain gait fixture',setup(w){
    w.controller.mode='third';w.controller.speed=2.2;w.controller.genie=false;
    w.anim.configureLocomotion({enabled:true,walkSpeed:2.2,runSpeed:5.2,footIK:true,motionMatch:true});
    w.ground((x,z)=>x*.5);w.sky(0x263c51,0x8aa8b5);
    w.scene.add(new T.HemisphereLight(0xffffff,0x867e59,2));
    const floor=new T.Mesh(new T.PlaneGeometry(40,40),new T.MeshStandardMaterial({color:0x718369}));
    floor.rotation.set(-Math.PI/2,0,0);floor.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,0,1),Math.atan(.5)));w.add(floor);
  }};`;
  await page.route('**/*',r=>serve(r,fixture,html,u=>errors.push(u)));
  await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(()=>{
    const w=(window as any).__genie?.world;if(!w)return false;
    let rig:any;w.avatar().traverse((n:any)=>{if(n.userData.rig)rig=n.userData.rig});
    return rig?.locomotionStatus().footWeight>1.95;
  },undefined,{timeout:45000});
  const snapshot=()=>page.evaluate(()=>{
    const s=(window as any).__genie,w=s.world;let rig:any;w.avatar().traverse((n:any)=>{if(n.userData.rig)rig=n.userData.rig});
    return {pose:rig.locomotionStatus(),position:w.me.pos.toArray(),ankles:['L','R'].map(side=>w.bone('foot'+side).getWorldPosition(new w.THREE.Vector3()).toArray()),errors:s.errors,calls:s.calls};
  });
  const idle=await snapshot();
  assert.ok(idle.pose.enabled&&idle.pose.footWeight>1.95);
  assert.deepEqual(idle.position,[0,0,0]);
  for(const [x,y] of idle.ankles)assert.ok(Math.abs(y-x*.5-.08281)<.018,JSON.stringify(idle));
  await page.evaluate(()=>{const w=(window as any).__genie.world;w.input.keyDown('KeyW');});
  await page.waitForFunction(()=> (window as any).__genie.world.me.pos.z < -1,undefined,{timeout:20000});
  const moved=await snapshot();
  assert.equal(moved.pose.matches,1);assert.ok(moved.position[2]<-1);assert.ok(Math.abs(moved.position[0])<1e-8);assert.ok(moved.calls>0);
  await page.evaluate(()=>{const w=(window as any).__genie.world;w.input.keyUp('KeyW');w.input.keyDown('Space');});
  await page.waitForFunction(()=> (window as any).__genie.world.me.pos.y>.2,undefined,{timeout:10000});
  const jumped=await snapshot();
  assert.equal(jumped.pose.footWeight,0);
  assert.deepEqual([...errors,...idle.errors,...moved.errors,...jumped.errors],[]);
  t.diagnostic(JSON.stringify({idle,moved,jumped}));
});
