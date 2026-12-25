import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { createWorld } from '../engine/runtime.js';

const newWorld=()=>createWorld({THREE:T,headless:true,seed:1937});
const rows=['highland','relay','tidal'];

test('through the real game world: all 12 original props stand upright with finished, UV-mapped material groups',()=>{
  const w=newWorld(), catalog=w.props.list();
  assert.equal(catalog.length,12);assert.equal(new Set(catalog.map(p=>p.id)).size,12);
  assert.ok(Object.isFrozen(catalog));assert.ok(catalog.every(Object.isFrozen));
  for(const family of rows){
    const group=catalog.filter(p=>p.family===family);
    assert.equal(group.length,4);assert.ok(group.some(p=>p.category==='architecture'));assert.ok(group.some(p=>p.category==='accessory'));
  }
  for(const {id} of catalog){
    const m=w.props.make(id,{at:[2,3],y:0});assert.equal(m.parent,w.scene);
    assert.deepEqual(m.position.toArray(),[2,0,3]);assert.ok(m.children.length>=3&&m.children.length<=5,id);
    const bounds=new T.Box3().setFromObject(m);
    assert.ok(Math.abs(bounds.min.y)<.025&&bounds.max.y>.35&&bounds.max.y<4.3,id);
    assert.ok(m.children.some(mesh=>mesh.material.normalMap?.isDataTexture),id+' has locally textured surface');
    let tris=0;for(const mesh of m.children){
      assert.ok(mesh.castShadow&&mesh.receiveShadow);assert.ok(mesh.material.isMeshStandardMaterial);
      const {position,uv,normal}=mesh.geometry.attributes;
      assert.equal(uv.count,position.count);assert.equal(normal.count,position.count);
      assert.ok([position,uv,normal].every(a=>a.array.every(Number.isFinite)));
      tris+=position.count/3;
    }
    assert.ok(tris<2500&&tris>250,id+': '+tris);
  }
  assert.equal(w.solids.size,0,'decorating does not change gameplay collisions');
  assert.equal(w.things.size,0,'no synchronization side effects');
});

test('placing, attaching and decorating do not mutate the game RNG or allocate distinct materials per copy',()=>{
  const w=newWorld(),control=newWorld();w.groundAt=(x,z)=>x+z;
  const group=w.props.make('field-pack',{at:[3,7],rot:1.1,scale:.8}),clone=w.props.make('field-pack',{add:false});
  assert.deepEqual(group.position.toArray(),[3,10,7]);assert.equal(group.rotation.y,1.1);assert.equal(group.scale.y,.8);
  assert.equal(clone.parent,null);assert.equal(clone.position.y,0);
  for(let i=0;i<group.children.length;i++){
    assert.equal(group.children[i].geometry,clone.children[i].geometry);
    assert.equal(group.children[i].material,clone.children[i].material);
  }
  // Attach in the same way an author hangs an accessory under a character or other model.
  group.add(clone);assert.equal(clone.parent,group);
  assert.deepEqual([w.rand(),w.rand()],[control.rand(),control.rand()]);
  assert.throws(()=>w.props.make('unknown-id'),/Unknown/);
});

test('landmark batches preserve exact placement, bounded instancing and restore on remount',()=>{
  const w=newWorld();w.groundAt=(x,z)=>x-z;
  const placements=Array.from({length:100},(_,i)=>({at:[i,3],rot:.5,scale:2}));
  const batch=w.props.batch('trail-lantern',placements),prototype=w.props.make('trail-lantern',{add:false});
  assert.equal(batch.parent,w.scene);assert.equal(batch.children.length,prototype.children.length);
  const m=new T.Matrix4(),p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();
  for(const [i,mesh] of batch.children.entries()){
    assert.equal(mesh.geometry,prototype.children[i].geometry);assert.ok(mesh.isInstancedMesh);assert.equal(mesh.count,100);
    mesh.getMatrixAt(42,m);m.decompose(p,q,s);assert.deepEqual(p.toArray(),[42,39,3]);assert.ok(Math.abs(s.x-2)<.000001);
    assert.ok(mesh.boundingSphere.radius>49);
  }
  let freed=0;batch.children[0].addEventListener('dispose',()=>freed++);
  batch.userData.release();batch.userData.release();assert.equal(freed,1);assert.equal(batch.parent,null);
  w.add(batch);w.props.dispose();assert.equal(freed,2);assert.equal(batch.parent,null);
  assert.throws(()=>w.props.batch('cedar',[]),/placements/);assert.throws(()=>w.props.batch('cedar',Array(257).fill({})),/placements/);
});

test('shared resource ownership is local to a world; library frees each geometry/material exactly once, not borrowed textures',()=>{
  const w=newWorld(),w2=newWorld(),g=w.props.make('cedar'),g2=w2.props.make('cedar');
  assert.notEqual(g.children[0].geometry,g2.children[0].geometry);assert.notEqual(g.children[0].material,g2.children[0].material);
  let geometry=0,material=0,texture=0;
  for(const mesh of g.children){mesh.geometry.addEventListener('dispose',()=>geometry++);mesh.material.addEventListener('dispose',()=>material++);}
  g.children[0].material.normalMap.addEventListener('dispose',()=>texture++);
  w.props.dispose();w.props.dispose();assert.equal(geometry,g.children.length);assert.equal(material,g.children.length);assert.equal(texture,0);
  w.surfaces.dispose();assert.equal(texture,1);
  assert.throws(()=>w.props.make('cedar'),/disposed/);assert.ok(w2.props.make('cedar',{add:false}).isGroup);
});
