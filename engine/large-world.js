// Opt-in bounded world terrain: one global metre coordinate space and a
// deterministic finest-detail height lattice, regardless of visual streaming.
// Nothing here changes the legacy small-world terrain or network positions.
import { isScanKind } from './scanned-surfaces.js';
import { createLargeWorldRegions } from './large-world-regions.js';
import { createTerrainBlend, terrainBlendWeights } from './terrain-blend.js';
import { createStreamedVegetation, vegetationSettings } from './streamed-vegetation.js';
import { createTerrainEdits } from './terrain-edits.js';

export const SQUARE_MILE_M2 = 1609.344 ** 2;
export const MAX_AREA_SQUARE_MILES = 1000;
const MAX_RADIUS=4;
// Chunks made before they are needed, or kept after: how many, how far ahead in time, work an update, how many appear at once.
const SPARES=48, AHEAD_S=4, SLICE_MS=2, SWAPS=4;
const steps=[1,2,4];
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const interpolate=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
const integer=(n,min,max,def,name)=>{
  if(n===undefined)return def;
  if(!Number.isInteger(n)||n<min||n>max)throw new RangeError('Invalid large-world '+name);
  return n;
};
function hash(x,z,seed) {
  let h=Math.imul(x+0x9e3779b9,0x85ebca6b)^Math.imul(z+0x79b9,0xc2b2ae35)^seed;
  h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function noise(x,z,s,seed) {
  const u=x/s,v=z/s,i=Math.floor(u),j=Math.floor(v),a=smooth(u-i),b=smooth(v-j);
  return interpolate(interpolate(hash(i,j,seed),hash(i+1,j,seed),a),
    interpolate(hash(i,j+1,seed),hash(i+1,j+1,seed),a),b);
}
function settings(o){
  if(!o||typeof o!=='object'||Array.isArray(o))throw new TypeError('Large-world options must be an object');
  if(o.regions!==undefined&&(!o.regions||typeof o.regions!=='object'||Array.isArray(o.regions)))throw new TypeError('Invalid large-world region options');
  const area=o.areaSquareMiles??1000;
  if(typeof area!=='number'||!Number.isFinite(area)||area<.0001||area>MAX_AREA_SQUARE_MILES)
    throw new RangeError('Large-world area must be between 0.0001 and 1000 square miles');
  const chunk=integer(o.chunkMeters,64,512,256,'chunkMeters');
  const detail=integer(o.detailStep,2,16,4,'detailStep');
  if(![64,128,256,512].includes(chunk)||![2,4,8,16].includes(detail)||chunk/detail>64)
    throw new RangeError('Chunk/detail must be powers of two, with at most 64 finest cells per side');
  const relief=o.relief??1;
  if(typeof relief!=='number'||!Number.isFinite(relief)||relief<0||relief>3)throw new RangeError('Invalid large-world relief');
  const baseHeight=o.baseHeight??12;
  if(typeof baseHeight!=='number'||!Number.isFinite(baseHeight)||Math.abs(baseHeight)>1000)throw new RangeError('Invalid large-world baseHeight');
  const appearance=o.appearance??'natural';
  if(appearance!=='natural'&&appearance!=='meadow')throw new RangeError('Invalid large-world appearance');
  const surface=o.surface??null;
  if(surface!==null&&!isScanKind(surface))throw new RangeError('Invalid large-world scan surface');
  const surfaceTint=o.surfaceTint??0xffffff;
  if(!Number.isInteger(surfaceTint)||surfaceTint<0||surfaceTint>0xffffff)throw new RangeError('Invalid large-world surface tint');
  let blend=o.terrainBlend;
  if(blend===undefined||blend===false)blend=null;
  else if(blend===true)blend={distance:180};
  else if(!blend||typeof blend!=='object'||Array.isArray(blend)||Object.keys(blend).some(k=>k!=='distance'))throw new TypeError('Invalid terrainBlend options');
  else blend={distance:blend.distance??180};
  if(blend&&(!Number.isFinite(blend.distance)||blend.distance<20||blend.distance>400))throw new RangeError('Terrain blend distance must be 20–400 metres');
  if(blend&&surface)throw new RangeError('Choose terrainBlend or a single surface, not both');
  const vegetation=vegetationSettings(o.vegetation);
  const horizon=o.horizon??0;
  if(typeof horizon!=='number'||(horizon!==0&&!(horizon>=1000&&horizon<=8000)))throw new RangeError('Large-world horizon must be 0 or between 1000 and 8000 metres');
  const seed=integer(o.seed,0,0xffffffff,1337,'seed');
  const radius=integer(o.viewRings,1,MAX_RADIUS,MAX_RADIUS,'viewRings');
  const budget=integer(o.chunksPerUpdate,1,2,2,'chunksPerUpdate');
  // Snap each half extent to the finest lattice *within* the requested
  // area. This prevents fractional edge tiles and precise collision/mesh
  // disagreement while never exceeding the stated square-mile maximum.
  const half=Math.floor(Math.sqrt(area*SQUARE_MILE_M2)/(2*detail))*detail;
  if(half<detail)throw new RangeError('Large-world area too small for requested detail step');
  const width=half*2, count=Math.ceil(width/chunk);
  const bounds=Object.freeze({minX:-half,maxX:half,minZ:-half,maxZ:half,
    width,height:width,columns:count,rows:count,areaSquareMiles:width*width/SQUARE_MILE_M2});
  return Object.freeze({bounds,area,chunk,detail,relief,baseHeight,appearance,surface,surfaceTint,blend,vegetation,seed,radius,budget,horizon});
}

function terrainSampler({bounds:b,detail,relief,baseHeight,seed},sampleEdit=()=>0){
  // Deterministic integer-lattice seed. Low-frequency rolling ridges and
  // valleys produce meter-scale terrain, not untraversable random spikes.
  const raw=(x,z)=>{
    if(relief===0)return baseHeight;
    const region=noise(x,z,4608,seed^0x2994), hill=noise(x,z,1024,seed^0x7359);
    const ridge=1-Math.abs(noise(x,z,2048,seed^0x1211)*2-1);
    const slopes=noise(x,z,256,seed^0xaff1), folds=noise(x,z,64,seed^0x99df);
    return baseHeight+relief*(44*region+58*hill+88*ridge*region+12*slopes+2.5*folds);
  };
  const origin=raw(0,0);
  function lattice(x,z){
    // Keep the origin gently walkable for a reusable starter. This is based
    // on coordinates, not on any player's location or global random stream.
    const blend=smooth(clamp((Math.hypot(x,z)-16)/64,0,1));
    return Math.fround(interpolate(origin,raw(x,z),blend)+sampleEdit(x,z));
  }
  const contains=(x,z)=>typeof x==='number'&&typeof z==='number'&&Number.isFinite(x)&&Number.isFinite(z)&&
    x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ;
  const collisionSamples=new Map();
  function collisionSample(x,z){
    const k=(x/detail)+','+(z/detail);
    if(collisionSamples.has(k))return collisionSamples.get(k);
    const h=lattice(x,z);collisionSamples.set(k,h);
    if(collisionSamples.size>256)collisionSamples.delete(collisionSamples.keys().next().value);
    return h;
  }
  function heightAt(x,z){
    if(!contains(x,z))return -Infinity;
    // Same diagonal on every fine cell as the visual mesh. Querying outside
    // a loaded chunk still uses the full deterministic lattice, not a LOD guess.
    const ix=Math.floor(x/detail),iz=Math.floor(z/detail);
    const x0=ix*detail,z0=iz*detail,fx=(x-x0)/detail,fz=(z-z0)/detail;
    const a=collisionSample(x0,z0),bb=collisionSample(x0+detail,z0),c=collisionSample(x0,z0+detail),d=collisionSample(x0+detail,z0+detail);
    return fx+fz<=1?a+(bb-a)*fx+(c-a)*fz:d+(c-d)*(1-fx)+(bb-d)*(1-fz);
  }
  const moisture=(x,z)=>noise(x,z,1024,seed^0x46a9)*.68+noise(x,z,256,seed^0x3071)*.32;
  const biome=(x,z)=>{
    const m=moisture(x,z),height=lattice(x,z);
    return height>140&&relief>0.5?'rocky':m<.31?'dry':m>.67?'woodland':'grassland';
  };
  return {origin,lattice,heightAt,contains,moisture,biome,invalidate:()=>collisionSamples.clear()};
}
const axes=(lo,hi,s)=>{
  const out=[];for(let x=lo;x<hi;x+=s)out.push(x);
  out.push(hi);return out;
};
const key=(x,z)=>x+':'+z;
function chunkDescriptor(config,sampler,cx,cz,landscape=true) {
  const {bounds:b,chunk}=config;
  if(!Number.isInteger(cx)||!Number.isInteger(cz)||cx<0||cz<0||cx>=b.columns||cz>=b.rows)return null;
  const minX=b.minX+cx*chunk,minZ=b.minZ+cz*chunk,maxX=Math.min(minX+chunk,b.maxX),maxZ=Math.min(minZ+chunk,b.maxZ);
  const bounds=Object.freeze({minX,maxX,minZ,maxZ,width:maxX-minX,height:maxZ-minZ});
  const out={x:cx,z:cz,key:key(cx,cz),bounds};
  if(landscape){
    const x=(minX+maxX)/2,z=(minZ+maxZ)/2;
    out.center=Object.freeze({x,z});
    out.elevation=sampler.heightAt(x,z);
    out.biome=sampler.biome(x,z);
  }
  return Object.freeze(out);
}
function chunkFor(config,sampler,x,z) {
  if(!sampler.contains(x,z))return null;
  const {bounds:b,chunk}=config;
  return chunkDescriptor(config,sampler,Math.min(b.columns-1,Math.floor((x-b.minX)/chunk)),
    Math.min(b.rows-1,Math.floor((z-b.minZ)/chunk)),false);
}

// Geometry lives in local chunk coordinates. Because all positions come
// from the same integer grid and edge normals use the canonical derivative,
// equal-LOD edges match byte for byte. Downward side skirts conceal mixed-
// resolution T-junctions; they are visual only and never become collision.
// It stops at every `yield`, so that it can be spread over frames.
function* meshSteps(T,config,sampler,desc,lod,material,palette){
  const {bounds:b}=desc,{detail,seed}=config,step=detail*steps[lod];
  const xs=axes(b.minX,b.maxX,step),zs=axes(b.minZ,b.maxZ,step),cols=xs.length,rows=zs.length;
  const topCount=cols*rows;
  const count=topCount+4*(cols+rows);
  const p=new Float32Array(count*3),n=new Float32Array(count*3),color=new Float32Array(count*3),uv=new Float32Array(count*2),weights=config.blend?new Float32Array(count*3):null;
  const indices=new Uint16Array(6*((cols-1)*(rows-1)+2*(cols+rows-2))),tint=new T.Color();
  const center={x:(b.minX+b.maxX)/2,z:(b.minZ+b.maxZ)/2};
  // Fine cells have one shared lattice sample each (plus a one-cell margin
  // for canonical normals). Avoid recalculating the same noise values and
  // allocating millions of temporary strings during a streaming traversal.
  const fine=step===detail?new Float32Array((cols+2)*(rows+2)):null,stride=cols+2;
  if(fine)for(let j=-1;j<=rows;j++){
    for(let i=-1;i<=cols;i++)fine[(j+1)*stride+i+1]=sampler.lattice(b.minX+i*detail,b.minZ+j*detail);
    if(j%8===7)yield;
  }
  const height=sampler.lattice;
  let vtx=0,idx=0;
  const put=(x,y,z,nx,ny,nz,r,g,bb,u,v,w)=>{
    const i=vtx++;
    p[i*3]=x-center.x;p[i*3+1]=y;p[i*3+2]=z-center.z;n[i*3]=nx;n[i*3+1]=ny;n[i*3+2]=nz;
    color[i*3]=r;color[i*3+1]=g;color[i*3+2]=bb;uv[i*2]=u;uv[i*2+1]=v;
    if(weights)weights.set(w,i*3);
    return i;
  };
  const tri=(a,b,c)=>{indices[idx++]=a;indices[idx++]=b;indices[idx++]=c;};
  for(let j=0;j<rows;j++){if(j%8===7)yield;for(let i=0;i<cols;i++){
    const x=xs[i],z=zs[j],k=(j+1)*stride+i+1;
    const y=fine?fine[k]:height(x,z);
    const dx=(fine?fine[k+1]-fine[k-1]:height(x+detail,z)-height(x-detail,z))/(2*detail);
    const dz=(fine?fine[k+stride]-fine[k-stride]:height(x,z+detail)-height(x,z-detail))/(2*detail);
    const inv=1/Math.hypot(dx,1,dz),m=sampler.moisture(x,z);
    const slope=clamp((Math.hypot(dx,dz)-.18)/.75,0,1);
    const rock=clamp((y-110)/90,0,1)*.30+slope*.65;
    const patch=noise(x,z,128,seed^0x9301);
    tint.copy(palette.dry).lerp(palette.grass,clamp(m*1.65-.21,0,1)).lerp(palette.dark,clamp((m-.56)*1.75,0,.62))
      .lerp(palette.rock,rock).multiplyScalar(.9+.2*patch);
    const w=weights?terrainBlendWeights(m,Math.hypot(dx,dz),y,patch):null;
    put(x,y,z,-dx*inv,inv,-dz*inv,tint.r,tint.g,tint.b,weights?x/64:(x-b.minX)/64,weights?z/64:(z-b.minZ)/64,w);
  }}
  yield;
  for(let j=0;j<rows-1;j++)for(let i=0;i<cols-1;i++){
    const a=j*cols+i,b=a+1,c=a+cols,d=c+1;
    tri(a,c,b);tri(b,c,d);
  }
  const solidTriangles=idx/3;
  // Keep each side's own winding outward and create independent normals so
  // the visible surface doesn't round over the edge. The neighbor's skirt
  // faces the opposite way; duplicate coplanar faces are back-face culled.
  const sides=[
    {verts:Array.from({length:cols},(_,i)=>i),nx:0,nz:-1},
    {verts:Array.from({length:rows},(_,i)=>i*cols+cols-1),nx:1,nz:0},
    {verts:Array.from({length:cols},(_,i)=>(rows-1)*cols+cols-1-i),nx:0,nz:1},
    {verts:Array.from({length:rows},(_,i)=>(rows-1-i)*cols),nx:-1,nz:0},
  ];
  const skirt=Math.max(12,step*1.5);
  for(const {verts,nx,nz} of sides){
    let previous=-1;
    for(const i of verts){
      const x=p[3*i]+center.x,y=p[3*i+1],z=p[3*i+2]+center.z;
      const r=color[3*i]*.78,g=color[3*i+1]*.78,bb=color[3*i+2]*.78;
      const w=weights?weights.subarray(3*i,3*i+3):null;
      const upper=put(x,y,z,nx,0,nz,r,g,bb,uv[2*i],uv[2*i+1],w);
      put(x,y-skirt,z,nx,0,nz,r,g,bb,uv[2*i],uv[2*i+1],w);
      if(previous>=0){tri(previous,upper,previous+1);tri(upper,upper+1,previous+1);}
      previous=upper;
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(p,3));
  g.setAttribute('normal',new T.BufferAttribute(n,3));
  g.setAttribute('color',new T.BufferAttribute(color,3));
  g.setAttribute('uv',new T.BufferAttribute(uv,2));
  if(weights)g.setAttribute('terrainWeight',new T.BufferAttribute(weights,3));
  g.setIndex(new T.BufferAttribute(indices,1));
  g.computeBoundingBox();g.computeBoundingSphere();
  const mesh=new T.Mesh(g,material);mesh.position.set(center.x,0,center.z);mesh.name='large terrain '+desc.key+' lod '+lod;
  mesh.receiveShadow=true;mesh.castShadow=false;mesh.userData.whole=true; // it has its own levels of detail
  mesh.userData.largeWorldTerrain={key:desc.key,x:desc.x,z:desc.z,lod,step,cols,rows,topCount,solidTriangles};
  return mesh;
}

function meshFor(...args){const steps=meshSteps(...args);for(;;){const s=steps.next();if(s.done)return s.value;}}

export function createLargeWorld(world){
  const T=world.THREE;
  let active=null;
  function build(options={}){
    // The legacy rigid-body ground is a fixed local patch; do not silently
    // pretend it covers a 51km world. Character collision is analytic.
    if(world.physics)throw new Error('Large worlds currently use streamed terrain and the character controller; full-map rigid-body physics is not supported. Remove physics:true or use a small terrain.');
    const config=settings(options);
    const dirty=new Set();
    let edits, sampler=terrainSampler(config,(x,z)=>edits?.sample(x,z)??0);
    const regionOptions={...(options.regions??{})};
    // Do not disturb the current active terrain until the replacement spec
    // has been fully validated and the new deterministic sampler exists.
    active?.dispose();
    const {bounds:b,radius,budget}=config;
    const loaded=new Map();let desired=new Map(),center=null,generated=0,evicted=0,updates=0,lastBuilt=0,peakChunks=0,peakTriangles=0;
    let disposed=false,regions=null,foliage=null,lastRegionPosition=null;
    // Finished meshes that are not shown: made ahead of the way of the player, or passed a moment ago.
    const spares=new Map(),speed={x:0,z:0},seen={x:0,z:0,at:-Infinity};let soon=new Map(),next=null,job=null,prepared=0,used=0,workedAt=-Infinity;
    const spareId=(id,lod)=>id+'@'+lod;
    const discard=(id)=>{const m=spares.get(id);if(!m)return;spares.delete(id);m.geometry.dispose();evicted++;};
    function keep(id,mesh,lod){const k=spareId(id,lod);if(spares.has(k))discard(k);spares.set(k,mesh);if(spares.size>SPARES)discard(spares.keys().next().value);}
    function wantedAround(c){
      const out=new Map();
      for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++){
        const desc=chunkDescriptor(config,sampler,c.x+dx,c.z+dz,false);
        if(!desc)continue;
        const d=Math.max(Math.abs(dx),Math.abs(dz));
        out.set(desc.key,{desc,d,manhattan:Math.abs(dx)+Math.abs(dz),lod:d<=1?0:d===2?1:2});
      }
      return out;
    }
    /** Where the player will be soon, from the way made so far; only for what is shown, never for the game's rules. */
    function follow(p,now){
      const dt=(now-seen.at)/1000;
      if(dt<.1)return;
      const vx=(p.x-seen.x)/dt,vz=(p.z-seen.z)/dt,jump=dt>1||Math.hypot(p.x-seen.x,p.z-seen.z)>config.chunk;
      speed.x=jump?0:(speed.x+vx)/2;speed.z=jump?0:(speed.z+vz)/2;
      seen.x=p.x;seen.z=p.z;seen.at=now;
      const at=chunkFor(config,sampler,clamp(p.x+speed.x*AHEAD_S,b.minX,b.maxX),clamp(p.z+speed.z*AHEAD_S,b.minZ,b.maxZ));
      // at most one chunk on: what lies beyond is asked for when that one is reached
      const to=at&&center&&chunkDescriptor(config,sampler,center.x+clamp(at.x-center.x,-1,1),center.z+clamp(at.z-center.z,-1,1),false);
      const candidate=to&&to.key!==center.key?to:null;
      if(candidate?.key===next?.key)return;
      next=candidate;soon=next?wantedAround(next):new Map();
    }
    function show(q,mesh){
      const id=q.desc.key,old=loaded.get(id);
      // The old mesh stays until its replacement is ready, so there is never a hole where detail changes.
      if(old){old.mesh.removeFromParent();loaded.delete(id);if(dirty.has(id)){old.mesh.geometry.dispose();evicted++;}else keep(id,old.mesh,old.lod);}
      dirty.delete(id);
      root.add(mesh);loaded.set(id,{mesh,lod:q.lod});
    }
    /** A little work on what is not missing: other detail first, then what comes next. */
    function goOn(wrong,until){
      do{
        if(!job){
          const q=wrong.find(q=>loaded.get(q.desc.key)?.lod!==q.lod)??[...soon.values()].filter(q=>loaded.get(q.desc.key)?.lod!==q.lod&&!spares.has(spareId(q.desc.key,q.lod))).sort((a,b)=>a.d-b.d||a.manhattan-b.manhattan)[0];
          if(!q)return;
          job={q,steps:meshSteps(T,config,sampler,q.desc,q.lod,material,palette)};
        }
        const {done,value}=job.steps.next();
        if(!done)continue;
        const {q}=job;job=null;generated++;lastBuilt++;
        if(desired.get(q.desc.key)?.lod===q.lod)show(q,value);else{prepared++;keep(q.desc.key,value,q.lod);}
      }while(performance.now()<until&&lastBuilt<budget);
    }
    edits=createTerrainEdits(config,rect=>{
      sampler.invalidate();
      // Every prefetched mesh and partial mesh may contain stale terrain samples.
      for(const id of [...spares.keys()])discard(id); job=null;
      const m=config.detail*2;
      for(const [key,entry] of loaded){
        const v=entry.mesh.userData.largeWorldTerrain;
        const a=chunkDescriptor(config,sampler,v.x,v.z,false)?.bounds;
        if(a&&a.maxX+m>=rect.minX&&a.minX-m<=rect.maxX&&a.maxZ+m>=rect.minZ&&a.minZ-m<=rect.maxZ)dirty.add(key);
      }
      foliage?.invalidate?.({minX:rect.minX-m,minZ:rect.minZ-m,maxX:rect.maxX+m,maxZ:rect.maxZ+m});
    });
    const root=new T.Group();root.name='large-world terrain';
    const material=world.headless?null:config.blend?createTerrainBlend(world,{...config.blend,color:config.surfaceTint}):config.surface&&world.surfaces?.scan?world.surfaces.scan(config.surface,{meters:64,color:config.surfaceTint,vertexColors:true,fallbackColor:0xffffff}):new T.MeshStandardMaterial({vertexColors:true,roughness:.92,metalness:0});
    if(material)material.name='large-world terrain'+(config.surface?' · '+config.surface:'');
    const palette=world.headless?null:config.appearance==='meadow'?{
      dry:new T.Color(0xa6a86c),grass:new T.Color(0x79aa5b),dark:new T.Color(0x52794a),rock:new T.Color(0x858a79),
    }:{dry:new T.Color(0x99865f),grass:new T.Color(0x687650),dark:new T.Color(0x3b5542),rock:new T.Color(0x777a6c)};
    const previousGround=world.ground(sampler.heightAt);
    let handle;
    const removeEntry=(id,entry)=>{
      entry.mesh.removeFromParent();entry.mesh.geometry.dispose();
      loaded.delete(id);dirty.delete(id);evicted++;
    };
    const totalTriangles=()=>[...loaded.values()].reduce((n,e)=>n+e.mesh.geometry.index.count/3,0);
    function relocate(position){
      const c=position??world.me.pos;
      if(!c||!Number.isFinite(Array.isArray(c)?c[0]:c.x)||!Number.isFinite(Array.isArray(c)?c[1]:c.z))return null;
      const x=clamp(Array.isArray(c)?c[0]:c.x,b.minX,b.maxX),z=clamp(Array.isArray(c)?c[1]:c.z,b.minZ,b.maxZ);
      return chunkFor(config,sampler,x,z);
    }
    function regionPoint(position){
      const c=position??world.me.pos;
      const x=Array.isArray(c)?c[0]:c?.x,z=Array.isArray(c)?c[1]:c?.z;
      if(!Number.isFinite(x)||!Number.isFinite(z))return null;
      return {x:clamp(x,b.minX,b.maxX),z:clamp(z,b.minZ,b.maxZ)};
    }
    function updateRegions(position){
      if(!regions)return;
      const p=regionPoint(position);
      if(!p)return;
      regions.update(p,next&&{x:p.x+speed.x*AHEAD_S/2,z:p.z+speed.z*AHEAD_S/2});lastRegionPosition=p;
    }
    // Explicit first-frame/teleport preflight. A game can register collidable
    // region props in setup or externally move a player between game steps.
    // Prime their urgent neighborhood before integrating movement, without
    // generating terrain geometry or doubling normal visual update work.
    function prepare(position=world.me.pos){
      if(disposed||!regions)return;
      const p=regionPoint(position);
      if(!p)return;
      if(typeof regions.prepare==='function'){regions.prepare(p);return;}
      const moved=!lastRegionPosition||Math.hypot(p.x-lastRegionPosition.x,p.z-lastRegionPosition.z)>Math.min(32,config.chunk*.25);
      if(moved)updateRegions(p);
    }
    function update(position=world.me.pos){
      if(disposed)return;
      lastBuilt=0;updates++;
      const to=relocate(position);
      if(!to)return;
      if(to.key!==center?.key){
        const far=!center||Math.max(Math.abs(to.x-center.x),Math.abs(to.z-center.z))>1;
        center=to;
        // Entire active mesh set is bounded by the same 9x9 maximum even
        // when teleporting across the map: no accumulated region allocations.
        desired=wantedAround(center);
        if(far){next=null;soon=new Map();for(const id of [...spares.keys()])discard(id);}
        for(const [id,entry] of loaded)if(!desired.has(id)){
          if(far||dirty.has(id)){removeEntry(id,entry);continue;}
          entry.mesh.removeFromParent();loaded.delete(id);keep(id,entry.mesh,entry.lod);
        }
      }
      // Region colliders are driven by deterministic terrain, not by any
      // particular visual chunk becoming available. Run in headless too.
      updateRegions(position);
      if(world.headless)return;
      const started=performance.now(),p=regionPoint(position);
      if(p)follow(p,started);
      if(job){const {q}=job;if(desired.get(q.desc.key)?.lod!==q.lod&&soon.get(q.desc.key)?.lod!==q.lod)job=null;}
      const e=world.camera?.matrixWorld?.elements,half=config.chunk*.75;
      // Behind the camera counts as further away; what is next to the player always comes first.
      const order=q=>q.d<=1||!e||!p?q.d:q.d+(((q.desc.bounds.minX+q.desc.bounds.maxX)/2-p.x)*-e[8]+((q.desc.bounds.minZ+q.desc.bounds.maxZ)/2-p.z)*-e[10]<-half?radius:0);
      const queue=[...desired.values()].filter(q=>loaded.get(q.desc.key)?.lod!==q.lod||dirty.has(q.desc.key)).map(q=>({...q,o:order(q)}))
        .sort((a,b)=>a.o-b.o||a.manhattan-b.manhattan||a.desc.z-b.desc.z||a.desc.x-b.desc.x);
      let swaps=0;const open=[];
      for(const q of queue){
        const id=spareId(q.desc.key,q.lod),mesh=spares.get(id),missing=!loaded.has(q.desc.key);
        if(mesh&&(missing||swaps<SWAPS)){spares.delete(id);if(!missing)swaps++;used++;show(q,mesh);}
        else if(!mesh)open.push(q);
      }
      const gaps=open.filter(q=>!loaded.has(q.desc.key)||dirty.has(q.desc.key));
      for(const q of gaps.slice(0,budget)){
        // Never start a second expensive chunk once this visual update has
        // already used its soft CPU allowance. Residency is visual only.
        if(lastBuilt&&performance.now()-started>8)break;
        const mesh=meshFor(T,config,sampler,q.desc,q.lod,material,palette);
        show(q,mesh);generated++;lastBuilt++;
      }
      // A synchronous gap fill or cached promotion may have finished the same
      // chunk/LOD as an unfinished predictive job. Never build/cache it twice.
      if(job){const {q}=job,k=q.desc.key;if((loaded.get(k)?.lod===q.lod&&!dirty.has(k))||spares.has(spareId(k,q.lod)))job=null;}
      // Several game steps may run in one frame; only the first of them does this work.
      if(!gaps.length&&started-workedAt>4){goOn(open,started+SLICE_MS);workedAt=performance.now();}
      foliage?.update(position);
      peakChunks=Math.max(peakChunks,loaded.size);peakTriangles=Math.max(peakTriangles,totalTriangles());
    }
    function stats(){
      const terrainChunks=loaded.size;
      const lods=[0,0,0]; let vertices=0;
      for(const e of loaded.values()){lods[e.lod]++;vertices+=e.mesh.geometry.attributes.position.count;}
      return Object.freeze({active:!disposed,center:center?Object.freeze({x:center.x,z:center.z,key:center.key}):null,
        terrainChunks,chunks:terrainChunks,desired:desired.size,pending:world.headless||disposed?0:[...desired.values()].filter(q=>loaded.get(q.desc.key)?.lod!==q.lod||dirty.has(q.desc.key)).length,
        triangles:totalTriangles(),vertices,drawCalls:terrainChunks,lods:Object.freeze(lods),generated,evicted,updates,lastBuilt,
        peakChunks,peakTriangles,spares:spares.size,maxSpares:SPARES,prepared,sparesUsed:used,ahead:next?.key??null,maxChunks:(radius*2+1)**2,maxChunksPerUpdate:budget,
        ...(config.blend?{terrainBlend:material?.userData.terrainBlendStatus??'headless'}:{}),
        ...(foliage?{vegetation:foliage.stats()}:{}),areaSquareMiles:b.areaSquareMiles,viewDistanceMeters:radius*config.chunk});
    }
    function dispose(){
      if(disposed)return;
      disposed=true;
      if(active===handle)active=null;
      if(world.horizon?.root===root)world.horizon=null;
      regions?.dispose();regions=null;
      foliage?.dispose();
      for(const [id,entry] of loaded)removeEntry(id,entry);
      for(const id of [...spares.keys()])discard(id);
      job=null;soon.clear();desired.clear();dirty.clear();material?.dispose();
      if(root.parent)world.remove(root);
      world.ground(typeof previousGround==='function'?previousGround:0);
    }
    handle=Object.freeze({bounds:b,seed:config.seed,chunkMeters:config.chunk,detailStep:config.detail,viewRings:radius,root,
      contains:sampler.contains,heightAt:sampler.heightAt,
      edits:Object.freeze({sculpt:o=>{if(disposed)throw new Error('Large-world terrain is disposed');return edits.sculpt(o);},
        dig:o=>{if(disposed)throw new Error('Large-world terrain is disposed');return edits.sculpt({...o,depth:-Math.abs(o?.depth)});},
        snapshot:edits.snapshot,restore:o=>{if(disposed)throw new Error('Large-world terrain is disposed');return edits.restore(o);},
        clear:()=>{if(disposed)throw new Error('Large-world terrain is disposed');edits.clear();},stats:edits.stats}),
      chunkAt:(x,z)=>chunkFor(config,sampler,x,z),describeChunk:(cx,cz)=>chunkDescriptor(config,sampler,cx,cz),
      get regions(){
        if(disposed)throw new Error('Large-world terrain is disposed');
        if(!regions)regions=createLargeWorldRegions(world,handle,regionOptions);
        return regions;
      },
      get vegetation(){return foliage;},prepare,update,stats,dispose});
    active=handle;
    try{
      if(config.vegetation){foliage=createStreamedVegetation(world,handle,sampler,config.vegetation,(x,z)=>{const chunk=chunkFor(config,sampler,x,z);return !!chunk&&!dirty.has(chunk.key)&&loaded.get(chunk.key)?.lod===0;});if(!world.headless)root.add(foliage.root);}
      if(!world.headless){world.add(root);root.addEventListener('removed',()=>dispose());}
      update();
      // drawn by the WebGPU renderer only; without it the land ends where the chunks do, as before
      if(config.horizon&&!world.headless)world.horizon={root,bounds:b,seed:config.seed,relief:config.relief,baseHeight:config.baseHeight,origin:sampler.origin,palette,reach:config.horizon,
        near:()=>{ // where the chunks are, a little smaller
          if(!center)return null;
          const c=config.chunk,m=8;let r=radius;
          for(const [key,{desc}] of desired)if(!loaded.has(key))r=Math.min(r,Math.max(Math.abs(desc.x-center.x),Math.abs(desc.z-center.z))-1);
          return r<0?null:[b.minX+(center.x-r)*c+m,b.minZ+(center.z-r)*c+m,b.minX+(center.x+r+1)*c-m,b.minZ+(center.z+r+1)*c-m];
        }};
      return handle;
    }catch(error){dispose();throw error;}
  }
  function constrain(pos,vel,margin=.4){
    if(!active||!pos||!Number.isFinite(pos.x)||!Number.isFinite(pos.z))return false;
    const b=active.bounds,m=clamp(Number.isFinite(margin)?margin:0,0,Math.min(b.width,b.height)/2);
    const x=clamp(pos.x,b.minX+m,b.maxX-m),z=clamp(pos.z,b.minZ+m,b.maxZ-m);
    const changed=x!==pos.x||z!==pos.z;
    if(vel){if(x!==pos.x&&Math.sign(vel.x)===Math.sign(pos.x-x))vel.x=0;
      if(z!==pos.z&&Math.sign(vel.z)===Math.sign(pos.z-z))vel.z=0;}
    pos.x=x;pos.z=z;return changed;
  }
  // The same terrain extent and collision on both backends. Native GPU uses
  // the engine's matching material contract until the legacy custom terrain,
  // atmosphere and contact shading extensions are ported to node materials.
  function openField(){
    const base={areaSquareMiles:1000,seed:1337,relief:0,baseHeight:0,appearance:'meadow',chunkMeters:256,detailStep:8,viewRings:2,chunksPerUpdate:2};
    const gpu=world.renderer?.isWebGPURenderer===true;
    const foliage={vegetation:{rings:2,density:56,cellsPerUpdate:2}};
    const terrain=build(gpu?{...base,...foliage}:{...base,terrainBlend:{distance:120},surfaceTint:0xc2e0ae,...foliage});
    if(gpu){
      world.kit.sky({top:0x509bce,bottom:0xd8ead0,sun:0xffe0af,clouds:14});
      world.graphics.configure({preserveArt:true});
    }else{
      world.atmospherics.configure({sunElevation:38,sunAzimuth:38,turbidity:2.1,cloudCover:.3,wind:.016,fogDensity:.0025,fogHeight:37,fogColor:0xbcd0d0});
      world.lighting.configure({preset:'daylight',direction:[.485,.616,.621],intensity:2.7,ambient:.3,indirect:.85,distance:100,softness:2});
      world.graphics.configure({preserveArt:true,ambientOcclusion:true,occlusionRadius:.65,occlusionStrength:.5});
    }
    world.anim.configureLocomotion({enabled:true,footIK:true,motionMatch:true});
    return terrain;
  }
  return Object.freeze({build,openField,remove:()=>active?.dispose(),dispose:()=>active?.dispose(),prepare:position=>active?.prepare(position),update:position=>active?.update(position),
    constrain,get current(){return active;}});
}
