import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { AVATAR_STYLES } from '../engine/avatar-style.js';
import data from '../engine/bodies/player.js';
const DT=1/60;
const make=(player:any={})=>createWorld({THREE,headless:true,player}) as any;
const step=(w:any,n=100)=>{for(let i=0;i<n;i++)w.step({},DT);};
const body=(w:any,id?:string)=>w.avatar(id).children[0].children[0];
const rig=(w:any,id?:string)=>body(w,id).userData.rig;
const at=(w:any,name:string,id?:string)=>w.bone(name,id).getWorldPosition(new THREE.Vector3());

test('the unconfigured standard avatar plants feet on terrain and legacy animation is an explicit opt-out',()=>{
  const regular=make(),legacy=make();
  for(const w of [regular,legacy])w.ground((x:number)=>x*.5);
  legacy.anim.configureLocomotion({enabled:false});
  for(const w of [regular,legacy])step(w,120);
  assert.equal(regular.anim.locomotion.enabled,true);
  assert.ok(rig(regular).locomotionStatus().footWeight>1.95);
  const error=(w:any)=>['L','R'].reduce((sum,side)=>{const p=at(w,'foot'+side);return sum+Math.abs(p.y-w.groundAt(p.x,p.z)-data.shape['foot'+side][2]);},0);
  assert.ok(error(regular)<.02);assert.ok(error(regular)<error(legacy));
  assert.deepEqual(regular.me.pos.toArray(),legacy.me.pos.toArray());
  for(const w of [regular,legacy]){w.input.keyDown('KeyW');step(w,50);w.input.keyUp('KeyW');w.input.keyDown('Space');step(w,25);}
  assert.deepEqual(regular.me.pos.toArray(),legacy.me.pos.toArray());
  assert.equal(rig(regular).locomotionStatus().footWeight,0);
});

test('standard player hand targets follow transformed objects and fade on removal without modifying simulation',()=>{
  const w=make();step(w);
  const root=w.avatar(), initial=w.me.pos.toArray(), initialHand=at(w,'handR');
  const parent=new THREE.Group(),handle=new THREE.Object3D();
  parent.position.set(.33,1.15,-.25);parent.rotation.y=Math.PI/4;handle.position.set(.05,0,0);parent.add(handle);w.add(parent);
  const expected=()=>handle.localToWorld(new THREE.Vector3(0,0,-.05));
  assert.equal(w.handTarget('R',handle,{offset:[0,0,-.05]}),true);
  step(w);const r=rig(w);
  assert.ok(at(w,'handR').distanceTo(expected())<.035,JSON.stringify(r.reachStatus()));
  assert.ok(r.reachStatus().R.weight>.99);assert.ok(at(w,'handR').distanceTo(initialHand)>.1);
  parent.position.set(.28,1.22,-.27);step(w,30);
  assert.ok(at(w,'handR').distanceTo(expected())<.04,JSON.stringify(r.reachStatus()));
  assert.equal(w.avatar(),root);assert.deepEqual(w.me.pos.toArray(),initial);
  parent.removeFromParent();step(w,90);
  assert.equal(r.reachStatus().R.weight,0);
  assert.equal(w.handTarget('R',[1e10,1,0]),true);step(w,20);
  assert.equal(r.reachStatus().R.weight,0,'far target rejected without stretching');
  assert.equal(w.handTarget('WRONG',[0,1,0]),false);
  assert.equal(w.handTarget('L',[0,NaN,0]),false);
  assert.equal(w.handTarget('L','missing'),false);
  assert.equal(w.handTarget('L',[0,1,0],{playerId:'missing'}),false);
  for(const b of Object.values(r.bones) as THREE.Bone[])assert.ok(Math.abs(b.quaternion.length()-1)<1e-5);
});

test('manual arm ownership, riding, expiry and remote goals respect the standard runtime',()=>{
  const w=make();step(w);
  assert.equal(w.handTarget('R',[.34,1.2,-.3],{seconds:1}),true);
  step(w,25);assert.ok(rig(w).reachStatus().R.weight>.95);
  w.bone('armR').rotation.x=.8;step(w,1);
  assert.ok(Math.abs(w.bone('armR').rotation.x-.8)<1e-5);
  assert.equal(rig(w).reachStatus().R.weight,0);
  step(w,100);assert.equal(rig(w).reachStatus().R.weight,0);
  w.handTarget('R',[.34,1.2,-.3]);w.ride('car');step(w,12);assert.equal(rig(w).reachStatus().R.weight,0);
  w.ride(null);w.handTarget('R',null);step(w,12);
  w.receive({t:'join',player:{id:'friend',avatar:{color:0x123456},state:{p:[3,0,0],y:0,d:{}}}});
  step(w,30);
  assert.equal(w.handTarget('R',[3.34,1.2,-.3],{playerId:'friend'}),true);step(w,60);
  assert.ok(rig(w,'friend').reachStatus().R.weight>.9);
  assert.ok(at(w,'handR','friend').distanceTo(new THREE.Vector3(3.34,1.2,-.3))<.08);
  w.receive({t:'leave',id:'friend'});
  assert.equal(w.handTarget('R',[3.34,1.2,-.3],{playerId:'friend'}),false);
});

test('thing ids track current scene transforms and local reach survives room id assignment',()=>{
  const w=make({id:'before'});step(w,10);
  const thing=w.thing('lever',{make:()=>new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1)),state:{x:.34,y:1.2,z:-.3}});
  assert.equal(w.handTarget('R','lever'),true);step(w,80);
  assert.ok(at(w,'handR').distanceTo(thing.object.getWorldPosition(new THREE.Vector3()))<.05);
  w.receive({t:'welcome',id:'after',hostId:'after',players:[]});step(w,80);
  assert.equal(w.me.id,'after');assert.ok(rig(w).reachStatus().R.weight>.95);
  w.removeThing('lever');step(w,80);
  assert.equal(rig(w).reachStatus().R.weight,0);
  assert.equal(w.handTarget('R',{isObject3D:true}),false);
});

test('avatar styles preserve standard rig, palette, accessory, network identity and validate names',()=>{
  const avatar={color:0x123456,skin:0x987654,hair:0x634526,pants:0x212121,hat:'cap'};
  const w=make({id:'local',avatar});step(w,10);
  const original=body(w),r=rig(w),mesh=r.mesh,bone=w.bone('handR');
  const old=mesh.material, outline=mesh.getObjectByName('outline');
  const marker=new THREE.Object3D();bone.add(marker);
  assert.equal(w.setAvatarStyle('constructor'),false);assert.equal(w.avatarStyle,'classic');
  const expected=['MeshToonMaterial','MeshStandardMaterial','MeshStandardMaterial','MeshStandardMaterial','MeshBasicMaterial'];
  for(const [i,name] of AVATAR_STYLES.entries()){
    assert.equal(w.setAvatarStyle(name),true);step(w,3);
    assert.equal(mesh.material.type,expected[i]);assert.equal(outline.visible,name==='classic');
    assert.equal(body(w),original);assert.equal(w.bone('handR'),bone);assert.equal(marker.parent,bone);
    assert.equal(mesh.material,w.kit.avatar({avatar}).userData.rig.mesh.material);
    assert.notEqual(mesh.material,w.kit.avatar({avatar:{...avatar,color:0xff0011}}).userData.rig.mesh.material);
  }
  assert.equal(w.setAvatarStyle('classic'),true);assert.equal(mesh.material,old);
  assert.deepEqual(w.me.avatar,avatar);assert.equal(r.bones.head.children.some((v:any)=>v.isMesh),true);
  const custom=new THREE.Group();w.avatarFactory=()=>custom;step(w,2);w.setAvatarStyle('metal');
  assert.equal(body(w),custom);
});
