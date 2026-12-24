import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createInteriorLighting} from '../engine/interior-lighting.js';

function world(){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const state={tier:'high',shadows:true,preserveArt:false,exposure:1.2,reducedMotion:false};
  const original=new THREE.Texture(),room=new THREE.Texture();
  scene.environment=original;
  let previous:THREE.Texture|null;
  const surfaces={environment(name:string|null){
    if(name===null){scene.environment=previous;return null;}
    assert.equal(name,'facility');if(scene.environment!==room)previous=scene.environment;
    return scene.environment=room;
  }};
  const graphics={get:()=>({...state}),configure:(opts:Partial<typeof state>)=>Object.assign(state,opts)};
  const lighting=createInteriorLighting({THREE,scene,camera,surfaces,graphics,headless:true});
  return {scene,camera,lighting,state,room,original};
}
test('interior lighting is opt-in; independent direct lights and room fill are bounded by local quality',()=>{
  const {scene,camera,lighting,state,room}=world();
  assert.equal(scene.children.length,0);
  lighting.configure();
  assert.equal(scene.environment,room);
  assert.ok(scene.fog instanceof THREE.FogExp2);
  const fixtures=Array.from({length:10},(_,i)=>lighting.fixture({at:[i*2,3,0],visible:false}));
  lighting.step(0);
  assert.deepEqual(lighting.stats().activeIds,[1,2,3,4]);
  assert.equal(lighting.stats().shadowLights,1);
  state.tier='low';state.shadows=false;lighting.step(1/60);
  assert.deepEqual(lighting.stats().activeIds,[1,2]);
  assert.equal(lighting.stats().shadowLights,0);
  const fillColor=scene.getObjectByName('facility: indirect room fill')!.color.getHex();
  state.preserveArt=true;state.shadows=true;lighting.step(1/60);
  assert.deepEqual(lighting.stats().activeIds,[1,2,3,4]);
  assert.equal(lighting.stats().shadowLights,1);
  assert.equal(scene.getObjectByName('facility: pooled practical 0')!.shadow.mapSize.x,512);
  assert.equal(scene.getObjectByName('facility: indirect room fill')!.color.getHex(),fillColor);
  camera.position.x=16;lighting.step(1/60);
  assert.deepEqual(lighting.stats().activeIds,[9,8,10,7]);
  assert.ok(lighting.setPower(fixtures[8],false));
  lighting.step(1/60);
  assert.ok(!lighting.stats().activeIds.includes(9));
  camera.position.set(200,0,0);lighting.step(1/60);
  assert.equal(lighting.stats().active,0);
  assert.equal(lighting.stats().fixtures,10);
  lighting.dispose();
});
test('fixtures render a practical rather than an unmotivated light, share geometry, and respond to power',()=>{
  const {scene,lighting}=world();lighting.configure({probe:false});
  const a=lighting.fixture({at:[2,3,4],direction:[1,0,0],style:'warm'});
  const b=lighting.fixture({style:'warm'});lighting.step(0);
  assert.equal(a.children.length,2);
  assert.equal(a.children[0].geometry,b.children[0].geometry);
  assert.equal(a.children[1].material,b.children[1].material);
  const bulb=a.children[1].material;
  lighting.setPower(a,false);lighting.step(0);
  assert.notEqual(a.children[1].material,bulb);
  assert.equal(b.children[1].material,bulb);
  assert.equal(lighting.stats().activeIds.length,1);
  lighting.setPower(a,true);a.removeFromParent();lighting.step(0);
  assert.equal(lighting.stats().fixtures,1);
  assert.equal(lighting.remove(b),true);
  assert.equal(lighting.remove(b),false);
  lighting.step(0);assert.equal(lighting.stats().active,0);
  assert.ok(scene.getObjectByName('facility: interior lighting'));
  lighting.dispose();assert.equal(scene.children.length,0);
});
test('interior module restores only its own environment, fog and exposure and safely releases resources',()=>{
  const {scene,lighting,state,room,original}=world();
  const fog=new THREE.Fog(0xabcdef,10,20);scene.fog=fog;
  lighting.configure({ambient:0.2,exposure:0.9,fog:0.02});
  assert.notEqual(scene.fog,fog);assert.equal(scene.environment,room);assert.equal(state.exposure,0.9);
  const a=lighting.fixture({style:'warm'}),b=lighting.fixture({style:'warm'});lighting.step(0);
  let geometryDispose=0,materialDispose=0,shadowDispose=0;
  a.children[0].geometry.addEventListener('dispose',()=>geometryDispose++);
  b.children[0].material.addEventListener('dispose',()=>materialDispose++);
  const first=scene.getObjectByName('facility: pooled practical 0') as THREE.SpotLight;
  first.shadow.map=new THREE.WebGLRenderTarget(2,2);
  first.shadow.map.addEventListener('dispose',()=>shadowDispose++);
  lighting.dispose();lighting.dispose();
  assert.equal(geometryDispose,1);assert.equal(materialDispose,1);assert.equal(shadowDispose,1);
  assert.equal(scene.environment,original);assert.equal(scene.fog,fog);assert.equal(state.exposure,1.2);
  assert.equal(scene.children.length,0);
  lighting.configure();const userFog=new THREE.Fog(0x000000,1,2),env=new THREE.Texture();
  scene.fog=userFog;scene.environment=env;state.exposure=1.5;
  lighting.dispose();
  assert.equal(scene.fog,userFog);assert.equal(scene.environment,env);assert.equal(state.exposure,1.5);
});
test('fixture limit, finite normalization and deterministic camera selection/no flicker',()=>{
  function snapshot(reducedMotion:boolean){
    const {lighting,scene,state,camera}=world();state.reducedMotion=reducedMotion;lighting.configure({probe:false,ambient:NaN});
    assert.throws(()=>lighting.fixture({style:'not-a-style'}),RangeError);
    for(let i=0;i<96;i++)lighting.fixture({at:[i*0.1,3,0],direction:[NaN,0,0],range:Infinity,intensity:Infinity,visible:false});
    assert.throws(()=>lighting.fixture(),RangeError);
    lighting.step(0);camera.position.x=0.3;
    for(let i=0;i<30;i++)lighting.step(1/60);
    const light=scene.getObjectByName('facility: pooled practical 0') as THREE.SpotLight;
    const snap={stats:lighting.stats(),position:light.position.toArray(),intensity:light.intensity};
    assert.ok(Number.isFinite(light.intensity));assert.ok(light.position.toArray().every(Number.isFinite));
    lighting.dispose();return snap;
  }
  assert.deepEqual(snapshot(false),snapshot(true));
});
