import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createWorld, step } from '../engine/runtime.js';
import { captureSpatial } from '../engine/spatial-inspect.js';
import { validateSpatial } from '../engine/spatial-evidence.js';

test('NPC societies and authored navigation evidence coexist without exposing NPC memory or player payloads',()=>{
  const errors:string[]=[];
  const w:any=createWorld({THREE,headless:true,onError:(e:Error)=>errors.push(e.message),player:{id:'test-player',name:'private player'}});
  const nav=new THREE.Mesh(new THREE.PlaneGeometry(16,16,4,4),new THREE.MeshBasicMaterial());
  nav.rotateX(-Math.PI/2); w.ai.setNavigationMesh(nav);
  const s=w.ai.society({id:'town',minutesPerSecond:20,startMinute:0});
  s.add({id:'smith',name:'Smith',faction:'guild',at:[0,0,0],balance:20,stock:{ore:0},needs:[{item:'ore',minimum:3,price:2}],routine:[{at:0,kind:'idle',to:[0,0,0]}]});
  s.add({id:'miner',name:'Miner',faction:'miners',at:[1,0,0],balance:5,stock:{ore:10},routine:[{at:0,kind:'idle',to:[1,0,0]}]});
  for(let i=0;i<3;i++)step(w,{},.05);
  const q=s.get('smith').quest;assert.ok(q);assert.equal(s.fulfill('smith',q.id,'miner'),true);
  w.send('secret-private-name',{data:'private payload'});
  const evidence=captureSpatial(w)!;
  assert.equal(evidence.intelligence!.navmesh!.status,'registered');
  assert.ok(validateSpatial(evidence));
  const serialized=JSON.stringify(evidence);
  assert.ok(!serialized.includes('private player')&&!serialized.includes('secret-private-name')&&!serialized.includes('private payload')&&!serialized.includes('memories'));
  assert.equal(s.get('smith').stock.ore,3);
  assert.deepEqual(errors,[]);
});
