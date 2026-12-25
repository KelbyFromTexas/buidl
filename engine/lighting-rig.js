// Opt-in local lighting. Uses Three's native sun CSM and authored baked SH volumes;
// no frame-by-frame cubemap captures, GPU baking, gameplay mutations or scene traversal.
import { SunLight } from 'three/addons/lights/SunLight.js';
import * as ThreeBackend from 'three';
// The WebGL grid addon imports WebGL-only exports absent from the WebGPU build.
const LightProbeGridWebGL=ThreeBackend.WebGPURenderer?null:(await import(/* @preload:webgl */ 'three/addons/lighting/LightProbeGridWebGL.js')).LightProbeGridWebGL;
import { bakeStaticIrradiance } from './static-irradiance.js';

const PRESETS = Object.freeze({
  daylight: { color:0xffedcc, intensity:3, dir:[.50,.76,.42], sky:0xbcd6ff, ground:0x8d8271, ambient:.18 },
  dusk: { color:0xffa55e, intensity:2.5, dir:[.84,.24,.49], sky:0x899dcc, ground:0x7d6158, ambient:.12 },
  studio: { color:0xf9f6ff, intensity:2.3, dir:[-.60,.70,.39], sky:0xcdd4e5, ground:0x7c7d80, ambient:.12 },
  facility: { color:0xc5e0ed, intensity:0, dir:[.15,.94,.21], sky:0xc6d5df, ground:0x55504b, ambient:.16 },
});
const TIERS = {low:256, balanced:512, high:1024}; // 2-wide shadow atlas, not 2x full-quality maps
const MAX_ZONES=16, MAX_GRIDS=4, MAX_LIGHTMAPS=128, MAX_PROBES=512;
const clamp=(v,min,max,fallback)=>Number.isFinite(v)?Math.max(min,Math.min(max,v)):fallback;
const vector=(v,bound=1e6)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=bound);
const isColor=v=>Number.isInteger(v)&&v>=0&&v<=0xffffff;
const owns=(obj,key)=>Object.hasOwn(obj,key);
const finite=(x)=>typeof x==='number'&&Number.isFinite(x);
function validatePreset(name) { if(!owns(PRESETS,name))throw new RangeError('Unknown lighting preset: '+name); }
function shadowSize(g,maxTexture=4096) {
  if(g.shadows===false||maxTexture<512)return 0;
  const target=TIERS[g.tier]??TIERS.balanced;
  return Math.min(target,2**Math.floor(Math.log2(maxTexture/2)));
}
function resizeShadow(shadow,size) {
  if(shadow.mapSize.x===size&&shadow.mapSize.y===size)return;
  shadow.map?.dispose();shadow.map=null;shadow.mapPass?.dispose();shadow.mapPass=null;
  shadow.mapSize.set(size,size);shadow.needsUpdate=true;
}

// Pack authored radiance SH coefficients into Three's L2 irradiance grid atlas.
// Data order: X fastest, then Y, then Z; each cell contains 9 RGB coefficient triplets.
// The seven RGBA subvolumes have edge-padded slices for hardware trilinear interpolation.
export function packIrradiance(T,resolution,coefficients) {
  if(!vector(resolution,8)||!resolution.every(v=>Number.isInteger(v)&&v>=1))throw new RangeError('Irradiance resolution must be 1..8 per axis');
  const [nx,ny,nz]=resolution, count=nx*ny*nz, stride=nz+2, depth=7*stride;
  if(count>MAX_PROBES||!Array.isArray(coefficients)||coefficients.length!==count*27||!coefficients.every(n=>finite(n)&&Math.abs(n)<=32))throw new RangeError('Irradiance requires bounded 27 RGB coefficients per probe');
  const data=new Uint16Array(nx*ny*depth*4);
  for(let t=0;t<7;t++)for(let iz=0;iz<stride;iz++)for(let iy=0;iy<ny;iy++)for(let ix=0;ix<nx;ix++){
    const z=Math.min(nz-1,Math.max(0,iz-1));
    const i=(ix+nx*(iy+ny*z))*27, o=(ix+nx*(iy+ny*(iz+t*stride)))*4;
    for(let c=0;c<4;c++){const n=t*4+c;data[o+c]=T.DataUtils.toHalfFloat(n===27?0:coefficients[i+n]);}
  }
  const texture=new T.Data3DTexture(data,nx,ny,depth);
  texture.name='lighting: baked SH irradiance';texture.type=T.HalfFloatType;texture.format=T.RGBAFormat;
  texture.minFilter=texture.magFilter=T.LinearFilter;texture.generateMipmaps=false;
  texture.colorSpace=T.NoColorSpace;texture.needsUpdate=true;
  return texture;
}

export function createLightingRig(world) {
  const {THREE:T,scene,camera}=world;
  let group=null,sun=null,hemisphere=null,config=null,installed=null,previous=null,previousIntensity=1,usedIntensity=1;
  let activeZone=null,counter=0,elapsed=0,dirty=true;
  const zones=new Map(),grids=new Map(),maps=new Map(),at=new T.Vector3();
  function configure(options={}) {
    if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Lighting settings must be an object');
    const preset=options.preset??config?.preset??'daylight';validatePreset(preset);
    const p=PRESETS[preset],old=config?.preset===preset?config:{};
    const direction=options.direction??old.direction??p.dir;
    if(!vector(direction,10)||Math.hypot(...direction)<.0001)throw new RangeError('Lighting direction must be a nonzero vector');
    config={preset,direction:[...direction], intensity:clamp(options.intensity,0,8,old.intensity??p.intensity),
      color:isColor(options.color)?options.color:old.color??p.color,
      ambient:clamp(options.ambient,0,1.5,old.ambient??p.ambient),
      environment:options.environment!==undefined?options.environment!==false:old.environment??true,
      indirect:clamp(options.indirect,0,3,old.indirect??1),
      shadows:typeof options.shadows==='boolean'?options.shadows:old.shadows??true,
      distance:clamp(options.distance,12,250,old.distance??90),
      softness:clamp(options.softness,.5,5,old.softness??2),
      normalBias:clamp(options.normalBias,0,.2,old.normalBias??.035),
    };
    if(!group){
      group=new T.Group();group.name='lighting: authored environment';
      sun=new SunLight(p.color,p.intensity);sun.name='lighting: cascaded sun';
      hemisphere=new T.HemisphereLight(p.sky,p.ground,config.ambient);hemisphere.name='lighting: diffuse fill';
      group.add(sun,hemisphere);scene.add(group);
    }
    sun.color.setHex(config.color);sun.intensity=config.intensity;
    sun.position.fromArray(direction).normalize();sun.shadow.camera.far=config.distance;sun.shadow.bias=-.00012;
    sun.shadow.normalBias=config.normalBias;sun.shadow.radius=config.softness;
    hemisphere.color.setHex(p.sky);hemisphere.groundColor.setHex(p.ground);hemisphere.intensity=config.ambient;
    if(!config.environment)clearEnvironment();
    else if(installed&&(scene.environment!==installed||scene.environmentIntensity!==usedIntensity)){installed=previous=null;activeZone=null;}
    dirty=true;step(0);return api;
  }
  function clearEnvironment(){
    if(installed&&scene.environment===installed){scene.environment=previous;if(scene.environmentIntensity===usedIntensity)scene.environmentIntensity=previousIntensity;}
    installed=previous=null;activeZone=null;
  }
  function reflectionZone(options={}){
    if(zones.size>=MAX_ZONES)throw new RangeError('Reflection zone limit: '+MAX_ZONES);
    if(!vector(options.at)||!vector(options.size,5000)||!options.size.every(v=>v>0))throw new RangeError('Reflection zone requires positive size and finite center');
    if(options.texture!==undefined&&!options.texture?.isTexture)throw new TypeError('Reflection texture must be a Three texture');
    if(options.texture===undefined)validatePreset(options.preset);
    const id=++counter;
    zones.set(id,{id,at:[...options.at],size:[...options.size],texture:options.texture,preset:options.preset,
      priority:clamp(options.priority,-10,10,0),intensity:clamp(options.intensity,0,3,1)});
    dirty=true;return id;
  }
  function contains(z,margin=0){return z.at.every((v,i)=>Math.abs(at.getComponent(i)-v)<=z.size[i]/2+margin);}
  function environment(){
    if(!config.environment||!world.surfaces?.probe)return;
    // Respect a subsequently authored custom environment or the interior lighting module:
    // do not fight another owner every frame. Explicit configure can reclaim the environment.
    if(installed&&(scene.environment!==installed||scene.environmentIntensity!==usedIntensity))return;
    const selected=[...zones.values()].filter(z=>contains(z,z.id===activeZone?.id?0.35:0)).sort((a,b)=>b.priority-a.priority||(a.id===activeZone?.id?-1:b.id===activeZone?.id?1:a.id-b.id))[0]??null;
    const texture=selected?.texture??world.surfaces.probe(selected?.preset??config.preset);
    const intensity=selected?.intensity??config.indirect;
    if(!installed){previous=scene.environment;previousIntensity=scene.environmentIntensity;}
    if(scene.environment!==texture)scene.environment=texture;
    installed=texture;
    if(scene.environmentIntensity!==intensity)scene.environmentIntensity=intensity;
    usedIntensity=intensity;activeZone=selected;
  }
  function bakedIrradiance(options={}){
    if(grids.size>=MAX_GRIDS)throw new RangeError('Baked irradiance volume limit: '+MAX_GRIDS);
    if(!vector(options.at)||!vector(options.size,5000)||!options.size.every(v=>v>0))throw new RangeError('Baked irradiance requires positive size and finite center');
    const resolution=options.resolution??[1,1,1];
    const texture=packIrradiance(T,resolution,options.coefficients);
    if(!LightProbeGridWebGL)throw new Error('Static irradiance grid requires the legacy WebGL renderer');
    const grid=new LightProbeGridWebGL(...options.size,...resolution);
    grid.name='lighting: baked diffuse volume';grid.position.fromArray(options.at);grid.updateBoundingBox();
    grid.texture=texture;grid.intensity=clamp(options.intensity,0,3,1);grid.priority=clamp(options.priority,-10,10,0);
    grids.set(grid,texture);scene.add(grid);return grid;
  }
  function removeIrradiance(grid){
    const owned=grids.get(grid);if(!owned)return false;
    grids.delete(grid);grid.removeFromParent();owned.dispose();if(grid.texture===owned)grid.texture=null;grid.dispose();return true;
  }
  function applyLightmap(mesh,texture,options={}){
    if(!mesh?.isMesh||Array.isArray(mesh.material)||!mesh.material?.isMeshStandardMaterial||!texture?.isTexture)throw new TypeError('Lightmap requires one standard/physical mesh material and a texture');
    if(maps.size>=MAX_LIGHTMAPS&&!maps.has(mesh))throw new RangeError('Lightmap mesh limit: '+MAX_LIGHTMAPS);
    const channel=options.channel??1;
    const uv=Number.isInteger(channel)&&channel>=0&&channel<=3&&mesh.geometry?.getAttribute(channel===0?'uv':'uv'+channel);
    if(!uv||uv.itemSize!==2||uv.count!==mesh.geometry.getAttribute('position')?.count)throw new RangeError('Lightmap requires authored UV channel');
    clearLightmap(mesh);
    const original=mesh.material, material=original.clone(), map=texture.clone();
    map.channel=channel;map.needsUpdate=true;material.lightMap=map;material.lightMapIntensity=clamp(options.intensity,0,4,1);
    material.needsUpdate=true;mesh.material=material;maps.set(mesh,{original,material,map});return mesh;
  }
  function clearLightmap(mesh){
    const record=maps.get(mesh);if(!record)return false;
    if(mesh.material===record.material)mesh.material=record.original;
    record.material.dispose();record.map.dispose();maps.delete(mesh);return true;
  }
  function step(dt=0){
    if(!group)return;
    const g=world.graphics?.get?.()??{}, size=shadowSize(g,world.renderer?.capabilities?.maxTextureSize??4096);
    const casts=config.shadows&&config.intensity>0&&size>0;
    sun.castShadow=casts;if(casts)resizeShadow(sun.shadow,size);
    else if(sun.shadow.map){sun.shadow.map.dispose();sun.shadow.map=null;sun.shadow.mapPass?.dispose();sun.shadow.mapPass=null;}
    elapsed+=clamp(dt,0,1,0);
    if(!dirty&&dt!==0&&elapsed<.12)return;
    elapsed=0;dirty=false;camera.getWorldPosition(at);environment();
  }
  function dispose(){
    clearEnvironment();group?.removeFromParent();sun?.dispose();hemisphere?.dispose();group=sun=hemisphere=config=null;
    for(const grid of grids.keys())removeIrradiance(grid);
    for(const mesh of maps.keys())clearLightmap(mesh);
    zones.clear();counter=elapsed=0;dirty=true;
  }
  const api=Object.freeze({configure,reflectionZone,removeReflectionZone(id){const ok=zones.delete(id);dirty||=ok;return ok;},
    bakedIrradiance,removeIrradiance,
    bakeStatic(options={}) {
      if(world.time>0)throw new Error('Static irradiance bake must run before simulation starts; import baked coefficients afterward');
      if(grids.size>=MAX_GRIDS)throw new RangeError('Baked irradiance volume limit: '+MAX_GRIDS);
      const bake=bakeStaticIrradiance(options);
      const grid=bakedIrradiance({...bake,intensity:options.intensity,priority:options.priority});
      return {grid,diagnostics:bake.diagnostics};
    },
    applyLightmap,clearLightmap,step,dispose,
    stats:()=>({configured:!!group,preset:config?.preset??null,cascades:sun?.castShadow?2:0,
      shadowSize:sun?.castShadow?sun.shadow.mapSize.x:0,shadowDistance:config?.distance??0,reflectionZone:activeZone?.id??null,
      irradianceVolumes:grids.size,lightmaps:maps.size})});
  return api;
}
