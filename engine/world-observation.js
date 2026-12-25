// Bounded, read-only diagnostics; not gameplay or authoritative state.
import { spatialRef } from './spatial-evidence.js';

const N = 9, CELL = 1, SCAN = 512;
const round = n => Math.round(n * 1000) / 1000;
const xyz = v => [round(v.x),round(v.y),round(v.z)];
const finite = n => Number.isFinite(n) && Math.abs(n) <= 1e7;
const avatar = (world, object) => {
  let o=object,n=0;while(o&&n++<64){if(world.isAvatarRoot?.(o)||o.userData?.playerAvatar)return true;o=o.parent;}return false;
};

/** Actual camera frustum versus a sampled object AABB (not occlusion or pixel visibility). */
export function sampleCamera(world,objects) {
  const c=world.camera,T=world.THREE;if(!c?.isCamera)return;
  c.updateWorldMatrix(true,false);
  const f=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse),c.coordinateSystem,c.reversedDepth);
  const p=c.getWorldPosition(new T.Vector3()),d=c.getWorldDirection(new T.Vector3());
  const bounds=new T.Box3();
  const inFrame=objects.map(o=>{
    if(o.hidden)return 'hidden';
    bounds.min.fromArray(o.min);bounds.max.fromArray(o.max);
    return f.intersectsBox(bounds)?'intersects-frustum':'outside-frustum';
  });
  return {position:xyz(p),direction:xyz(d),inFrame};
}

/** Conservative local ground-only connectivity. No jumping, step-up on boxes, dynamic controller,
 * exact physics sweeps or navmesh is inferred from this sample. */
export function sampleReachability(world,{rigid=[],rigidTruncated=false}={}) {
  const p=world.me?.pos, c=world.controller;
  if(!p||![p.x,p.y,p.z].every(finite))return;
  const origin=[round(p.x-4*CELL),round(p.z-4*CELL)];
  const blockers=[];let partial=rigidTruncated, count=0;
  for(const box of world.solids?.values?.()??[]){
    if(++count>SCAN){partial=true;break;}
    if(!box?.min||!box?.max)continue;
    const {min,max}=box;blockers.push([[min.x,min.y,min.z],[max.x,max.y,max.z]]);
  }
  for(const r of rigid.slice(0,SCAN))if(r.kind==='rigid')blockers.push([r.min,r.max]);
  if(rigid.length>SCAN)partial=true;
  const ys=Array(N*N).fill(null),marks=Array(N*N).fill('?');
  const supported=['first','third','top'].includes(c?.mode??'') && !world.spectating && !world.me.inside && !world.me.from;
  const edge=world.largeWorld?.current?.bounds;
  for(let z=0;z<N;z++)for(let x=0;x<N;x++){
    const k=z*N+x,wx=origin[0]+x*CELL,wz=origin[1]+z*CELL;
    if(!supported)continue;
    if(edge&&(wx<edge.minX||wx>edge.maxX||wz<edge.minZ||wz>edge.maxZ)){marks[k]='#';continue;}
    let y;try{y=world.groundAt(wx,wz);}catch{continue;}
    if(!finite(y)){marks[k]='#';continue;}
    ys[k]=round(y);
    // Footprint/capsule AABB approximation using stock walking dimensions.
    if(blockers.some(([a,b])=>wx>a[0]-.4&&wx<b[0]+.4&&wz>a[2]-.4&&wz<b[2]+.4&&y+.05<b[1]&&y+1.8>a[1]))marks[k]='#';
    else marks[k]=partial?'?':'.';
  }
  const mid=(N*N-1)/2;
  // Start only when the stock actor is observably grounded near the sampled ground surface.
  const grounded=supported&&world.me.onGround===true&&ys[mid]!=null&&Math.abs(ys[mid]-p.y)<=.45;
  if(grounded&&marks[mid]==='.'){
    marks[mid]='R';const queue=[mid];
    for(let i=0;i<queue.length;i++){
      const k=queue[i],x=k%N,z=Math.floor(k/N);
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const a=x+dx,b=z+dz,n=b*N+a;
        if(a<0||a>=N||b<0||b>=N||marks[n]!=='.'||Math.abs(ys[n]-ys[k])>.45)continue;
        marks[n]='R';queue.push(n);
      }
    }
  }
  const rows=Array.from({length:N},(_,i)=>marks.slice(i*N,(i+1)*N).join(''));
  return {method:'ground-solid-grid',cell:CELL,origin,rows,grounded,partial,controller:supported?'stock-ground':'unsupported'};
}

/** Explicitly registered authored navigation mesh only. Actual triangle vertices in world space;
 * no automatic baking, graph connectivity, validation of walkability or navmesh inference. */
export function sampleNavigationMesh(world,limit=12) {
  const mesh=world.ai?.navigationMesh?.();if(!mesh?.isMesh||!mesh.geometry||avatar(world,mesh))return {status:'not-registered'};
  const g=mesh.geometry,p=g.getAttribute('position'),idx=g.index;
  if(!p||p.itemSize<3)return {status:'unavailable'};
  const total=Math.floor((idx?.count??p.count)/3);if(!Number.isSafeInteger(total)||total<1)return {status:'unavailable'};
  mesh.updateWorldMatrix(true,false);
  const v=new world.THREE.Vector3(),triangles=[];
  for(let f=0;f<Math.min(limit,total);f++){
    const tri=[];
    for(let j=0;j<3;j++){
      const i=idx?idx.getX(f*3+j):f*3+j;
      if(!Number.isSafeInteger(i)||i<0||i>=p.count)return {status:'unavailable'};
      v.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);const a=xyz(v);
      if(!a.every(finite))return {status:'unavailable'};tri.push(...a);
    }triangles.push(tri);
  }
  return {status:'registered',ref:spatialRef(mesh.name,'navigation-mesh'),triangleCount:total,triangles,partial:total>triangles.length};
}

export function captureWorldObservation(world,objects,physics,performance) {
  const out={};
  try{out.camera=sampleCamera(world,objects);}catch{/* omitted if not available */}
  try{out.reachability=sampleReachability(world,{rigid:physics?.objects??[],rigidTruncated:physics?.truncated===true});}catch{/* unavailable */}
  try{out.navmesh=sampleNavigationMesh(world);}catch{out.navmesh={status:'unavailable'};}
  try{out.animations=world.anim?.spatialAnimations?.();}catch{/* unavailable */}
  try{out.constraints=world.physics?.spatialConstraints?.();}catch{/* unavailable */}
  try{out.events=world.spatialEventSummary?.();}catch{/* unavailable */}
  if(performance)out.performance=performance;
  return out;
}
