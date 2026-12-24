// Large-world broadphase: a bounded XZ grid for authoritative world-space AABBs.
// No Three dependency, no global coordinate rebasing, no game-state/visibility changes.
// Query results remain in original registration order for compatibility with the CPU solver.
const LIMIT = 1e7;
const MAX_MOVING_REQUERIES = 32;
const integer = (v,min,max,fallback) => Number.isInteger(v) ? Math.max(min,Math.min(max,v)) : fallback;
const finite = v => Number.isFinite(v)&&Math.abs(v)<=LIMIT;
const validArea = (minX,minZ,maxX,maxZ) =>
  finite(minX)&&finite(minZ)&&finite(maxX)&&finite(maxZ)&&minX<=maxX&&minZ<=maxZ;
const boundsOf = box => box?.min&&box?.max&&validArea(box.min.x,box.min.z,box.max.x,box.max.z)
  ? [box.min.x,box.min.z,box.max.x,box.max.z] : null;
const hit = (rec,minX,minZ,maxX,maxZ) =>
  rec.bounds[2]>=minX&&rec.bounds[0]<=maxX&&rec.bounds[3]>=minZ&&rec.bounds[1]<=maxZ;

// Conservative intersection for a line segment and x/z Minkowski-expanded AABB.
// A square footprint bounds the true circular sweep; narrowphase still determines contact.
function swept(rec,x1,z1,x2,z2,radius) {
  let from=0,to=1;
  const dx=x2-x1,dz=z2-z1;
  for(const [origin,delta,min,max] of [
    [x1,dx,rec.bounds[0]-radius,rec.bounds[2]+radius],
    [z1,dz,rec.bounds[1]-radius,rec.bounds[3]+radius],
  ]){
    if(delta===0){if(origin<min||origin>max)return false;continue;}
    let a=(min-origin)/delta,b=(max-origin)/delta;
    if(a>b)[a,b]=[b,a];
    from=Math.max(from,a);to=Math.min(to,b);
    if(from>to)return false;
  }
  return true;
}

export function createLargeWorldSpatial(options={}) {
  const cellSize=integer(options.cellSize,1,256,16);
  const maxEntries=integer(options.maxEntries,1,100_000,20_000);
  const maxCellsPerEntry=integer(options.maxCellsPerEntry,1,256,64);
  const maxQueryCells=integer(options.maxQueryCells,1,4096,512);
  const maxLinks=integer(options.maxLinks,1,1_000_000,200_000);
  const entries=new Map(), buckets=new Map(), wide=new Set();
  let links=0,nextOrdinal=0,complete=true;
  let last={checks:0,scanned:false,cells:0,matches:0};

  const cell = value => Math.floor(value/cellSize);
  const range = b => [cell(b[0]),cell(b[1]),cell(b[2]),cell(b[3])];
  const rangeArea = r => (r[2]-r[0]+1)*(r[3]-r[1]+1);
  const equalRange = (a,b) => !!a&&!!b&&a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2]&&a[3]===b[3];
  function eachCell(r,visit) {
    for(let z=r[1];z<=r[3];z++)for(let x=r[0];x<=r[2];x++)visit(x+','+z);
  }
  function unbucket(rec) {
    if(!rec.cells){wide.delete(rec);return;}
    eachCell(rec.cells,key=>{
      const set=buckets.get(key);
      if(set?.delete(rec))links--;
      if(set?.size===0)buckets.delete(key);
    });
    rec.cells=null;
  }
  function bucket(rec,r) {
    const count=rangeArea(r);
    if(count>maxCellsPerEntry||links+count>maxLinks){
      // Large structures must remain collidable. Keep a bounded (entry-capped)
      // secondary list rather than dropping a collider or allocating millions of cells.
      wide.add(rec);rec.cells=null;return;
    }
    rec.cells=r;
    eachCell(r,key=>{
      let set=buckets.get(key);
      if(!set)buckets.set(key,(set=new Set()));
      set.add(rec);links++;
    });
  }
  function set(key,box) {
    const b=boundsOf(box),existing=entries.get(key);
    if(!b||(!existing&&entries.size>=maxEntries)){
      // The caller owns the complete solids Map. Sticky degraded mode requests
      // its brute scan until a successful explicit rebuild verifies completeness.
      complete=false;
      return false;
    }
    const r=range(b);
    if(existing){
      existing.box=box;existing.bounds=b;
      if(existing.cells&&equalRange(existing.cells,r))return true;
      unbucket(existing);bucket(existing,r);
    }else{
      const rec={key,box,bounds:b,cells:null,ordinal:nextOrdinal++};
      entries.set(key,rec);bucket(rec,r);
    }
    return true;
  }
  function remove(key) {
    const rec=entries.get(key);
    if(!rec)return false;
    unbucket(rec);entries.delete(key);return true;
  }
  function clear() {
    entries.clear();buckets.clear();wide.clear();links=nextOrdinal=0;complete=true;
    last={checks:0,scanned:false,cells:0,matches:0};
  }
  function rebuild(source) {
    clear();
    for(const [key,box] of source){
      if(!set(key,box))return false;
    }
    return true;
  }
  function records(minX,minZ,maxX,maxZ,filter=null) {
    if(!complete||!validArea(minX,minZ,maxX,maxZ))return null;
    const r=range([minX,minZ,maxX,maxZ]),cells=rangeArea(r),matches=[];
    let checks=0;
    function inspect(rec){
      checks++;
      if(hit(rec,minX,minZ,maxX,maxZ)&&(!filter||filter(rec)))matches.push(rec);
    }
    const scan=cells>maxQueryCells;
    if(scan){ // bounded by maxEntries; never loop over a world-sized grid range
      for(const rec of entries.values())inspect(rec);
    }else{
      const seen=new Set();
      eachCell(r,key=>{
        for(const rec of buckets.get(key)??[]){
          if(seen.has(rec))continue;
          seen.add(rec);inspect(rec);
        }
      });
      for(const rec of wide)inspect(rec);
      matches.sort((a,b)=>a.ordinal-b.ordinal);
    }
    last={checks,scanned:scan,cells:scan?0:cells,matches:matches.length};
    return matches;
  }
  const pairs = recs => recs===null?null:recs.map(r=>[r.key,r.box]);
  function query(minX,minZ,maxX,maxZ) {
    return pairs(records(minX,minZ,maxX,maxZ));
  }
  function atRecords(x,z,radius=0){
    if(!Number.isFinite(radius)||radius<0||radius>LIMIT||!finite(x)||!finite(z))return null;
    return records(x-radius,z-radius,x+radius,z+radius);
  }
  function queryAt(x,z,radius=0){return pairs(atRecords(x,z,radius));}
  function querySegment(x1,z1,x2,z2,radius=0){
    if(!finite(x1)||!finite(z1)||!finite(x2)||!finite(z2)||!Number.isFinite(radius)||radius<0||radius>LIMIT)return null;
    return pairs(records(Math.min(x1,x2)-radius,Math.min(z1,z2)-radius,
      Math.max(x1,x2)+radius,Math.max(z1,z2)+radius,
      rec=>swept(rec,x1,z1,x2,z2,radius)));
  }

  // Preserve the legacy solver's sequential collision order even when one box
  // pushes a player/body into another initially outside the query. Re-query only
  // when the supplied x/z coordinates actually change. Do not revisit earlier
  // entries; the old Map loop would already have skipped or processed them.
  // Visitor must not mutate registration; exact narrowphase is caller-owned.
  // False means no visitor ran: caller should execute its ordinary brute loop.
  function visitMoving(pos,radius,visit){
    if(!complete||typeof visit!=='function')return false;
    let x=pos?.x,z=pos?.z;
    let candidates=atRecords(x,z,radius);
    if(candidates===null)return false;
    let previous=-1,index=0,requeries=0,scanRemaining=false;
    while(index<candidates.length){
      const rec=candidates[index++];
      if(rec.ordinal<=previous)continue;
      previous=rec.ordinal;visit(rec.key,rec.box);
      if(scanRemaining||(pos.x===x&&pos.z===z))continue;
      x=pos.x;z=pos.z;
      // If an invalid arithmetic position arises during a caller's narrowphase,
      // finish remaining order conservatively rather than silently omit any solid.
      const next=++requeries<=MAX_MOVING_REQUERIES?atRecords(x,z,radius):null;
      if(next===null){
        // Long adversarial collision chains must not trigger quadratic grid walks.
        // Process all remaining ordinals once, exactly as the legacy Map loop.
        candidates=[...entries.values()];scanRemaining=true;
      }else candidates=next;
      index=0;
    }
    return true;
  }

  return Object.freeze({
    set,delete:remove,clear,rebuild,query,queryAt,querySegment,visitMoving,
    get complete(){return complete;},
    stats:()=>({complete,entries:entries.size,buckets:buckets.size,links,wide:wide.size,cellSize,
      limits:{maxEntries,maxCellsPerEntry,maxQueryCells,maxLinks},lastQuery:{...last}}),
  });
}
