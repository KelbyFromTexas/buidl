import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {observeSceneCraft} from '../engine/visual-scene-review.js';
import {parseSceneCraft,reviewScreenshots,describeVisualReview} from '../genie/visual-review.ts';

test('only visible-flagged graph data enters bounded visual observations; shared materials deduplicate',()=>{
  const scene=new THREE.Scene();
  const flat=new THREE.MeshBasicMaterial({color:0xc2a060});
  const texture=new THREE.DataTexture(new Uint8Array([255,255,255,255]),1,1);
  const pbr=new THREE.MeshStandardMaterial({map:texture,normalMap:texture,roughnessMap:texture});
  const geo=new THREE.BoxGeometry(1,1,1);
  scene.add(new THREE.Mesh(geo,flat),new THREE.Mesh(geo,pbr),new THREE.Mesh(geo,pbr),new THREE.InstancedMesh(geo,pbr,15));
  const hidden=new THREE.Group();hidden.visible=false;hidden.add(new THREE.Mesh(geo,new THREE.MeshStandardMaterial()));scene.add(hidden);
  const sun=new THREE.DirectionalLight();sun.castShadow=true;scene.add(sun);
  scene.fog=new THREE.FogExp2(0x789aaa,.003);
  const result=observeSceneCraft({scene})!;
  assert.equal(result.meshes,4);assert.equal(result.materials,2);assert.equal(result.pbr,1);
  assert.equal(result.mapped,1);assert.equal(result.normalMapped,1);assert.equal(result.roughnessMapped,1);
  assert.equal(result.instanced,1);assert.equal(result.instances,15);assert.equal(result.shadowLights,1);assert.equal(result.fog,1);
  assert.deepEqual(parseSceneCraft(JSON.stringify(result),'opening')?.counts,result);
  assert.equal(parseSceneCraft(JSON.stringify({...result,secret:'bad'}),'opening'),undefined);
  assert.equal(parseSceneCraft(JSON.stringify({...result,meshes:999999}),'opening'),undefined);
  assert.equal(parseSceneCraft(JSON.stringify({...result,pbr:99}),'opening'),undefined);
});
test('oversize scene samples are bounded, and advisory craft never passes missing screenshots',()=>{
  const scene=new THREE.Scene();
  for(let i=0;i<3000;i++)scene.add(new THREE.Group());
  const result=observeSceneCraft({scene})!;
  assert.equal(result.visited,2500);assert.equal(result.truncated,1);
  const sample=parseSceneCraft(JSON.stringify(result),'opening')!;
  const review=reviewScreenshots([], [sample]);assert.equal(review.status,'unverified');
  assert.match(describeVisualReview(review),/bounded partial sample/);
  assert.match(describeVisualReview(review),/not a camera visibility or art quality score/);
});
