// Sparse deterministic height edits on the terrain's canonical lattice. All
// mutation is explicit; callers own network authority and snapshot persistence.
const CAP=16384, MAX_DELTA=64;
const key=(x,z)=>x+','+z;
export function createTerrainEdits(config,onChange) {
  const {bounds:b,detail:d}=config;
  let points=new Map(),revision=0;
  const inside=(x,z)=>x>=b.minX&&x<=b.maxX&&z>=b.minZ&&z<=b.maxZ;
  const sample=(x,z)=>points.size?(points.get(key(x,z))??0):0;
  function change(next,minX,minZ,maxX,maxZ) {
    points=next;revision++;
    onChange({minX,minZ,maxX,maxZ});
  }
  function sculpt({at,radius,depth}={}) {
    if(!Array.isArray(at)||at.length!==2||!at.every(Number.isFinite)||!inside(...at))throw new TypeError('Terrain edit center outside bounds');
    if(!Number.isFinite(radius)||radius<d||radius>Math.min(256,d*32))throw new RangeError('Terrain edit radius outside lattice budget');
    if(!Number.isFinite(depth)||Math.abs(depth)>16||depth===0)throw new RangeError('Terrain edit depth must be nonzero, within ±16 metres');
    const [x,z]=at,next=new Map(points);
    const loX=Math.max(b.minX,Math.ceil((x-radius)/d)*d),hiX=Math.min(b.maxX,Math.floor((x+radius)/d)*d);
    const loZ=Math.max(b.minZ,Math.ceil((z-radius)/d)*d),hiZ=Math.min(b.maxZ,Math.floor((z+radius)/d)*d);
    let changed=0;
    for(let pz=loZ;pz<=hiZ;pz+=d)for(let px=loX;px<=hiX;px+=d){
      const r=Math.hypot(px-x,pz-z)/radius;
      if(r>=1)continue;
      const smooth=(1-r*r)**2,k=key(px,pz),before=next.get(k)??0;
      const after=Math.fround(Math.max(-MAX_DELTA,Math.min(MAX_DELTA,before+depth*smooth)));
      if(after===before)continue;
      if(Math.abs(after)<1e-6)next.delete(k);else next.set(k,after);changed++;
    }
    if(next.size>CAP)throw new RangeError('Terrain edit sample budget exhausted');
    if(changed)change(next,loX,loZ,hiX,hiZ);
    return changed;
  }
  const snapshot=()=>({version:1,detail:d,bounds:[b.minX,b.minZ,b.maxX,b.maxZ],seed:config.seed,relief:config.relief,baseHeight:config.baseHeight,
    points:[...points].map(([k,delta])=>[...k.split(',').map(Number),delta]).sort((a,c)=>a[1]-c[1]||a[0]-c[0])});
  function restore(data) {
    if(!data||data.version!==1||data.detail!==d||data.seed!==config.seed||data.relief!==config.relief||data.baseHeight!==config.baseHeight||!Array.isArray(data.bounds)||data.bounds.length!==4||
      data.bounds.some((v,i)=>v!==[b.minX,b.minZ,b.maxX,b.maxZ][i])||!Array.isArray(data.points)||data.points.length>CAP)throw new TypeError('Terrain edit snapshot mismatch');
    const next=new Map();
    for(const v of data.points){
      if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite)||!inside(v[0],v[1])||v[0]%d||v[1]%d||Math.abs(v[2])>MAX_DELTA||Math.abs(v[2])<1e-6)throw new TypeError('Invalid terrain edit sample');
      const k=key(v[0],v[1]);if(next.has(k))throw new TypeError('Duplicate terrain edit sample');next.set(k,Math.fround(v[2]));
    }
    change(next,b.minX,b.minZ,b.maxX,b.maxZ);
  }
  function clear(){if(points.size)change(new Map(),b.minX,b.minZ,b.maxX,b.maxZ);}
  return {sample,sculpt,restore,clear,snapshot,stats:()=>({samples:points.size,maxSamples:CAP,revision})};
}
