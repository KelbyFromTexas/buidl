// Sparse, deterministic *local scenery* for large-world terrain. Physics and
// network/saved game authority remain game-owned; no per-chunk messages or I/O.
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const CHUNK = /^\d{1,5}:\d{1,5}$/;
const GENERATED = /^g:([A-Za-z0-9_-]{1,40})@(\d{1,5}):(\d{1,5}):(\d{1,2})$/;
const KINDS = new Set(['tree','rock','box','marker','curated']);
const MAX_AUTHORED=512, MAX_AUTHORED_CHUNK=24, MAX_RULES=8, MAX_SCATTER=24;
const MAX_DELTA_REGIONS=24, MAX_DELTAS=64, MAX_SNAPSHOT_BYTES=4096;
const MAX_COLLIDERS=64, MAX_CURATED=8, MAX_RINGS=2, MAX_PROP_RADIUS=Math.hypot(20,20);
const own=(v,k)=>Object.hasOwn(v,k);
const number=(v,d)=>Number.isFinite(v)?v:d;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const compare=(a,b)=>a<b?-1:a>b?1:0;
const encoder=new TextEncoder();
const validObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const DEFAULTS={
  tree:{size:[3,7,3],color:0x445944},
  rock:{size:[1.5,1.1,1.2],color:0x78756c},
  box:{size:[2,1.5,2],color:0x6b736e},
  marker:{size:[1.4,8,1.4],color:0xf5ac47},
  curated:{size:[1,1,1],color:0x727c76},
};
const sizeOf=(raw,kind)=> {
  if(raw===undefined)return [...DEFAULTS[kind].size];
  if(!Array.isArray(raw)||raw.length!==3||raw.some(v=>!Number.isFinite(v)||v<.05||v>40))throw new RangeError('Region prop size must be 0.05–40 metres on each axis');
  return raw.map(v=>Math.round(v*1000)/1000);
};
function hash(text,seed) {
  let h=(2166136261^(seed>>>0))>>>0;
  for(let i=0;i<text.length;i++)h=Math.imul(h^text.charCodeAt(i),16777619);
  h^=h>>>16;h=Math.imul(h,0x7feb352d);h^=h>>>15;h=Math.imul(h,0x846ca68b);return (h^h>>>16)>>>0;
}
function random(seed) {
  let s=seed>>>0;
  return () => {
    s=(s+0x6d2b79f5)>>>0;
    let t=s;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);
    return ((t^t>>>14)>>>0)/4294967296;
  };
}
function point(center) {
  const x=Array.isArray(center)?center[0]:center?.x,z=Array.isArray(center)?center[1]:center?.z;
  if(!Number.isFinite(x)||!Number.isFinite(z))throw new RangeError('Region center needs finite x and z');
  return {x,z};
}
function deltaPatch(raw) {
  if(!validObject(raw)||Object.keys(raw).some(k=>!['removed','activated','value'].includes(k)))throw new TypeError('Invalid region state patch');
  const out={};
  for(const k of ['removed','activated'])if(own(raw,k)){if(typeof raw[k]!=='boolean')throw new TypeError(k+' must be boolean');out[k]=raw[k];}
  if(own(raw,'value')){
    const v=raw.value;
    if(v!==null&&typeof v!=='boolean'&&!(typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e9)&&!(typeof v==='string'&&v.length<=48))throw new TypeError('Region state value must be null, a bounded number, boolean or short string');
    out.value=v;
  }
  return out;
}
const compact=state=>Object.fromEntries(Object.entries(state).filter(([k,v])=>k==='value'?v!==null:v===true));

/**
 * terrain is a handle with finite bounds, chunkAt, describeChunk and heightAt.
 * The library never allocates the whole map or sends region state to other players.
 */
export function createLargeWorldRegions(world,terrain,options={}) {
  const T=world.THREE;
  if(!terrain?.bounds||typeof terrain.chunkAt!=='function'||typeof terrain.describeChunk!=='function'||typeof terrain.heightAt!=='function')throw new TypeError('A large-world terrain handle is required');
  const seed=(number(options.seed,number(terrain.seed,1337))|0)>>>0;
  const rings=clamp(Math.floor(number(options.rings,2)),1,MAX_RINGS);
  const loadsPerUpdate=clamp(Math.floor(number(options.chunksPerUpdate,2)),1,4);
  const maxCurated=clamp(Math.floor(number(options.maxCurated,MAX_CURATED)),0,MAX_CURATED);
  // Meter bounds are stable across reload/restore and part of save identity.
  const metricBounds=['minX','maxX','minZ','maxZ'].map(k=>terrain.bounds[k]);
  if(metricBounds.some(v=>!Number.isFinite(v)))throw new TypeError('Invalid region world bounds');
  const identity=JSON.stringify([...metricBounds,number(terrain.chunkMeters,number(options.chunkMeters,256))]);
  const authored=new Map(),authoredChunks=new Map(),scatterRules=new Map(),loaded=new Map();
  const dirty=new Set(); let scatterDirty=false;
  let deltas=new Map(),lastCenter=null,lastChunk=null,disposed=false,pendingChunks=0;
  const modelCatalog=new Map((world.curated?.list?.()??[]).filter(a=>a.kind==='model').map(a=>[a.id,a]));
  const templates=new Map(),mat=new T.MeshStandardMaterial({roughness:.87,metalness:.04});
  const invisible=new T.MeshBasicMaterial({visible:false});
  const solidGeometry=new T.BoxGeometry(1,1,1);
  const colliderMeshes=new Map(),curated=new Map();
  const root=new T.Group();root.name='large-world:regions';world.add(root);
  const scratch=new T.Object3D(),tint=new T.Color();
  let built=0,unloaded=0,failedCurated=0;

  function chunkAt(x,z){
    if(typeof terrain.contains==='function'&&!terrain.contains(x,z))return null;
    const c=terrain.chunkAt(x,z);
    if(!c||!Number.isInteger(c.x)||!Number.isInteger(c.z)||!CHUNK.test(c.key))return null;
    return c;
  }
  function describe(cx,cz){
    if(!Number.isInteger(cx)||!Number.isInteger(cz)||cx<0||cz<0)return null;
    try{
      const c=terrain.describeChunk(cx,cz);
      const b=c?.bounds;
      if(!c||!b||!CHUNK.test(c.key)||[b.minX,b.maxX,b.minZ,b.maxZ].some(v=>!Number.isFinite(v))||b.maxX<=b.minX||b.maxZ<=b.minZ)return null;
      return c;
    }catch{return null;}
  }
  function assertLive(){if(disposed)throw new Error('Regional scenery disposed');}
  function props(raw){
    if(!validObject(raw)||typeof raw.id!=='string'||!ID.test(raw.id)||!KINDS.has(raw.kind))throw new TypeError('Invalid regional prop/rule ID or kind');
    const kind=raw.kind;
    const asset=raw.asset;
    if(kind==='curated'&&!modelCatalog.has(asset))throw new TypeError('Unknown curated model ID');
    if(kind!=='curated'&&asset!==undefined)throw new TypeError('Only curated scenery may use an asset ID');
    // For curated defaults match declared native model dimensions; explicit size
    // remains the authored proxy/fallback box and height controls the real GLB.
    const size=raw.size===undefined&&kind==='curated'?[...modelCatalog.get(asset).dimensions]:sizeOf(raw.size,kind);
    const color=raw.color===undefined?DEFAULTS[kind].color:raw.color;
    if(!Number.isInteger(color)||color<0||color>0xffffff)throw new RangeError('Regional color must be RGB hex');
    return {kind,size,color,solid:raw.solid===true,persistent:raw.persistent===true,...(asset?{asset}:{}),rot:number(raw.rot,0)%(Math.PI*2)};
  }
  function register(raw){
    assertLive();const spec=props(raw);
    if(authored.has(raw.id)||authored.size>=MAX_AUTHORED)throw new RangeError('Duplicate or too many authored regional props');
    const {x,z}=point(raw.at);
    const c=chunkAt(x,z);
    if(!c)throw new RangeError('Regional prop outside world');
    let entries=authoredChunks.get(c.key);
    if(!entries)authoredChunks.set(c.key,(entries=[]));
    if(entries.length>=MAX_AUTHORED_CHUNK)throw new RangeError('Too many authored props in one region');
    const record={...spec,id:raw.id,chunk:c.key,x,z,yOffset:clamp(number(raw.yOffset,0),-20,80)};
    entries.push(record);authored.set(raw.id,record);dirty.add(c.key);
    return record.id;
  }
  function scatter(raw){
    assertLive();const spec=props(raw);
    if(scatterRules.has(raw.id)||scatterRules.size>=MAX_RULES)throw new RangeError('Duplicate or too many region scatter rules');
    if(!Number.isInteger(raw.count)||raw.count<1||raw.count>MAX_SCATTER)throw new RangeError('Scatter count must be 1–24 per chunk');
    if(Array.from(scatterRules.values()).reduce((n,r)=>n+r.count,0)+raw.count>MAX_SCATTER)throw new RangeError('Total scatter count exceeds 24 per region');
    const scale=raw.scale??[.8,1.2];
    if(!Array.isArray(scale)||scale.length!==2||scale.some(v=>!Number.isFinite(v)||v<.2||v>4)||scale[1]<scale[0]||spec.size.some(v=>v*scale[1]>40))throw new RangeError('Invalid scatter scale');
    const biomes=raw.biomes;
    if(biomes!==undefined&&(!Array.isArray(biomes)||biomes.length>12||biomes.some(v=>typeof v!=='string'||v.length>32)))throw new TypeError('Invalid scatter biome filter');
    scatterRules.set(raw.id,{...spec,id:raw.id,count:raw.count,scale:[...scale],biomes:biomes?[...new Set(biomes)]:null});
    scatterDirty=true;
    return raw.id;
  }
  function generated(rule,c) {
    if(rule.biomes&& !rule.biomes.includes(c.biome))return [];
    const b=c.bounds,rand=random(hash(rule.id+'@'+c.key,seed)),grid=Math.ceil(Math.sqrt(rule.count)),out=[];
    for(let i=0;i<rule.count;i++){
      const u=(i%grid+.15+.7*rand())/grid,v=(Math.floor(i/grid)+.15+.7*rand())/grid;
      const scale=rule.scale[0]+(rule.scale[1]-rule.scale[0])*rand(),rot=rand()*Math.PI*2;
      out.push({...rule,id:'g:'+rule.id+'@'+c.key+':'+i,chunk:c.key,
        x:b.minX+(b.maxX-b.minX)*u,z:b.minZ+(b.maxZ-b.minZ)*v,size:rule.size.map(n=>n*scale),rot,yOffset:0});
    }
    return out;
  }
  function records(c) {
    const out=[...(authoredChunks.get(c.key)??[])];
    for(const rule of scatterRules.values())out.push(...generated(rule,c));
    return out.sort((a,b)=>compare(a.id,b.id));
  }
  function findRecord(id) {
    if(typeof id!=='string')return null;
    const authoredProp=authored.get(id);if(authoredProp)return authoredProp;
    const g=GENERATED.exec(id);
    if(!g)return null;
    const rule=scatterRules.get(g[1]),c=describe(Number(g[2]),Number(g[3]));
    if(!rule||!c)return null;
    return generated(rule,c)[+g[4]]??null;
  }
  function state(id) {
    const r=findRecord(id);
    if(!r)return null;
    return {...(deltas.get(r.chunk)?.get(r.id)??{})};
  }
  function cloneDeltas(from=deltas){return new Map([...from].map(([key,entries])=>[key,new Map([...entries].map(([id,s])=>[id,{...s}]))]));}
  function serialize(data=deltas){
    return {version:1,seed,bounds:identity,regions:[...data].sort(([a],[b])=>compare(a,b)).map(([key,entries])=>[key,[...entries].sort(([a],[b])=>compare(a,b)).map(([id,s])=>[id,{...s}])])};
  }
  function checkSnapshot(data){
    if(data.size>MAX_DELTA_REGIONS||[...data.values()].reduce((n,e)=>n+e.size,0)>MAX_DELTAS||encoder.encode(JSON.stringify(serialize(data))).length>MAX_SNAPSHOT_BYTES)
      throw new RangeError('Regional save delta limit reached; compact state or use your own authoritative save storage');
  }
  function patch(id,raw) {
    assertLive();const r=findRecord(id);
    if(!r?.persistent)throw new Error('This region prop was not registered as persistent');
    const next=cloneDeltas();
    const prev=next.get(r.chunk)?.get(r.id)??{};
    const merged=compact({...prev,...deltaPatch(raw)});
    let group=next.get(r.chunk);
    if(Object.keys(merged).length){if(!group)next.set(r.chunk,(group=new Map()));group.set(r.id,merged);}
    else if(group){group.delete(r.id);if(!group.size)next.delete(r.chunk);}
    checkSnapshot(next);deltas=next;
    if((prev.removed===true)!==(merged.removed===true)){dirty.add(r.chunk);if(lastCenter)update(lastCenter);}
    return {...merged};
  }
  function restore(snapshot) {
    assertLive();
    if(!validObject(snapshot)||snapshot.version!==1||snapshot.seed!==seed||snapshot.bounds!==identity||!Array.isArray(snapshot.regions)||snapshot.regions.length>MAX_DELTA_REGIONS)
      throw new TypeError('Regional save does not match this world');
    const next=new Map();
    for(const region of snapshot.regions){
      if(!Array.isArray(region)||region.length!==2||typeof region[0]!=='string'||!CHUNK.test(region[0])||next.has(region[0])||!Array.isArray(region[1])||region[1].length>MAX_DELTAS)throw new TypeError('Invalid regional save');
      const group=new Map();
      for(const item of region[1]){
        if(!Array.isArray(item)||item.length!==2||typeof item[0]!=='string'||group.has(item[0]))throw new TypeError('Invalid regional save entry');
        const r=findRecord(item[0]);if(!r?.persistent||r.chunk!==region[0]||r.id!==item[0])throw new TypeError('Unknown persistent prop in regional save');
        const s=compact(deltaPatch(item[1]));
        if(Object.keys(s).length)group.set(r.id,s);
      }
      if(group.size)next.set(region[0],group);
    }
    checkSnapshot(next);
    for(const key of new Set([...deltas.keys(),...next.keys()]))dirty.add(key);
    deltas=next;if(lastCenter)update(lastCenter);
  }

  function geom(type,near){
    const key=type+':'+near;let g=templates.get(key);if(g)return g;
    if(type==='crown')g=new T.ConeGeometry(.5,1,near?10:5);
    else if(type==='trunk'||type==='drum')g=new T.CylinderGeometry(.5,.5,1,near?10:6);
    else if(type==='rock')g=new T.IcosahedronGeometry(.5,near?1:0);
    else if(type==='lamp')g=new T.SphereGeometry(.5,near?10:5,near?8:4);
    else g=new T.BoxGeometry(1,1,1);
    templates.set(key,g);return g;
  }
  function populateChunk(c,near){
    const group=new T.Group();group.name='region:'+c.key;group.position.set(c.bounds.minX,0,c.bounds.minZ);root.add(group);
    const region={chunk:c,near,group,props:[],batches:[],hidden:new Map()};
    const batches=new Map();
    function batch(type,record,centerY,size,color) {
      let list=batches.get(type);if(!list)batches.set(type,(list=[]));
      list.push({record,centerY,size,color});
    }
    for(const r of records(c)){
      if(deltas.get(c.key)?.get(r.id)?.removed)continue;
      const height=terrain.heightAt(r.x,r.z);
      if(!Number.isFinite(height))continue;
      const item={...r,y:height+r.yOffset,region};
      region.props.push(item);
      const [w,h,d]=item.size;
      if(item.kind==='tree'){
        batch('trunk',item,.3*h,[w*.16,h*.6,d*.16],0x79624d);
        batch('crown',item,h*.64,[w,h*.72,d],item.color);
      }else if(item.kind==='marker'){
        batch('box',item,.43*h,[w*.55,h*.86,d*.55],item.color);
        batch('lamp',item,.86*h,[w,h*.14,d],0xffd89a);
      }else{
        const type=item.kind==='rock'?'rock':item.kind==='curated'&&item.asset==='barrel-03'?'drum':'box';
        batch(type,item,h*.5,item.size,item.color);
      }
    }
    if(!world.headless)for(const [type,items] of batches){
      const mesh=new T.InstancedMesh(geom(type,near),mat,items.length);
      mesh.name='region-props:'+type;mesh.castShadow=near;mesh.receiveShadow=true;
      for(let i=0;i<items.length;i++){
        const item=items[i],r=item.record;
        scratch.position.set(r.x-c.bounds.minX,r.y+item.centerY,r.z-c.bounds.minZ);
        scratch.rotation.set(0,r.rot,0);scratch.scale.set(...item.size);scratch.updateMatrix();
        mesh.setMatrixAt(i,scratch.matrix);mesh.setColorAt(i,tint.set(item.color));
        if(r.kind==='curated')region.hidden.set(r.id,{mesh,index:i,matrix:scratch.matrix.clone()});
      }
      mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
      mesh.computeBoundingSphere();group.add(mesh);region.batches.push(mesh);
    }
    loaded.set(c.key,region);built++;
    return region;
  }
  function releaseCurated(id){
    const value=curated.get(id);if(!value)return;
    curated.delete(id);
    const {region,model}=value;
    world.curated?.release?.(model);
    const fallback=region.hidden.get(id);if(fallback){fallback.mesh.setMatrixAt(fallback.index,fallback.matrix);fallback.mesh.instanceMatrix.needsUpdate=true;}
  }
  function releaseCollider(id){
    const mesh=colliderMeshes.get(id);if(!mesh)return;
    colliderMeshes.delete(id);world.removeSolid(mesh);mesh.removeFromParent();
  }
  function unload(key){
    const region=loaded.get(key);if(!region)return;
    loaded.delete(key);
    for(const r of region.props){releaseCurated(r.id);releaseCollider(r.id);}
    for(const mesh of region.batches){mesh.removeFromParent();mesh.dispose();}
    region.group.removeFromParent();unloaded++;
  }
  function syncLocal(center,physicsRadius,visualRadius) {
    const nearby=[];
    for(const region of loaded.values())for(const r of region.props){
      const d2=(r.x-center.x)**2+(r.z-center.z)**2;
      if(d2<=Math.max(physicsRadius+MAX_PROP_RADIUS,visualRadius)**2)nearby.push({r,d2});
    }
    nearby.sort((a,b)=>a.d2-b.d2||compare(a.r.id,b.r.id));
    const collisionWanted=nearby.filter(({r,d2})=>r.solid&&d2<=(physicsRadius+Math.hypot(r.size[0],r.size[2])*.5)**2).slice(0,MAX_COLLIDERS).map(({r})=>r);
    const modelWanted=world.headless?[]:nearby.filter(({r,d2})=>r.kind==='curated'&&d2<=visualRadius**2).slice(0,maxCurated).map(({r})=>r);
    const cIds=new Set(collisionWanted.map(r=>r.id)),mIds=new Set(modelWanted.map(r=>r.id));
    for(const id of colliderMeshes.keys())if(!cIds.has(id))releaseCollider(id);
    for(const id of curated.keys())if(!mIds.has(id))releaseCurated(id);
    for(const r of collisionWanted)if(!colliderMeshes.has(r.id)){
      const mesh=new T.Mesh(solidGeometry,invisible);mesh.visible=false;mesh.name='region-solid:'+r.id;
      mesh.position.set(r.x,r.y+r.size[1]*.5,r.z);mesh.rotation.y=r.rot;mesh.scale.set(...r.size);
      root.add(mesh);world.addSolid(mesh);colliderMeshes.set(r.id,mesh);
    }
    for(const r of modelWanted)if(!curated.has(r.id)){
      try{
        const token={},entry={region:r.region,model:null,token};curated.set(r.id,entry);
        const model=world.curated.model(r.asset,{at:[r.x,r.z],y:r.y,height:r.size[1],rot:r.rot,solid:false,add:false,onLoad(){
          if(curated.get(r.id)?.token!==token||disposed)return;
          const fallback=r.region.hidden.get(r.id);
          if(fallback){scratch.position.set(r.x-r.region.chunk.bounds.minX,r.y,r.z-r.region.chunk.bounds.minZ);scratch.rotation.set(0,0,0);scratch.scale.set(0,0,0);scratch.updateMatrix();fallback.mesh.setMatrixAt(fallback.index,scratch.matrix);fallback.mesh.instanceMatrix.needsUpdate=true;}
        }});
        entry.model=model;root.add(model);
      }catch{curated.delete(r.id);failedCurated++;} // fallback remains visible, e.g. when the shared curated instance budget is exhausted
    }
  }
  /** `ahead`: where the player is going. It changes only which far chunk is filled first. */
  function update(where=world.me.pos,ahead=null) {
    assertLive();const center=point(where),at=chunkAt(center.x,center.z);
    if(!at){for(const key of [...loaded.keys()])unload(key);lastCenter=center;lastChunk=null;pendingChunks=0;return stats();}
    const moved=!lastCenter||(center.x-lastCenter.x)**2+(center.z-lastCenter.z)**2>16;
    const invalidated=scatterDirty||[...loaded.keys()].some(key=>dirty.has(key));
    if(!moved&&!invalidated&&!pendingChunks&&lastChunk===at.key)return stats();
    const c=describe(at.x,at.z);if(!c)return stats();
    // At most a 3x3 urgent collision neighborhood regardless of visual ring.
    const chunkWidth=number(terrain.chunkMeters,Math.max(c.bounds.maxX-c.bounds.minX,c.bounds.maxZ-c.bounds.minZ));
    const radius=clamp(number(options.physicsRadius,96),8,Math.max(8,chunkWidth*.45));
    const modelRadius=Math.max(radius,clamp(number(options.curatedRadius,110),8,chunkWidth));
    const desired=[];
    for(let dz=-rings;dz<=rings;dz++)for(let dx=-rings;dx<=rings;dx++){
      const d=describe(at.x+dx,at.z+dz);if(!d)continue;
      const b=d.bounds,sooner=ahead?Math.hypot((b.minX+b.maxX)/2-ahead.x,(b.minZ+b.maxZ)/2-ahead.z):0,ex=Math.max(b.minX-center.x,0,center.x-b.maxX),ez=Math.max(b.minZ-center.z,0,center.z-b.maxZ),distance=ex*ex+ez*ez;
      desired.push({d,near:Math.max(Math.abs(dx),Math.abs(dz))<=1,urgent:distance<=(radius+MAX_PROP_RADIUS)**2,distance,sooner});
    }
    desired.sort((a,b)=>Number(b.urgent)-Number(a.urgent)||a.sooner-b.sooner||a.distance-b.distance||compare(a.d.key,b.d.key));
    const wanted=new Set(desired.map(({d})=>d.key));let changed=false;
    for(const [key,region] of [...loaded]){
      const next=desired.find(x=>x.d.key===key);
      if(!wanted.has(key)||scatterDirty||dirty.has(key)||next.near!==region.near){unload(key);changed=true;}
    }
    let budget=loadsPerUpdate;
    for(const {d,near,urgent} of desired)if(!loaded.has(d.key)&&(urgent||budget>0)){
      populateChunk(d,near);dirty.delete(d.key);changed=true;
      if(!urgent)budget--;
    }
    scatterDirty=false;
    pendingChunks=desired.length-loaded.size;
    if(changed||moved||lastChunk!==at.key){syncLocal(center,radius,modelRadius);lastCenter=center;lastChunk=at.key;}
    return stats();
  }
  function stats(){
    const total=[...loaded.values()];
    const modelStatuses=[...curated.values()].map(e=>e.model?.userData?.curatedStatus);
    return {activeChunks:total.length,maxChunks:(2*rings+1)**2,activeProps:total.reduce((n,c)=>n+c.props.length,0),
      colliders:colliderMeshes.size,curated:curated.size,curatedReady:modelStatuses.filter(s=>s==='ready').length,curatedFailed:modelStatuses.filter(s=>s==='failed').length,curatedFailures:failedCurated,batches:total.reduce((n,c)=>n+c.batches.length,0),
      authored:authored.size,scatterRules:scatterRules.size,deltaRegions:deltas.size,deltaCount:[...deltas.values()].reduce((n,c)=>n+c.size,0),
      saveBytes:encoder.encode(JSON.stringify(serialize())).length,built,unloaded};
  }
  return Object.freeze({
    register,scatter,update,patch,state,snapshot:()=>serialize(),restore,stats,
    // Deterministic descriptions are safe to inspect without loading a mesh.
    describe(cx,cz){const c=describe(cx,cz);return c?records(c).map(r=>({id:r.id,kind:r.kind,at:[r.x,r.z],size:[...r.size],asset:r.asset,solid:r.solid,persistent:r.persistent,removed:!!deltas.get(c.key)?.get(r.id)?.removed})):[];},
    dispose(){
      if(disposed)return;disposed=true;
      for(const key of [...loaded.keys()])unload(key);
      for(const id of [...colliderMeshes.keys()])releaseCollider(id);for(const id of [...curated.keys()])releaseCurated(id);
      for(const g of templates.values())g.dispose();templates.clear();mat.dispose();solidGeometry.dispose();invisible.dispose();
      root.removeFromParent();authored.clear();authoredChunks.clear();scatterRules.clear();deltas.clear();dirty.clear();
    },
  });
}
