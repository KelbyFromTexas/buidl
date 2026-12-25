import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { installMotion } from '../engine/motion-polish.js';
import { createGraphics, graphicsDriver } from '../engine/graphics.js';
import { createWorld, step } from '../engine/runtime.js';

function fixture() {
  const w:any={THREE,camera:new THREE.PerspectiveCamera(),graphics:createGraphics()};
  const driver=installMotion(w);
  const advance=(frames:number,dt=1/60)=>{for(let i=0;i<frames;i++){driver.beforeStep();driver.afterStep(dt);}};
  return {w,driver,advance};
}
const close=(a:number,b:number,tol=1e-7)=>assert.ok(Math.abs(a-b)<=tol, `${a} ≠ ${b}`);
test('strike pose anticipates, contacts, overshoots and returns without moving its authored anchor',()=>{
  const {w,advance}=fixture();
  const a=w.motion.actor(); a.root.position.set(2,3,4); a.root.rotation.y=1; const mesh=new THREE.Group();a.visual.add(mesh);
  assert.ok(a.cue('strike')); advance(5);assert.ok(a.visual.position.z>0.045);
  advance(5);assert.ok(a.visual.position.z < -.09);assert.ok(a.visual.rotation.x>.15);
  close(a.visual.scale.x*a.visual.scale.y*a.visual.scale.z,1);
  advance(9);assert.ok(a.visual.position.z>0);advance(12);assert.deepEqual(a.visual.position.toArray(),[0,0,0]);
  assert.deepEqual(a.root.position.toArray(),[2,3,4]);close(a.root.rotation.y,1);
  for(const name of ['launch','land','collect','recoil']) {assert.ok(a.cue(name));advance(4);assert.ok(a.visual.position.length()>0);advance(40);}
  assert.deepEqual(mesh.position.toArray(),[0,0,0]);assert.equal(a.cue('__proto__'),false);
});
test('locomotion crossfades clip weights with unit total and frame-rate-independent damping',()=>{
  const f=fixture(), written:any={}; const a=f.w.motion.actor({mixer:{weight:(name:string,v:number)=>written[name]=v},clips:{idle:'Wait',walk:'Jog',run:'Race',air:'Air'}});
  a.locomotion(4.1,{turn:1}); f.advance(60);
  assert.ok(written.Jog>.4 && written.Race>.3);close(Object.values(a.weights).reduce((s:number,x:any)=>s+x,0) as number,1);
  assert.ok(a.visual.rotation.z<-.055);a.locomotion(0,{grounded:false});f.advance(35);assert.ok(a.weights.air>.99);
  const f1=fixture(),f2=fixture(),a1=f1.w.motion.actor(),a2=f2.w.motion.actor();
  a1.locomotion(4);a2.locomotion(4);f1.advance(12,1/60);f2.advance(6,1/30);close(a1.weights.walk,a2.weights.walk);
});
test('camera accents are one bounded camera-local impulse, removed before the next simulation step',()=>{
  const {w,driver,advance}=fixture();
  const origin=new THREE.Vector3(8,3,1);w.camera.position.copy(origin);w.camera.rotation.y=Math.PI/2;
  for(let i=0;i<1000;i++)w.motion.camera('impact',{strength:100});
  advance(2);assert.ok(w.camera.position.x>origin.x);assert.ok(w.camera.position.distanceTo(origin)<.08);
  driver.beforeStep();close(w.camera.position.distanceTo(origin),0);
  driver.afterStep(1/60);w.camera.position.set(4,5,6);driver.clearCamera();
  assert.deepEqual(w.camera.position.toArray(),[4,5,6]);advance(60);assert.deepEqual(w.camera.position.toArray(),[4,5,6]);
});
test('reduced motion cancels offsets mid-cue but preserves essential clip state',()=>{
  const {w,advance}=fixture(),a=w.motion.actor();
  const base=w.camera.position.clone();a.locomotion(5,{turn:-1});a.cue('strike');w.motion.camera('impact');advance(3);
  graphicsDriver(w.graphics).reduced(true);advance(1);assert.equal(a.cue('strike'),false);assert.equal(w.motion.camera('land'),false);
  assert.deepEqual(a.visual.position.toArray(),[0,0,0]);assert.deepEqual(a.visual.scale.toArray(),[1,1,1]);close(a.visual.rotation.x,0);
  close(w.camera.position.distanceTo(base),0);advance(50);assert.ok(a.weights.run>.5);
});
test('actor budget degrades to a visible static model; stop frees its slot and dispose restores ownership',()=>{
  const {w,advance}=fixture(), actors=Array.from({length:48},()=>w.motion.actor());
  assert.equal(actors.filter(a=>a.animated).length,48);
  const plain=w.motion.actor(),scene=new THREE.Scene();scene.add(plain.root);
  const ornament=new THREE.Object3D();plain.visual.add(ornament);
  assert.equal(plain.animated,false);assert.equal(plain.cue('strike'),false);assert.equal(ornament.parent,plain.visual);
  actors[0].stop();assert.equal(w.motion.actor().animated,true);actors[1].cue('launch');advance(3);
  w.motion.dispose();assert.equal(actors[1].animated,false);assert.deepEqual(actors[1].visual.scale.toArray(),[1,1,1]);
  assert.equal(w.motion.camera('land'),false);assert.equal(w.motion.actor().animated,false);plain.dispose();assert.equal(plain.root.parent,null);
});
test('the game update entry point advances character and camera cues without altering position, controls or scores',()=>{
  const make=()=>createWorld({THREE,headless:true,player:{id:'a',name:'A'}}) as any;
  const w=make(),control=make(); w.me.data.score=control.me.data.score=7;
  const mark=w.motion.actor(); w.add(mark.root); mark.visual.add(new THREE.Group());
  w.input.keyDown('KeyW'); control.input.keyDown('KeyW');
  let changed=false,cameraChanged=false;
  for(let i=0;i<50;i++){
    step(w,{update(){if(i===5){mark.cue('launch');w.motion.camera('land');}mark.locomotion(4);}},1/60);
    step(control,{},1/60);
    changed ||= mark.visual.scale.y!==1;
    cameraChanged ||= w.camera.position.distanceTo(control.camera.position)>.001;
    assert.deepEqual(w.me.pos.toArray(),control.me.pos.toArray());assert.equal(w.me.data.score,control.me.data.score);
  }
  assert.ok(changed && cameraChanged);close(w.camera.position.distanceTo(control.camera.position),0);
});

test('motion drives the production animation mixer through a continuous walk/run blend',()=>{
  const w=createWorld({THREE,headless:true,player:{id:'a',name:'A'}}) as any;
  const body=new THREE.Group(), marker=new THREE.Group(); marker.name='stride';body.add(marker);
  const clip=(name:string,x:number)=>w.anim.clip(name,{'stride.position':[[0,[x,0,0]],[1,[x,0,0]]]});
  const mixer=w.anim.mixer(body,[clip('idle',0),clip('walk',1),clip('run',2)]);
  const a=w.motion.actor({mixer,walkSpeed:2,runSpeed:6});w.add(a.root);a.visual.add(body);
  const run=(speed:number)=>{a.locomotion(speed);for(let i=0;i<90;i++) step(w,{},1/60);};
  run(2);close(marker.position.x,1,.005);run(4);close(marker.position.x,1.5,.005);run(6);close(marker.position.x,2,.005);
  mixer.stop();a.dispose();
});
