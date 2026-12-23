import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { testGame } from '../genie/test-game.ts';

test('real keyboard drives score, HUD and movement; inert mechanic fails despite running renderer', { timeout: 240_000 },async t=>{
  try { const b=await launchChrome(); await b.close(); }
  catch (e) { if(process.env.GENIE_CHROME_PATH)throw e; return t.skip('Chrome-compatible browser unavailable'); }
  const game=`import * as THREE from 'three';
  export default { title:'Collect', setup(world) {
    world.ground(()=>0); world.controller.mode='top'; world.controller.speed=7;
    const floor=new THREE.Mesh(new THREE.BoxGeometry(20,.2,20),new THREE.MeshBasicMaterial({color:0x337755}));
    floor.position.y=-.1; world.add(floor);
    world.shared.score=0; world.hud.text('score','Score: 0','top-left');
  }, update(world) {
    if(world.input.pressed('KeyE')) world.shared.score++;
    world.hud.text('score','Score: '+world.shared.score,'top-left');
  }};
  export const playtest = {version:1,steps:[
    {name:'Progress from action',key:'KeyE',holdMs:500,settleMs:200,expect:{shared:'score',equals:1}},
    {name:'HUD reflects progress',expect:{hud:'score',contains:'Score: 1'}},
    {name:'Movement responds',key:'KeyW',holdMs:900,expect:{move:0.15}}
  ]};`;
  const good=await testGame(game,{gameplay:true,timeoutMs:60_000});
  assert.equal(good.ok,true,JSON.stringify({errors:good.errors,gameplay:good.gameplay}));
  assert.equal(good.gameplay?.contract,true);
  assert.equal(good.gameplay?.checks.find(c=>c.name==='Progress from action')?.status,'passed');
  assert.equal(good.gameplay?.checks.find(c=>c.name==='HUD reflects progress')?.status,'passed');
  assert.equal(good.gameplay?.checks.find(c=>c.name==='Movement responds')?.status,'passed');
  assert.ok(good.screenshot);
  const bad=await testGame(game.replace('world.shared.score++;','void 0;'),{gameplay:true,timeoutMs:60_000});
  assert.equal(bad.ok,false,JSON.stringify(bad.gameplay));
  assert.match(bad.errors.join('\n'),/Gameplay failed: Progress from action/);
  assert.equal(bad.gameplay?.checks.find(c=>c.name==='Movement responds')?.status,'passed');
  assert.ok(bad.screenshot,'candidate still draws despite failing mechanic');
  t.diagnostic(JSON.stringify({good:good.gameplay,bad:bad.gameplay}));
});
