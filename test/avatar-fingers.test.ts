import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createWorld} from '../engine/runtime.js';
import {DIGITS,GRIP_PRESETS,poseAngles} from '../engine/avatar-fingers.js';
const dt=1/60;
const step=(w:any,n=70)=>{for(let i=0;i<n;i++)w.step({},dt);};
const rig=(w:any,id?:string)=>w.avatar(id).children[0].children[0].userData.rig;
const hand=(r:any,side:string)=>r.bones['hand'+side].getObjectByName('articulated-hand-'+side);

 test('optional standard shared avatar skeleton has 30 digit joints and preserves stock body, identity, style and attachments',()=>{
  const w=createWorld({THREE,headless:true,player:{avatar:{skin:0xc98a5e,color:0xff33cc}}}) as any;step(w,15);
  const r=rig(w),original=r.mesh.geometry,handR=w.bone('handR'),body=r.root;assert.equal(w.bone('indexR1'),null);
  assert.equal(w.grip('R','fist'),false);assert.equal(w.setAvatarHands('bogus'),false);assert.equal(w.setAvatarHands('articulated'),true);
  assert.equal(r.root,body);assert.equal(w.bone('handR'),handR);
  assert.equal(r.mesh.geometry.index.count,original.index.count-72*3);assert.equal(r.mesh.geometry.attributes.position,original.attributes.position);
  for(const side of ['L','R'])for(const digit of DIGITS)for(let i=1;i<=3;i++)assert.ok(w.bone(digit+side+i).isBone);
  assert.equal(hand(r,'R').skeleton.bones.length,16);assert.equal(hand(r,'L').material,r.mesh.material);
  const a=new THREE.Group();w.bone('indexR3').add(a);
  w.setAvatarStyle('natural');assert.equal(hand(r,'L').material,r.mesh.material);
  assert.equal(w.setAvatarHands('articulated'),true);assert.equal(a.parent,w.bone('indexR3'));
  w.setAvatarHands('classic');assert.equal(w.bone('indexR3'),null);assert.equal(r.mesh.geometry,original);assert.equal(a.parent,handR);
});

test('grip presets and explicit joints move skinned vertices; malformed and over-limit flex are safe',()=>{
  const w=createWorld({THREE,headless:true}) as any;w.setAvatarHands('articulated');step(w,10);const r=rig(w);
  const mesh=hand(r,'R'),before=w.me.pos.toArray();
  const vertex=()=>{mesh.updateWorldMatrix(true,true);mesh.skeleton.update();return mesh.getVertexPosition(mesh.geometry.attributes.position.count-1,new THREE.Vector3());};
  assert.equal(w.grip('R','open'),true);step(w);const open=vertex();const thumbOpen=w.bone('thumbR3').quaternion.clone();
  assert.equal(w.grip('R','fist'),true);step(w);const closed=vertex();
  assert.ok(open.distanceTo(closed)>.01);assert.ok(thumbOpen.angleTo(w.bone('thumbR3').quaternion)>.2);assert.deepEqual(w.me.pos.toArray(),before);
  assert.ok(r.gripStatus().R.index[1]>99);assert.equal(w.grip('R','constructor'),false);assert.equal(w.grip('R','point',{weight:NaN}),false);
  assert.equal(w.grip('R',{thumb:[1,2,NaN]}),false);assert.equal(w.grip('X','open'),false);
  assert.equal(w.grip('R','open',{seconds:0}),false);assert.equal(w.grip('R','open',{seconds:61}),false);
  const extreme=Object.fromEntries(DIGITS.map(d=>[d,[-90,999,NaN]]));assert.equal(poseAngles(extreme),null);
  const custom=Object.fromEntries(DIGITS.map(d=>[d,[-100,10000,35]]));assert.equal(w.grip('R',custom),true);step(w);const flex=r.gripStatus().R;
  assert.ok(flex.index[0]<.01&&flex.index[1]<=100&&flex.index[2]>34);
  for(const preset of GRIP_PRESETS)assert.ok(poseAngles(preset));
  assert.equal(w.grip('L','pinch',{seconds:.25}),true);step(w,100);assert.ok(Math.abs(r.gripStatus().L.index[0]-poseAngles('relaxed').index[0])<.01);
});

test('a remote player shares geometry but has separate finger pose and cannot be spoofed by an NPC actor',()=>{
  const labels:string[]=[];const w=createWorld({THREE,headless:true,makeLabel:(name:string)=>{labels.push(name);return new THREE.Group();}}) as any;
  w.setAvatarHands('articulated');w.receive({t:'join',player:{id:'friend',name:'Alex',state:{p:[3,0,0],y:0,d:{}}}});step(w,25);
  const a=rig(w),b=rig(w,'friend');assert.equal(hand(a,'R').geometry,hand(b,'R').geometry);assert.notEqual(hand(a,'R').skeleton,hand(b,'R').skeleton);
  assert.equal(w.grip('R','point',{playerId:'friend'}),true);step(w,70);assert.ok(b.gripStatus().R.index[0]<.01&&b.gripStatus().R.pinky[0]>84);
  assert.ok(a.gripStatus().R.index[0]>10);
  const npc=w.npcAvatar({name:'Alex',look:{color:0x123456},at:[1,0,-2]});
  assert.equal(npc.userData.label,'NPC · Alex');assert.ok(labels.includes('NPC · Alex'));assert.equal(w.players.size,1);
  assert.equal(w.avatar('NPC · Alex'),null);assert.equal(w.grip('R','fist',{playerId:'NPC · Alex'}),false);
  assert.ok(npc.userData.bones.indexR1);npc.userData.setGrip('R','cylinder');npc.userData.rig.update(.2,{idle:1},{speed:0});
  assert.ok(npc.userData.rig.gripStatus().R.index[0]>25);npc.userData.dispose();npc.userData.dispose();assert.equal(npc.parent,null);
});
