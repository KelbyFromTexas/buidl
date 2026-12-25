import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {createWorld,step} from '../engine/runtime.js';
import {createPhysics} from '../engine/physics.js';
import {captureSpatial} from '../engine/spatial-inspect.js';
import {validateSpatial,MAX_SPATIAL_CHARS} from '../engine/spatial-evidence.js';
import {sampleReachability,sampleCamera} from '../engine/world-observation.js';

const make=()=>createWorld({THREE,headless:true});
const box=(name:string,x=0,z=0)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(1,2,1));o.name=name;o.position.set(x,1,z);return o;};

test('local navigation grid separates invisible wall from connected estimates; unsupported controller unresolved',()=>{
  const w=make();
  w.ground(0); const wall=new THREE.Mesh(new THREE.BoxGeometry(1,3,20));wall.position.set(2,1.5,0);wall.visible=false;w.addSolid(wall);
  const sample=sampleReachability(w)!;
  assert.equal(sample.rows[4][4],'R');
  assert.equal(sample.rows[4][6],'#');
  assert.equal(sample.rows[4][8],'.');
  assert.equal(sample.grounded,true);
  w.me.pos.y=3;assert.equal(sampleReachability(w)!.rows.join('').includes('R'),false);
  w.controller.mode='vehicle';assert.equal(sampleReachability(w)!.rows.join(''),'?'.repeat(81));
});

test('registered navmesh returns actual world triangle vertices and true triangle count, never inferred',()=>{
  const w=make();assert.equal(captureSpatial(w)!.intelligence!.navmesh!.status,'not-registered');
  const g=new THREE.PlaneGeometry(2,2,4,4),m=new THREE.Mesh(g);m.name='Walkable geometry';m.rotation.x=-Math.PI/2;m.position.set(3,2,-4);
  w.ai.setNavigationMesh(m);
  const n=captureSpatial(w)!.intelligence!.navmesh!;
  assert.equal(n.status,'registered');if(n.status!=='registered')throw Error('missing navmesh');
  assert.equal(n.triangleCount,32);assert.equal(n.triangles.length,12);assert.equal(n.partial,true);
  for(const t of n.triangles){assert.equal(t[1],2);assert.equal(t[4],2);assert.equal(t[7],2);}
  assert.throws(()=>w.ai.setNavigationMesh(new THREE.Group()),/static Mesh/);
  w.ai.setNavigationMesh(null);assert.equal(captureSpatial(w)!.intelligence!.navmesh!.status,'not-registered');
});

test('camera frustum classifies actual sampled boxes without claiming occlusion',()=>{
  const w=make();w.camera.position.set(0,1,0);w.camera.lookAt(0,1,-5);
  const visible=box('Front',0,-5),outside=box('Behind',0,5),hidden=box('Hide',1,-5);hidden.visible=false;
  for(const o of [visible,outside,hidden])w.add(o);
  const spatial=captureSpatial(w)!;const relations=new Map(spatial.objects.map((o,i)=>[o.ref,spatial.intelligence!.camera!.inFrame[i]]));
  assert.equal(relations.get('Front'),'intersects-frustum');assert.equal(relations.get('Behind'),'outside-frustum');assert.equal(relations.get('Hide'),'hidden');
});

test('active clip, real local joint anchors and fixed event categories are bounded and redact private data',async()=>{
  await RAPIER.init();const w=make(),p=w.physics=createPhysics(w,RAPIER);
  const a=p.body({id:'Door',type:'fixed',at:[0,3,0]}),b=p.body({id:'Hinge body',type:'dynamic',at:[0,3,1]});
  const joint=p.joint(a,b,{type:'hinge',anchorA:[0,0,1],anchorB:[0,0,0]});
  const root=new THREE.Group();root.name='Study prop';const limb=new THREE.Object3D();limb.name='Arm';root.add(limb);w.add(root);
  const clip=w.anim.clip('Wave',{Arm:[[0,[0,0,0]],[1,[0,0,1]]]});
  w.anim.mixer(root,[clip]).play('Wave');w.send('secret-test-payload',{token:'never-share'});
  const avatar=w.avatar();avatar.name='Private avatar';const child=new THREE.Object3D();child.name='Arm';avatar.add(child);w.anim.mixer(avatar,[clip]).play('Wave');
  step(w,{},1/60);
  const performance={frames:12,windowMs:500,averageMs:16,peakMs:25,updateMs:10,drawSubmitMs:5,uiMs:1,calls:400,triangles:9000,textures:2,geometries:4};
  const snapshot=captureSpatial(w,performance)!;const i=snapshot.intelligence!;
  assert.equal(i.animations!.items.length,1);assert.equal(i.animations!.items[0].clip,'Wave');
  assert.deepEqual(i.constraints!.items[0],{a:'Door',b:'Hinge body',type:'hinge',anchorA:[0,0,1],anchorB:[0,0,0]});
  assert.equal(i.events!.counts.custom,1);
  assert.deepEqual(i.performance,performance);
  const serialized=JSON.stringify(snapshot);
  assert.ok(!serialized.includes('secret-test-payload')&&!serialized.includes('never-share')&&!serialized.includes('Private avatar'));assert.ok(serialized.length<MAX_SPATIAL_CHARS);
  joint.remove();assert.equal(captureSpatial(w)!.intelligence!.constraints!.items.length,0);
  const forged=structuredClone(snapshot);forged.intelligence!.camera!.inFrame.push('hidden');assert.equal(validateSpatial(forged),null);
  const extra={...snapshot,intelligence:{...i,events:{...i.events,secret:'do not pass',counts:{...i.events!.counts,foo:'private'}}}};
  const safe=validateSpatial(extra)!;assert.ok(!JSON.stringify(safe).includes('private')&&!JSON.stringify(safe).includes('do not pass'));
});
