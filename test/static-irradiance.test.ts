import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {bakeStaticIrradiance} from '../engine/static-irradiance.js';
import {packIrradiance,createLightingRig} from '../engine/lighting-rig.js';
import {createSurfaces} from '../engine/surfaces.js';

const room=[
  {min:[-6,2.8,-3],max:[0,3.2,3],albedo:[.85,.2,.08]},
  {min:[-6.3,0,-3],max:[-6,3,3]},
  {min:[-6,0,-3.3],max:[0,3,-3]},
  {min:[-6,0,3],max:[0,3,3.3]},
  {min:[-6,0,-3],max:[0,.15,3]},
];
const options={at:[0,1.7,0],size:[12,3,6],resolution:[2,1,1],samples:128,
  sky:[.75,.8,1],ground:[.12,.12,.12],distance:30};
function irradiance(coefficients:number[],cell:number,direction:T.Vector3){
  const sh=new T.SphericalHarmonics3().fromArray(coefficients,cell*27);
  return sh.getIrradianceAt(direction,new T.Vector3());
}
test('static bake is reproducible; occluded cells are darker, approximate albedo bounce restores indirect energy',()=>{
  const open=bakeStaticIrradiance(options);
  const blocked=bakeStaticIrradiance({...options,proxies:room,bounce:0});
  const bounced=bakeStaticIrradiance({...options,proxies:room,bounce:.65});
  assert.deepEqual(bounced,bakeStaticIrradiance({...options,proxies:room,bounce:.65}));
  assert.equal(open.diagnostics.blockedRays,0);assert.ok(blocked.diagnostics.blockedRays>30);
  assert.equal(bounced.diagnostics.insideProbes,0);
  const up=new T.Vector3(0,1,0);
  const openL=irradiance(open.coefficients,0,up),left=irradiance(blocked.coefficients,0,up),right=irradiance(blocked.coefficients,1,up);
  const roofOnly={...options,proxies:[room[0]]};
  const noBounceRoof=irradiance(bakeStaticIrradiance({...roofOnly,bounce:0}).coefficients,0,up);
  const bounceL=irradiance(bakeStaticIrradiance({...roofOnly,bounce:.65}).coefficients,0,up);
  assert.ok(left.length()<openL.length()*.65,'roof attenuates upward diffuse irradiance');
  assert.ok(right.length()>left.length()*1.3,'outside probe brighter than covered probe');
  assert.ok(bounceL.length()>noBounceRoof.length(),'bounded albedo bounce adds real estimated indirect radiance');
  assert.ok(bounceL.length()<openL.length(),'bounded bounce cannot outshine open sky');
  assert.ok(bounced.coefficients.every(Number.isFinite));
});
test('static baker output is packed in native spatial grid order and interpolatable at midpoint',()=>{
  const bake=bakeStaticIrradiance({...options,proxies:room,bounce:0});
  const tex=packIrradiance(T,bake.resolution,bake.coefficients);
  const l=T.DataUtils.fromHalfFloat(tex.image.data[0]),r=T.DataUtils.fromHalfFloat(tex.image.data[4]);
  assert.ok(Math.abs(l-bake.coefficients[0])<.003);
  assert.ok(Math.abs(r-bake.coefficients[27])<.003);
  assert.ok(l<r);
  // Hardware trilinear sampler linearly interpolates these adjacent X texels at
  // the cell midpoint. Irradiance evaluation is linear before nonnegative clamp.
  const midpoint=bake.coefficients.slice(0,27).map((n,i)=>(n+bake.coefficients[i+27])/2);
  const up=new T.Vector3(0,1,0);
  const expected=irradiance(bake.coefficients,0,up).add(irradiance(bake.coefficients,1,up)).multiplyScalar(.5);
  assert.ok(irradiance(midpoint,0,up).distanceTo(expected)<1e-6);
  tex.dispose();
});
test('static authoring helper rejects unbounded input and cannot mutate explicit proxy data',()=>{
  const unchanged=structuredClone(room);
  const inside=bakeStaticIrradiance({at:[0,0,0],size:[1,1,1],resolution:[1,1,1],proxies:[{min:[-1,-1,-1],max:[1,1,1]}]});
  assert.equal(inside.diagnostics.insideProbes,1);assert.ok(inside.coefficients.every(n=>n===0));
  for(const bad of [
    {...options,resolution:[8,8,8]}, {...options,samples:129},{...options,proxies:new Array(65).fill(room[0])},
    {...options,proxies:[{min:[1,1,1],max:[0,0,0]}]},{...options,sky:[0,Infinity,1]},
    {...options,proxies:[{...room[0],albedo:[1.1,0,0]}]},{...options,distance:Infinity},{...options,bounce:2}
  ])assert.throws(()=>bakeStaticIrradiance(bad),RangeError);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(),world={THREE:T,scene,camera,time:0,surfaces:null as any};
  world.surfaces=createSurfaces(world);
  const rig=createLightingRig(world);
  const {grid,diagnostics}=rig.bakeStatic({...options,proxies:room});
  assert.equal(diagnostics.probes,2);assert.equal(grid.isLightProbeGrid,true);assert.equal(grid.parent,scene);
  world.time=1/60;assert.throws(()=>rig.bakeStatic(options),/before simulation starts/);
  rig.dispose();assert.equal(grid.parent,null);world.surfaces.dispose();
  assert.deepEqual(room,unchanged);
});
