import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createMaterials } from '../engine/materials.js';
import { createWorld } from '../engine/runtime.js';

test('material bindings follow bounded synchronized values without changing simulation state', () => {
  const world = createWorld({ THREE, headless:true, player:{id:'me',name:'Tester'}, transport:()=>{} });
  const material = new THREE.MeshStandardMaterial();
  const effect = world.materials.effect(material, 'dissolve', {amount: .2});
  const state = { damage: .4 };
  const unbind = effect.bind('amount', () => state.damage);
  assert.equal(effect.get('amount'), .4);
  const source = material.gpu.effects[0].values.amount;
  state.damage = .7;
  assert.equal(source.value, .7, 'shader cell reflects the latest state');
  state.damage = 5;
  assert.equal(source.value, 1, 'clamp to recipe limits');
  assert.equal(state.damage, 5, 'rendering cannot alter source state');
  state.damage = NaN;
  assert.equal(source.value,.2);
  effect.set({amount:.3});
  assert.equal(source.value,.3);
  const broken = effect.bind('amount', () => { throw Error('gone'); });
  assert.equal(source.value,.3);
  const read = () => .8;
  const old = effect.bind('amount', read);
  const current = effect.bind('amount', read);
  old(); unbind(); broken();
  assert.equal(source.value,.8, 'stale disposer cannot remove current binding');
  current();
  assert.equal(source.value,.3);
  effect.bind('amount', () => effect.get('amount'));
  assert.equal(source.value,.3,'recursive source terminates');
  assert.equal(effect.unbind('amount'), true);
  assert.throws(() => effect.bind('__proto__', read), /Unknown numeric/);
  assert.throws(() => effect.bind('amount', 1 as any), /read function/);
  const rim = createMaterials(world).effect(new THREE.MeshStandardMaterial(),'rim');
  assert.throws(() => rim.bind('color', read), /Unknown numeric/);
});

import { launch } from '../genie/test-game.ts';
import { difference, frames, openGame, pixels } from './render-both.ts';

test('a render-only binding changes pixels in both game-frame renderer paths', {timeout: 120_000}, async (t) => {
  let browser: Awaited<ReturnType<typeof launch>>;
  try { browser=await launch(); } catch (error) { if(process.env.GENIE_CHROME_PATH) throw error; return t.skip('Browser unavailable'); }
  t.after(()=>browser.close());
  const code=`import * as THREE from 'three'; export default {setup(w){
    w.controller.mode='none'; w.controller.genie=false;
    w.scene.background=new THREE.Color(0x10171c);
    w.camera.position.set(0,0,5); w.camera.lookAt(0,0,0);
    w.scene.add(new THREE.AmbientLight(0xffffff,3));
    const wall=new THREE.Mesh(new THREE.BoxGeometry(2,2,1),new THREE.MeshStandardMaterial({color:0xda872d}));
    w.scene.add(wall); const state={damage:0};
    w.materials.effect(wall.material,'dissolve').bind('amount',()=>state.damage);
    globalThis.setDamage=(v)=>{state.damage=v;};
  }};`;
  for(const renderer of ['webgl','webgpu'] as const){
    const {page,errors}=await openGame(browser,code,renderer);
    await frames(page,4); const before=await pixels(browser,page);
    await page.evaluate(()=>(window as any).setDamage(1));
    await frames(page,5); const after=await pixels(browser,page);
    const changed=difference(before,after); t.diagnostic(renderer+' '+JSON.stringify(changed));
    assert.ok(changed.far>.025, 'visible mesh disappears when the bound value changes');
    assert.deepEqual(errors,[]); await page.close();
  }
});
