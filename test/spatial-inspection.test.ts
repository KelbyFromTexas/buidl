import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { captureSpatial } from '../engine/spatial-inspect.js';
import { SPATIAL_LIMIT, validateSpatial } from '../engine/spatial-evidence.js';
import { createPhysics } from '../engine/physics.js';
import { createWorld } from '../engine/runtime.js';
import { parseFrameMessage } from '../web/src/protocol.ts';
import { wishRequest, resolveWishContext } from '../server/wish-context.ts';

const mesh = (name:string,size=[2,4,6]) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshBasicMaterial());
  m.name=name;return m;
};
const create=()=>createWorld({THREE,headless:true});
function near(a:number[],b:number[]) { assert.equal(a.length,b.length);for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<=.001,`${a[i]} vs ${b[i]}`); }

test('world transforms, real vertex dimensions and invisible collision AABBs; no avatar or arbitrary state',()=>{
  const w=create(),group=new THREE.Group();group.name='Scaled group';group.position.set(4,5,6);group.rotation.y=Math.PI/2;group.scale.set(2,3,1);
  const box=mesh('Actual geometry');box.position.x=2;group.add(box);w.add(group);
  const invisible=mesh('Invisible wall',[1,8,3]);invisible.visible=false;invisible.position.set(4,4,0);w.addSolid(invisible);
  const avatar=w.avatar();avatar.name='Avatar should not appear';
  const thing=mesh('thing', [1,1,1]);w.thing('grabbable-crate',{make:()=>thing,state:{secret:'private-thing-state'}});
  const snapshot=captureSpatial(w)!;
  const measured=snapshot.objects.find(x=>x.ref==='Scaled group')!;
  assert.equal(measured.measured,'vertices');
  near(measured.min,[1,-1,0]);near(measured.max,[7,11,4]);
  near(measured.matrix!.slice(12,15),[4,5,6]);
  const wall=snapshot.objects.find(x=>x.kind==='solid'&&x.ref==='Invisible wall')!;
  assert.equal(wall.hidden,true);assert.equal(wall.measured,'stored-solid');
  near(wall.min,[3.5,0,-1.5]);near(wall.max,[4.5,8,1.5]);
  assert.ok(snapshot.objects.some(x=>x.ref==='grabbable-crate'&&x.kind==='thing'));
  assert.ok(!JSON.stringify(snapshot).includes('private-thing-state'));
  assert.ok(!JSON.stringify(snapshot).includes('Avatar should not appear'));
  // The stored solid, not an assumed current mesh bounds, is the actual registered collision used by the controller.
  invisible.position.set(100,4,0);
  near(captureSpatial(w)!.objects.find(x=>x.kind==='solid'&&x.ref==='Invisible wall')!.min,[3.5,0,-1.5]);
});

test('real Rapier bodies and sensors expose shape sizes distinct from visuals, excluding player state',async ()=>{
  await RAPIER.init();
  const w=create(),physics=w.physics=createPhysics(w,RAPIER);
  const tiny=mesh('small display',[.2,.2,.2]);
  physics.body({id:'physical-box',type:'fixed',size:[2,4,6],at:[3,4,5],object:tiny});
  physics.trigger({at:[1,3,2],radius:2});
  physics.body({id:'capsule',type:'fixed',shape:'capsule',radius:1,height:4,at:[0,3,0]});
  physics.step(1/60);
  const snapshot=captureSpatial(w)!;
  const body=snapshot.objects.find(x=>x.ref==='physical-box'&&x.kind==='rigid')!;
  assert.equal(body.measured,'rapier-shape');near(body.min,[2,2,2]);near(body.max,[4,6,8]);
  const sensor=snapshot.objects.find(x=>x.kind==='sensor')!;
  assert.equal(sensor.hidden,true);near(sensor.min,[-1,1,0]);near(sensor.max,[3,5,4]);
  const capsule=snapshot.objects.find(x=>x.ref==='capsule'&&x.kind==='rigid')!;
  near(capsule.min,[-1,0,-1]);near(capsule.max,[1,6,1]);
});

test('dense and oversized scenes are bounded, report partial sample, retain closest colliders',()=>{
  const w=create();
  for(let i=0;i<700;i++){const m=mesh('solid-'+i);m.position.x=i;w.addSolid(m);}
  const snapshot=captureSpatial(w)!;
  assert.ok(snapshot.truncated);assert.ok(snapshot.objects.length<=SPATIAL_LIMIT);
  assert.ok(snapshot.objects.some(x=>x.kind==='solid'&&x.ref==='solid-0'));
  assert.ok(JSON.stringify(snapshot).length<12000);
  const w2=create();
  const huge=new THREE.Mesh(new THREE.PlaneGeometry(10,20,250,250),new THREE.MeshBasicMaterial());
  huge.name='Dense mesh';w2.add(huge);
  assert.ok(captureSpatial(w2)!.truncated);
  huge.geometry.computeBoundingBox();
  assert.equal(captureSpatial(w2)!.objects.find(x=>x.ref==='Dense mesh')!.measured,'geometry-envelope');
});

test('untrusted spatial wire payload is bounded and pinned; only validated data reaches Genie',async()=>{
  const w=create();const m=mesh('Collider');m.visible=false;w.addSolid(m);
  const good=captureSpatial(w)!;
  const base={runId:randomUUID(),base:2,review:true,constraints:'preserve inputs'};
  const c={kind:'spatial',observation:good};
  const req=wishRequest({...base,context:[c]},2)!;
  const ctx=await resolveWishContext({id:'g',ownerId:'owner'} as any,'owner',req);
  assert.match(ctx.suffix,/running draft v2/);assert.match(ctx.suffix,/"kind":"solid"/);assert.match(ctx.suffix,/"hidden":true/);
  assert.throws(()=>wishRequest({...base,context:[c]},3),/draft changed/i);
  assert.throws(()=>wishRequest({...base,context:[c,c]},2),/at most one/);
  const hostile=structuredClone(good);hostile.objects[0].ref='token-private';
  assert.equal(validateSpatial(hostile),null);
  assert.throws(()=>wishRequest({...base,context:[{kind:'spatial',observation:hostile}]},2),/Invalid wish context/);
  assert.equal(validateSpatial({...good,objects:Array(17).fill(good.objects[0])}),null);
  assert.equal(validateSpatial({...good,objects:[{...good.objects[0],min:[Infinity,0,0]}]}),null);
  assert.equal(validateSpatial({...good,objects:[{...good.objects[0],min:[0,0,1e7]}]}),null);
  const safe=parseFrameMessage({genie:1,type:'inspect',lines:[],things:[],stats:{},spatial:{...good,extra:'private data',objects:good.objects.map(r=>({...r,state:'do not pass'}))}});
  assert.equal(safe?.type,'inspect');if(safe?.type==='inspect')assert.deepEqual(safe.data.spatial,good);
  const invalid=parseFrameMessage({genie:1,type:'inspect',lines:[],things:[],stats:{},spatial:hostile});
  assert.equal(invalid?.type,'inspect');if(invalid?.type==='inspect')assert.equal(invalid.data.spatial,null);
});
