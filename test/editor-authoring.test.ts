import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { createStage } from '../engine/layout.js';
import { groupTransform } from '../engine/editor.js';
import { parseFrameMessage } from '../web/src/protocol.ts';

function world(extra = false) {
  const w = createWorld({ THREE, headless:true });
  const mesh=(id:string,x:number,z:number)=>{
    const m=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());m.position.set(x,1,z);m.name=id;m.userData.editorId=id;w.add(m);return m;
  };
  if(extra)mesh('new',5,5);
  mesh('left',-2,1);mesh('right',2,1);
  return { w, stage:createStage(w) };
}
test('stable authored IDs survive scene reorder and preserve override identity',()=>{
  const a=world(),b=world(true);
  const left=a.stage.items().find(i=>i.label==='left')!;
  assert.equal(b.stage.items().find(i=>i.label==='left')!.key,left.key);
  const layout=a.stage.changed(left.key,{x:6});
  assert.equal(b.stage.load(layout),0);
  assert.equal(b.stage.read(left.key).x,6);
  const reset=b.stage.changedMany([{key:left.key,reset:true}]);b.stage.load(reset);
  assert.equal(b.stage.read(left.key).x,-2);
});
test('ambiguously named authored roots are visible but edits do not target arbitrary duplicates',()=>{
  const {w}=world();
  const duplicate=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());duplicate.userData.editorId='left';w.add(duplicate);
  const stage=createStage(w), rows=stage.items().filter(i=>i.ambiguous);
  assert.equal(rows.length,2);
  for(const r of rows)assert.throws(()=>stage.changed(r.key,{x:5}),/uniquely editable/);
  assert.equal(stage.load({moved:[{k:'editor:left',f:[0,0,0],x:5,z:0,r:0,s:1}]}),1);
});
test('multi-object transforms use a single atomic layout transaction and validate all fields',()=>{
  const {stage}=world();
  const rows=stage.items(), entries=rows.map(r=>({key:r.key,...stage.read(r.key)}));
  const patches=groupTransform(entries,[0,1,1],{x:2,z:3,yaw:Math.PI/2});
  const next=stage.changedMany(patches);
  assert.deepEqual(stage.layout,{});
  stage.load(next);
  assert.deepEqual(rows.map(r=>[stage.read(r.key).x,stage.read(r.key).z]),[[2,6],[2,2]]);
  assert.throws(()=>stage.changedMany([{key:rows[0].key,patch:{x:99}},{key:rows[1].key,patch:{s:NaN}}]),/bounds/);
  assert.equal(stage.read(rows[0].key).x,2);
  assert.throws(()=>stage.changedMany([{key:rows[0].key,patch:{x:3}},{key:rows[0].key,patch:{x:4}}]),/repeated/);
  assert.throws(()=>stage.changedMany([{key:rows[0].key,patch:{evil:true}}]),/Unsupported/);
  stage.load({});
  assert.equal(stage.read(rows[0].key).x,-2);
});
test('scene reporting retains 500 objects, caps untrusted tree and validates camera payload',()=>{
  const items=Array.from({length:1900},(_,i)=>({key:'o:'+i,label:'wall '+i,group:'From the code',kind:'Wall',locked:i%2===0}));
  const parsed=parseFrameMessage({genie:1,type:'scene',items,total:items.length,selected:null,selection:[],camera:{position:[2,3,4],target:[0,0,0],projection:'ortho',zoom:11}});
  assert.equal(parsed?.type,'scene');
  if(parsed?.type!=='scene')throw Error('invalid scene');
  assert.equal(parsed.data.items.length,1800);assert.equal(parsed.data.items[499].label,'wall 499');assert.equal(parsed.data.total,1900);assert.deepEqual(parsed.data.camera?.position,[2,3,4]);
  const invalid=parseFrameMessage({genie:1,type:'scene',camera:{position:[1,NaN,4],target:[0,0,0],projection:'perspective',zoom:2}});
  assert.equal(invalid?.type==='scene'?invalid.data.camera:undefined,undefined);
});
