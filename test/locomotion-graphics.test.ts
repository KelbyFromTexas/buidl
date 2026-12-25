import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { locomotionSettings, locomotionBlend, strideFrequency, solveTwoBone, matchLocomotionPhase } from '../engine/locomotion.js';
import data from '../engine/bodies/player.js';
const DT=1/60;
const make=(enabled:boolean,ground=(x:number,z:number)=>x*.5)=>{
  const w=createWorld({THREE,headless:true});w.controller.mode='third';w.ground(ground);w.anim.configureLocomotion({enabled});return w;
};
const step=(w:any,n:number)=>{for(let i=0;i<n;i++)w.step({},DT)};
const rigOf=(w:any)=>{let rig:any;w.avatar().traverse((n:any)=>{if(n.userData.rig)rig=n.userData.rig});assert.ok(rig);return rig};
const feetError=(w:any)=>['L','R'].reduce((sum,side)=>{
  const a=w.bone('foot'+side).getWorldPosition(new THREE.Vector3());return sum+Math.abs(a.y-w.groundAt(a.x,a.z)-data.shape['foot'+side][2]);
},0);
test('speed blend is normalized and shares a bounded stride frequency; phase matcher uses sign-invariant pose features',()=>{
  const cfg=locomotionSettings({enabled:true});
  assert.deepEqual(locomotionBlend(0,cfg),{idle:1,walk:0,run:0});
  assert.deepEqual(locomotionBlend(cfg.walkSpeed,cfg),{idle:0,walk:1,run:0});
  assert.deepEqual(locomotionBlend(cfg.runSpeed,cfg),{idle:0,walk:0,run:1});
  for(let v=0;v<18;v+=.1){
    const m=locomotionBlend(v,cfg);assert.ok(Math.abs(m.idle+m.walk+m.run-1)<1e-6);
    assert.ok(strideFrequency(v,m,cfg)>=0&&strideFrequency(v,m,cfg)<=4);
  }
  const table=new Float32Array([0,0,0,1,0,0,0,1,0,0,0,0,0,0]); // two poses, one joint
  const clip={rows:2,n:1,table};
  const phase=matchLocomotionPhase(new Float32Array([-1,0,0,0,0,0,0]),clip,clip,{walk:1,run:0},[0]);
  assert.equal(phase,.5);
});
test('two-bone IK reaches a target with fixed limb lengths, clamps flex and rejects a scaled chain',()=>{
  const root=new THREE.Group(),a=new THREE.Bone(),b=new THREE.Bone(),c=new THREE.Bone();
  root.add(a);a.add(b);b.position.y=-1;b.add(c);c.position.y=-1;
  const target=new THREE.Vector3(0,-1,-1);
  const result=solveTwoBone(THREE,a,b,c,target,{pole:[1,0,0],minBend:10,maxBend:140});
  assert.equal(result.ok,true);assert.ok(c.getWorldPosition(new THREE.Vector3()).distanceTo(target)<1e-6);
  assert.ok(b.getWorldPosition(new THREE.Vector3()).x>.3,'pole determines bend');
  assert.deepEqual(a.position.toArray(),[0,0,0]);assert.equal(b.position.length(),1);assert.equal(c.position.length(),1);
  const tooFar=solveTwoBone(THREE,a,b,c,[0,-8,0],{minBend:30,maxBend:120});
  assert.equal(tooFar.clamped,true);
  assert.ok(Math.abs(c.getWorldPosition(new THREE.Vector3()).length()-2*Math.cos(Math.PI/12))<1e-6);
  root.scale.set(1,2,1);const old=a.quaternion.clone();
  assert.deepEqual(solveTwoBone(THREE,a,b,c,target),{ok:false,error:'unsupported-scale'});
  assert.equal(a.quaternion.angleTo(old),0);
});
test('real player rig plants ankles on inclined terrain without affecting collision, motion or replay',()=>{
  const legacy=make(false),enhanced=make(true),again=make(true);
  for(const w of [legacy,enhanced,again]) step(w,120);
  assert.ok(feetError(enhanced)<.015, 'ankles should follow the actual slope');
  assert.ok(feetError(enhanced)<feetError(legacy)*.25,'terrain alignment improves baseline');
  assert.deepEqual(enhanced.me.pos.toArray(),legacy.me.pos.toArray());
  const rig=rigOf(enhanced), duplicate=rigOf(again);
  assert.ok(rig.locomotionStatus().footWeight>1.9);
  for(const w of [legacy,enhanced,again]){w.input.keyDown('KeyW');step(w,90);}
  assert.deepEqual(enhanced.me.pos.toArray(),legacy.me.pos.toArray());
  assert.deepEqual(enhanced.me.pos.toArray(),again.me.pos.toArray());
  assert.deepEqual(rig.locomotionStatus(),duplicate.locomotionStatus());
  assert.equal(rig.locomotionStatus().matches,1);
  for(const key of Object.keys(rig.bones)) assert.deepEqual(rig.bones[key].quaternion.toArray(),duplicate.bones[key].quaternion.toArray(),key);
  for(const w of [legacy,enhanced,again]){w.input.keyUp('KeyW');w.input.keyDown('Space');step(w,15);}
  assert.deepEqual(enhanced.me.pos.toArray(),legacy.me.pos.toArray());
  assert.equal(rig.locomotionStatus().footWeight,0,'cannot plant during jump');
  for(const w of [legacy,enhanced,again]){w.input.keyUp('Space');step(w,120);w.ride('car');step(w,20);}
  assert.equal(rig.locomotionStatus().footWeight,0,'seated poses retain their own animation');
  assert.deepEqual(enhanced.me.pos.toArray(),legacy.me.pos.toArray());
});
test('void, steep terrain, distant foot IK disable and manual thigh override remain safe',()=>{
  const w=make(true);step(w,20);
  const rig=rigOf(w),cfg=w.anim.locomotion;
  const original=rig.root.position.clone();
  rig.update(DT,{idle:1},{speed:0,locomotion:cfg,terrain:()=>-Infinity,grounded:true});
  // wrapper replaces terrain with world.groundAt: change world sampler to exercise rejection.
  w.ground(()=>-Infinity);rig.update(DT,{idle:1},{speed:0,grounded:true});
  assert.equal(rig.locomotionStatus().footWeight,0);
  w.ground((x:number)=>x*5);rig.update(DT,{idle:1},{speed:0,grounded:true});
  assert.equal(rig.locomotionStatus().footWeight,0);
  w.ground(()=>0);rig.update(DT,{idle:1},{speed:0,grounded:false});
  assert.equal(rig.locomotionStatus().footWeight,0);
  rig.update(DT,{idle:1},{speed:0,grounded:true,footIK:false});
  assert.equal(rig.locomotionStatus().footWeight,0);
  rig.bones.thighL.rotation.x=.55;rig.update(DT,{idle:1},{speed:0,grounded:true});
  assert.ok(Math.abs(rig.bones.thighL.rotation.x-.55)<1e-5);
  assert.deepEqual(rig.root.position.toArray(),original.toArray());
  for(const b of Object.values(rig.bones) as THREE.Bone[]) assert.ok(Math.abs(b.quaternion.length()-1)<1e-5);
});
test('generic clip remapping and mixer still animate custom bones independently of enhanced avatar settings',()=>{
  const w=make(true),root=new THREE.Group(),arm=new THREE.Group();
  arm.name='LeftArm';root.add(arm);
  const clip=w.anim.clip('lift',{arm:[[0,[0,0,.4]],[1,[0,0,.8]]]});
  const mapped=w.anim.retarget(clip,{arm:'LeftArm'});
  assert.equal(clip.tracks[0].name,'arm.quaternion');
  assert.equal(mapped.tracks[0].name,'LeftArm.quaternion');
  w.anim.mixer(root,[mapped]).play('lift',0);
  step(w,30);assert.ok(arm.rotation.z>.5&&arm.rotation.z<.7);
});
