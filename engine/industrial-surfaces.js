// Meter-calibrated, original procedural PBR tile sets for weathered industrial spaces.
// No files, generator service, random game state or renderer required.
import { quickTile } from './tiles.js';

const SIZE = 256, MASK = SIZE - 1;
const PRESETS = Object.freeze({
  concrete:       { kind: 'concrete', color: [137, 135, 128], rough: .84, metal: 0, wear: .25, normal: .55 },
  concreteStained:{ kind: 'concrete', color: [127, 128, 119], rough: .88, metal: 0, wear: .75, normal: .65 },
  paintedSteel:   { kind: 'paint', color: [76, 94, 91], rough: .55, metal: 0, wear: .5, normal: .5 },
  rustedSteel:    { kind: 'rust', color: [106, 76, 59], rough: .87, metal: .18, wear: .75, normal: .7 },
  bareSteel:      { kind: 'steel', color: [145, 149, 148], rough: .42, metal: .9, wear: .25, normal: .38 },
  ceramicTile:    { kind: 'tile', color: [163, 171, 159], rough: .43, metal: 0, wear: .5, normal: .6 },
  rubberFloor:    { kind: 'rubber', color: [54, 59, 57], rough: .89, metal: 0, wear: .25, normal: .75 },
  dampConcrete:   { kind: 'damp', color: [117, 119, 113], rough: .7, metal: 0, wear: .75, normal: .5 },
  safetyStripe:   { kind: 'stripe', color: [164, 134, 57], rough: .62, metal: 0, wear: .5, normal: .46 },
});
export const industrialKinds = Object.freeze(Object.keys(PRESETS));
export const isIndustrialKind = kind => Object.hasOwn(PRESETS, kind);
const clamp = (v,lo=0,hi=1) => Math.max(lo, Math.min(hi,v));
export const mix = (a,b,x) => a + (b-a)*x;
const fade = x => x*x*(3-2*x);
export const step = (start,end,x) => fade(clamp((x-start)/(end-start)));
const byte = x => Math.round(clamp(x,0,255));
const fraction = x => x - Math.floor(x);
export function hash(x,y,seed) {
  let h = Math.imul(x + 17,374761393)^Math.imul(y + 47,668265263)^Math.imul(seed,2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// Integer lattice wraps at the tile boundary. UV and derivatives remain seamless.
export function noise(u,v,gx,gy,seed) {
  const x=u*gx,y=v*gy, ix=Math.floor(x),iy=Math.floor(y), tx=fade(x-ix),ty=fade(y-iy);
  const x0=(ix%gx+gx)%gx, y0=(iy%gy+gy)%gy, x1=(x0+1)%gx,y1=(y0+1)%gy;
  return mix(mix(hash(x0,y0,seed),hash(x1,y0,seed),tx),mix(hash(x0,y1,seed),hash(x1,y1,seed),tx),ty);
}
const wearValue = (preset, value) => Math.round(clamp(Number.isFinite(value)?value:preset.wear)*4)/4;
export function industrialRecipe(kind, options={}) {
  if (!isIndustrialKind(kind)) throw new RangeError('Unknown industrial surface: ' + kind);
  return Object.freeze({kind, wear:wearValue(PRESETS[kind],options.wear), size:SIZE});
}

export const blend = (a,b,t) => [mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)];
export const dim = (c,k) => [c[0]*k,c[1]*k,c[2]*k];
const add = (c,k) => [c[0]+k,c[1]+k,c[2]+k];
const LOOK = {concrete:0,damp:1,paint:2,rust:3,stripe:4,steel:5,tile:6,rubber:7};

// Height, color, AO, metalness and roughness are correlated but kept separate.
// Large marks are mottled, paint damage is dielectric oxide over exposed metal,
// dampness lowers roughness without inventing metallic concrete.
// scripts/build-tiles.mjs turns this function into WebAssembly: only numbers, colors and the helpers above in here.
export function weathered(u,v,wear,grit,look,seed,base,rough,metal) {
  const coarse=noise(u,v,4,4,seed), mid=noise(u,v,16,16,seed+3), fine=noise(u,v,64,64,seed+7), weather=.55*coarse+.3*mid+.15*fine;
  const grain = look===5 ? noise(u,v,4,128,seed+2) : .64*fine+.36*grit;
  let h=(grain-.5)*.3, ao=.97, color=add(add(base,18*(mid-.5)),14*(grain-.5));
  const stain=step(.58-.17*wear,.89-.06*wear,weather);
  if(look<=1) {
    const pore=step(.82,.995,noise(u,v,96,96,seed+4));
    h=(grain-.5)*.35-.6*pore + (mid-.5)*.28;
    color=dim(color,1-(.13+.47*wear)*stain-.25*pore);
    rough+=.11*pore-.03*(fine-.5); ao-=.18*pore+.12*stain*wear;
    if(look===1){
      const puddle=step(.43,.72,noise(u,v,5,5,seed+32)*.65+mid*.35);
      color=dim(color,1-.39*puddle); rough=mix(rough,.25,puddle); h=mix(h,0,puddle*.75);
    }
  } else if(look<=4) {
    const scratchField=noise(u,v,5,128,seed+12);
    const scratch=step(.83-.16*wear,.96,scratchField)*step(.3,.6,mid);
    const chipMask=step(.83-.29*wear,.92-.19*wear,weather+.27*scratch);
    const rust=step(.25,.73,noise(u,v,16,32,seed+5));
    const chip=look===3?mix(.64,1,chipMask):chipMask;
    if(look===4){
      const band = fraction((u-v)*4);
      const dark=1-step(.46,.51,band)*(1-step(.96,1,band));
      color=blend(color,[47,48,43],dark);
    }
    color=blend(color,blend(add([127,130,127],18*(grain-.5)),blend([79,57,41],[137,83,51],rust),rust),chip);
    metal=mix(metal,mix(.88,.04,rust),chip); rough=mix(rough,mix(.39,.94,rust),chip);
    h+=.18*chip*rust-.48*scratch-.25*chip; ao-=.13*chip*rust;
    color=dim(color,1-.18*wear*stain);
  } else if(look===5) {
    const streak=noise(u,v,3,96,seed+11);
    const scratch=step(.82,.96,streak)*wear;
    h=(streak-.5)*.25-.32*scratch; color=dim(color,1-.16*stain-.2*scratch); rough+=.1*stain+.2*scratch;
  } else if(look===6){
    const gu=Math.min(fraction(u*2),1-fraction(u*2)), gv=Math.min(fraction(v*2),1-fraction(v*2));
    // 0.5m ceramic tiles with recessed roughly 9 mm joints.
    const glazed=step(.003,.021,Math.min(gu,gv));
    const dirty=.32*wear*stain;
    color=blend([75,77,68],dim(color,1-dirty),glazed);
    h=.49*glazed+(grain-.5)*.07;
    rough=mix(.92,rough+.18*stain,glazed); ao=mix(.69,.97,glazed);
  } else {
    // 8 cm low-profile raised rubber disks, not shiny bronze or chrome.
    const ux=fraction(u*12)-.5, vy=fraction(v*12)-.5, disk=1-step(.23,.34,Math.hypot(ux,vy));
    h=.42*disk+(grain-.5)*.13; color=dim(color,1-.16*stain+.18*disk); ao=.81+.16*disk; rough-=.1*wear*disk;
  }
  return [color, h, rough, ao, metal];
}
/** What `weathered` needs to know of a kind. */
export const industrialFacts = kind => { const p=PRESETS[kind]; return {look:LOOK[p.kind],seed:industrialKinds.indexOf(kind)+19,color:p.color,rough:p.rough,metal:p.metal}; };

export function industrialTile(kind, wear, plain=false) {
  if (!isIndustrialKind(kind)) throw new RangeError('Unknown industrial surface: '+kind);
  wear=wearValue(PRESETS[kind],wear);
  const p=industrialFacts(kind), quick=plain?null:quickTile('industrial',industrialKinds.indexOf(kind),wear);
  if(quick)return quick;
  const albedo=new Uint8Array(SIZE*SIZE*4), normal=new Uint8Array(albedo.length), orm=new Uint8Array(albedo.length), heights=new Float32Array(SIZE*SIZE);
  for(let y=0;y<SIZE;y++) for(let x=0;x<SIZE;x++) {
    const i=(y*SIZE+x)*4, [color,h,rough,ao,metal]=weathered(x/SIZE,y/SIZE,wear,hash(x,y,p.seed+11),p.look,p.seed,p.color,p.rough,p.metal);
    heights[i/4]=h;
    albedo[i]=byte(color[0]);albedo[i+1]=byte(color[1]);albedo[i+2]=byte(color[2]);albedo[i+3]=255;
    // Conventional channel packing: R=AO, G=roughness, B=metalness.
    orm[i]=byte(255*clamp(ao));orm[i+1]=byte(255*clamp(rough,.08,1));orm[i+2]=byte(255*clamp(metal));orm[i+3]=255;
  }
  const at=(x,y)=>heights[(y&MASK)*SIZE+(x&MASK)];
  for(let y=0;y<SIZE;y++) for(let x=0;x<SIZE;x++){
    const i=(y*SIZE+x)*4,nx=(at(x-1,y)-at(x+1,y))*.7,ny=(at(x,y-1)-at(x,y+1))*.7,inv=1/Math.hypot(nx,ny,1);
    normal[i]=byte((nx*inv*.5+.5)*255);normal[i+1]=byte((ny*inv*.5+.5)*255);normal[i+2]=byte((inv*.5+.5)*255);normal[i+3]=255;
  }
  return {albedo,normal,orm};
}
export function dataTexture(T,bytes,name,srgb) {
  const texture=new T.DataTexture(bytes,SIZE,SIZE,T.RGBAFormat,T.UnsignedByteType);
  texture.name=name; texture.colorSpace=srgb?T.SRGBColorSpace:T.NoColorSpace;
  texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.magFilter=T.LinearFilter;
  texture.minFilter=T.LinearMipmapLinearFilter; texture.generateMipmaps=true;texture.needsUpdate=true;
  return texture;
}
function span(options) {
  const raw=options.meters??options.repeat??1;
  const valid=n=>Number.isFinite(n)&&n>0?Math.round(clamp(n,1/16,128)*16)/16:1;
  return Array.isArray(raw)?[valid(raw[0]),valid(raw[1])]:[valid(raw),valid(raw)];
}
const MAX_REPEATS=96;
export function createIndustrialSurfaces(T) {
  const bases=new Map(), repeats=new Map();
  function get(kind, wear, repeat) {
    const key=kind+':'+wear;
    if(!bases.has(key)) {
      const tile=industrialTile(kind,wear);
      bases.set(key,{map:dataTexture(T,tile.albedo,key+' albedo',true),normalMap:dataTexture(T,tile.normal,key+' tangent normal',false),orm:dataTexture(T,tile.orm,key+' ORM',false)});
    }
    const base=bases.get(key);
    if(repeat[0]===1&&repeat[1]===1)return base;
    const id=key+'@'+repeat.join(',');
    if(!repeats.has(id)){
      if(repeats.size>=MAX_REPEATS)throw new RangeError('Industrial surface repeat limit exceeded: use meterUV on geometry.');
      const clone={};
      for(const slot of ['map','normalMap','orm']) {
        const tex=base[slot].clone();tex.repeat.set(...repeat);tex.needsUpdate=true;clone[slot]=tex;
      }
      repeats.set(id,clone);
    }
    return repeats.get(id);
  }
  return {
    material(kind,options={}) {
      if(!isIndustrialKind(kind))throw new RangeError('Unknown industrial surface: '+kind);
      const p=PRESETS[kind], wear=wearValue(p,options.wear);
      const maps=options.detail===false?null:get(kind,wear,span(options));
      // Texture values are absolute scene material values. White prevents accidental
      // double-tinting albedo; numeric roughness/metalness override multiplies map.
      const mat=new T.MeshStandardMaterial({
        color:options.color??(maps?0xffffff:new T.Color().setRGB(...p.color.map(c=>c/255),T.SRGBColorSpace)),
        roughness:Number.isFinite(options.roughness)?clamp(options.roughness):maps?1:p.rough,
        metalness:Number.isFinite(options.metalness)?clamp(options.metalness):maps?1:p.metal,
      });
      mat.name='industrial surface: '+kind;
      if(maps){
        mat.map=maps.map;mat.normalMap=maps.normalMap;mat.normalScale.setScalar(p.normal);
        mat.roughnessMap=maps.orm;mat.metalnessMap=maps.orm;mat.aoMap=maps.orm;mat.aoMapIntensity=.8;
      }
      // Optional explicitly provided licensed maps from the curated library;
      // their ownership and color space remain with the caller.
      if(options.maps && options.detail!==false){
        for(const slot of ['map','normalMap','roughnessMap','metalnessMap','aoMap']){
          const texture=options.maps[slot];if(texture?.isTexture)mat[slot]=texture;
        }
      }
      return mat;
    },
    meterUV,
    stats:()=>({tileSets:bases.size,repeatViews:repeats.size,bytes:bases.size*SIZE*SIZE*4*3}),
    dispose(){
      for(const group of [...repeats.values(),...bases.values()]) for (const tex of Object.values(group))tex.dispose();
      repeats.clear();bases.clear();
    },
  };
}

// For stock local, unscaled geometry before rotation, multiply native per-face
// UV by its metre extent. Retains the original orientation/tangent handedness.
const calibrated = new WeakSet();
export function meterUV(geometry) {
  if(calibrated.has(geometry)) return geometry;
  const uv=geometry?.getAttribute?.('uv'), normals=geometry?.getAttribute?.('normal'), p=geometry?.parameters;
  if(!uv || !p || !['BoxGeometry','PlaneGeometry'].includes(geometry.type))throw new TypeError('meterUV supports BoxGeometry and PlaneGeometry');
  const {width,height,depth}=p;
  for(let i=0;i<uv.count;i++){
    let u=width,v=height;
    if(geometry.type==='BoxGeometry'){
      if(Math.abs(normals.getX(i))>.5)u=depth;
      else if(Math.abs(normals.getY(i))>.5)v=depth;
    }
    uv.setXY(i,uv.getX(i)*u,uv.getY(i)*v);
  }
  uv.needsUpdate=true;calibrated.add(geometry);return geometry;
}
