import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLargeWorldInterest } from '../engine/large-world-interest.js';

const make = () => {
  const me={id:'me',pos:new THREE.Vector3(-25_440,4,25_440)};
  const world={me,solids:new Map(),players:new Map(),shared:{score:29}};
  return {world,interest:createLargeWorldInterest(world)};
};
test('interest is opt-in, absolute and borrowed-position safe across opposite corners of a 51km map',()=>{
  const {world,interest}=make();
  const near={id:'near',pos:new THREE.Vector3(-25_420,4,25_440)};
  const far={id:'far',pos:new THREE.Vector3(25_440,4,-25_440)};
  world.players.set(near.id,near);world.players.set(far.id,far);
  assert.equal(interest.avatarVisible(far),true);
  interest.configure({enabled:true,avatarDistance:300});
  assert.equal(interest.avatarVisible(near),true);assert.equal(interest.avatarVisible(far),false);
  assert.equal(interest.avatarVisible(world.me,far.pos),true,'never cull local avatar');
  assert.equal(interest.avatarVisible(far,far.pos),true,'explicit absolute spectator camera');
  const old=far.pos.clone();world.me.pos.set(25_438,4,-25_440);
  assert.equal(interest.avatarVisible(far),true);assert.equal(interest.avatarVisible(near),false);
  assert.ok(far.pos.equals(old));
  assert.equal(world.players.size,2);assert.equal(world.shared.score,29);
  interest.configure({enabled:false});assert.equal(interest.avatarVisible(near),true);
});
test('hysteresis prevents visual thrash near the radius and teleports reveal new nearby players immediately',()=>{
  const {world,interest}=make();
  world.me.pos.set(20_000,0,0);
  interest.configure({enabled:true,avatarDistance:100,hysteresis:.1});
  const p={id:'p',pos:new THREE.Vector3(20_099,0,0)};
  assert.equal(interest.avatarVisible(p),true);
  p.pos.x=20_105;assert.equal(interest.avatarVisible(p),true);
  p.pos.x=20_112;assert.equal(interest.avatarVisible(p),false);
  p.pos.x=20_095;assert.equal(interest.avatarVisible(p),false);
  p.pos.x=20_089;assert.equal(interest.avatarVisible(p),true);
  p.pos.y=200;assert.equal(interest.avatarVisible(p),false);
  p.pos.set(-25_000,0,-25_000);world.me.pos.copy(p.pos);assert.equal(interest.avatarVisible(p),true);
  // New record for a returning player does not inherit stale hysteresis.
  world.me.pos.set(0,0,0);interest.avatarVisible(p);
  const rejoined={id:p.id,pos:new THREE.Vector3(97,0,0)};
  assert.equal(interest.avatarVisible(rejoined),true);
});
test('only explicitly opted-in decorative things cull from absolute state; carry/action/collider/default remain visible',()=>{
  const {world,interest}=make();
  interest.configure({enabled:true,thingDistance:150});
  // Object position is a renderer-local point after origin shift, not a
  // source for interest. Absolute state is the opposite map corner.
  const object=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial());
  object.position.set(1,0,0);
  const thing={id:'decor',object,spec:{interest:'decorative'},state:{x:25_440,z:-25_440,score:7}};
  assert.equal(interest.thingVisible(thing),false);assert.equal(object.visible,true,'decision only, no scene mutation');
  assert.equal(thing.state.score,7);
  for (const spec of [{}, {interest:'decorative',carry:true}, {interest:'decorative',onAct(){}}]) {
    assert.equal(interest.thingVisible({...thing,spec}),true);
  }
  world.solids.set(object,new THREE.Box3());assert.equal(interest.thingVisible(thing),true);
  world.solids.delete(object);
  world.me.pos.set(25_430,0,-25_440);assert.equal(interest.thingVisible(thing),true);
  assert.equal(interest.thingVisible({...thing,state:{x:NaN,z:0,score:7}}),true,'unknown pose fails open');
});
test('settings are bounded and invalid values do not change the configuration',()=>{
  const {interest}=make();
  interest.configure({enabled:true,avatarDistance:0,thingDistance:999999,hysteresis:2});
  assert.deepEqual(interest.get(),{enabled:true,avatarDistance:16,thingDistance:10_000,hysteresis:.4});
  const view=interest.get();view.enabled=false;
  interest.configure({enabled:'yes',avatarDistance:NaN,thingDistance:Infinity,hysteresis:'bad'} as any);
  assert.equal(interest.get().enabled,true);assert.equal(interest.get().hysteresis,.4);
});
