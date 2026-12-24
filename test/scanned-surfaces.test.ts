import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createWorld} from '../engine/runtime.js';
import {createScannedSurfaces,scanKinds} from '../engine/scanned-surfaces.js';
import {CURATED_ASSETS} from '../engine/curated-assets-catalog.js';

test('nine PBR scan sets are complete, physically scaled, valid, and headless-safe',()=>{
  assert.equal(scanKinds.length,9);
  for(const kind of scanKinds){
    const maps=CURATED_ASSETS.filter(x=>x.id.startsWith(kind+'-'));
    assert.deepEqual(maps.map(x=>x.role).sort(),['ao','color','normal','roughness']);
    assert.ok(maps.every(x=>x.tileMeters===maps[0].tileMeters));
  }
  const world=createWorld({THREE,headless:true,seed:13});
  const mat=world.surfaces.scan('meadow-grass',{meters:64});
  assert.equal(mat.userData.scanStatus,'headless');assert.equal(mat.map,null);
  assert.equal(world.curated.status().headless,0);
  assert.throws(()=>world.surfaces.scan('unknown'),/Unknown/);
  for(const opt of [{meters:0},{meters:Infinity},{meters:10000},{normalStrength:3},{color:-1}])
    assert.throws(()=>world.surfaces.scan('meadow-grass',opt));
  mat.dispose();
  const map=world.largeWorld.build({areaSquareMiles:1000,relief:0,baseHeight:0,surface:'meadow-grass',viewRings:2});
  assert.equal(world.groundAt(20000,-20000),0);
  assert.equal(map.stats().terrainChunks,0);
  assert.throws(()=>world.largeWorld.build({surface:'unknown'}),/Invalid/);
  assert.equal(world.largeWorld.current,map);
  world.largeWorld.dispose();
});

test('scanned material keeps fallback until four maps complete, ignores dispose and failed maps',async()=>{
  let finish!:()=>void;let complete=new Promise<void>(r=>finish=r),requested:string[]=[];
  let maps=new Map<string,THREE.Texture>();
  const mock={THREE,headless:false,curated:{texture(id:string,{repeat}:any){requested.push(id);let t=new THREE.Texture();t.repeat.setScalar(repeat);t.userData.curatedStatus='loading';maps.set(id,t);return t;},ready(){return complete;}}};
  const kit=createScannedSurfaces(mock);
  const m=kit.scan('meadow-grass',{meters:64,vertexColors:true,fallbackColor:0xffffff});
  assert.equal(m.map,null);assert.equal(m.userData.scanStatus,'loading');assert.equal(requested.length,4);
  for(const t of maps.values())t.userData.curatedStatus='ready';
  finish();await complete;await new Promise(r=>setImmediate(r));
  assert.equal(m.userData.scanStatus,'ready');assert.equal(m.map,maps.get('meadow-grass-color'));
  assert.equal(m.vertexColors,false);assert.equal(m.normalMap,maps.get('meadow-grass-normal'));
  assert.equal(m.roughnessMap,maps.get('meadow-grass-roughness'));assert.equal(m.aoMap,maps.get('meadow-grass-ao'));
  assert.ok(Math.abs(m.map!.repeat.x-64/2)<.001);
  complete=new Promise<void>(r=>finish=r);maps=new Map();
  const failed=kit.scan('forest-floor');for(const t of maps.values())t.userData.curatedStatus='failed';
  finish();await complete;await new Promise(r=>setImmediate(r));
  assert.equal(failed.userData.scanStatus,'fallback');assert.equal(failed.map,null);
  complete=new Promise<void>(r=>finish=r);maps=new Map();
  const disposed=kit.scan('road-asphalt');disposed.dispose();for(const t of maps.values())t.userData.curatedStatus='ready';
  finish();await complete;await new Promise(r=>setImmediate(r));
  assert.equal(disposed.map,null);
  kit.dispose();
});
