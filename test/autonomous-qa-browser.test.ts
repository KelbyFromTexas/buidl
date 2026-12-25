import assert from 'node:assert/strict';
import {test} from 'node:test';
import {launchChrome} from '../genie/browser.ts';
import {testGame} from '../genie/test-game.ts';
import {testDuo} from '../genie/duo.ts';

test('real game-frame QA catches an unregistered solid by sampling attempted traversal', {timeout:180_000},async t=>{
  try{const browser=await launchChrome();await browser.close();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Browser unavailable');}
  const code=(registered:boolean)=>`import * as THREE from 'three';
export const qa = {version:1, probes:[{name:'Wall crossing',start:[0,0,0],tolerance:1,
actions:[{keys:['KeyW'],holdMs:1000},{keys:['KeyW'],holdMs:1000}],expect:{wall:{axis:'z',plane:-2,range:[-3,3],height:[-1,3]}}}]};
export default {setup(world){
 world.ground(()=>0);world.controller.mode='top';world.controller.speed=12;world.graphics.configure({quality:'low'});
 const wall=new THREE.Mesh(new THREE.BoxGeometry(6,3,.2),new THREE.MeshBasicMaterial({color:0xff8844}));
 wall.position.set(0,1.5,-2);world.${registered?'addSolid':'add'}(wall);
 const floor=new THREE.Mesh(new THREE.BoxGeometry(30,.2,30),new THREE.MeshBasicMaterial({color:0x448844}));
 floor.position.y=-.1;world.add(floor);
}};`;
  const good=await testGame(code(true),{autonomousQA:true,gameplay:true,quick:true,viewport:{width:520,height:292},timeoutMs:90_000});
  assert.equal(good.ok,true,JSON.stringify(good.errors));assert.equal(good.autonomousQA?.checks[0]?.status,'passed',JSON.stringify(good.autonomousQA));
  const bad=await testGame(code(false),{autonomousQA:true,gameplay:true,quick:true,viewport:{width:520,height:292},timeoutMs:90_000});
  assert.equal(bad.ok,false);assert.equal(bad.autonomousQA?.checks[0]?.status,'failed',JSON.stringify(bad.autonomousQA));
  assert.match(bad.errors.join('\n'),/Autonomous QA failed: Wall crossing/);
  t.diagnostic(JSON.stringify({good:good.autonomousQA,bad:bad.autonomousQA}));
});
test('two sandboxed clients observe actual replicated remote poses', {timeout:120_000},async t=>{
  try{const b=await launchChrome();await b.close();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Browser unavailable');}
  const duo=await testDuo(`export default {setup(w){w.ground(()=>0);w.controller.mode='top';w.controller.speed=6;w.graphics.configure({quality:'low'});}};`,3);
  assert.equal(duo.ok,true,JSON.stringify(duo));assert.equal(duo.sync?.status,'passed',JSON.stringify(duo.sync));
  t.diagnostic(JSON.stringify(duo.sync));
});
