import { describe } from './materials.js';
// Visual-only deterministic grass clumps. Residency is a bounded cell window,
// never a map-sized scene or network list. Each cell has one instanced draw.
const CELL=8;
const MAX_RINGS=3,MAX_DENSITY=96,MAX_EXCLUSIONS=64,EXCLUSION_PAD=1.2;
const valid=(x,min,max,def,name)=>{
  if(x===undefined)return def;
  if(!Number.isInteger(x)||x<min||x>max)throw new RangeError('Invalid vegetation '+name);
  return x;
};
export function vegetationSettings(raw){
  if(raw===undefined||raw===false)return null;
  if(raw===true)raw={};
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new TypeError('Invalid vegetation options');
  if(Object.keys(raw).some(k=>!['rings','density','cellsPerUpdate','exclusions','sway','windSpeed'].includes(k)))throw new TypeError('Unknown vegetation option');
  const input=raw.exclusions===undefined?[]:raw.exclusions;
  if(!Array.isArray(input)||input.length>MAX_EXCLUSIONS)throw new RangeError('Vegetation exclusions must be at most 64 rectangles');
  const exclusions=input.map(e=>{
    if(!e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).some(k=>!['at','size'].includes(k))||
      !Array.isArray(e.at)||e.at.length!==2||e.at.some(x=>!Number.isFinite(x)||Math.abs(x)>1e6)||
      !Array.isArray(e.size)||e.size.length!==2||e.size.some(x=>!Number.isFinite(x)||x<.1||x>1e5))
      throw new RangeError('Vegetation exclusion needs finite [x,z] and [width,length] from .1–100000m');
    return Object.freeze({minX:e.at[0]-e.size[0]*.5-EXCLUSION_PAD,maxX:e.at[0]+e.size[0]*.5+EXCLUSION_PAD,
      minZ:e.at[1]-e.size[1]*.5-EXCLUSION_PAD,maxZ:e.at[1]+e.size[1]*.5+EXCLUSION_PAD});
  });
  const scalar=(v,min,max,d,name)=>{if(v===undefined)return d;if(!Number.isFinite(v)||v<min||v>max)throw new RangeError('Invalid vegetation '+name);return v;};
  return Object.freeze({sway:scalar(raw.sway,0,.85,.52,'sway'),windSpeed:scalar(raw.windSpeed,0,6,1,'windSpeed'),rings:valid(raw.rings,1,MAX_RINGS,2,'rings'),density:valid(raw.density,8,MAX_DENSITY,64,'density'),budget:valid(raw.cellsPerUpdate,1,4,2,'cellsPerUpdate'),exclusions:Object.freeze(exclusions)});
}
function hash(x,z,i,seed){
  let h=Math.imul(x,0x9e3779b1)^Math.imul(z,0x85ebca77)^Math.imul(i+1,0xc2b2ae3d)^seed;
  h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function points(T){
  // Three neighbouring tufts (five individually tapered bent blades each)
  // in one small instanced patch. Surface is double sided, without alpha.
  const p=[],colors=[];
  const base=new T.Color(0x526138),tip=new T.Color(0xa2b565),c=new T.Color();
  for(let cluster=0;cluster<3;cluster++)for(let n=0;n<5;n++){
    const a=n*2.39996323+cluster*1.4,dx=Math.cos(a),dz=Math.sin(a),ux=-dz,uz=dx;
    const ox=Math.cos(cluster*2.39996323)*.28,oz=Math.sin(cluster*2.39996323)*.28;
    const x=ox+dx*.04,z=oz+dz*.04,h=.20+(n%3)*.13+cluster*.035,w=.021+(n%2)*.011;
    const b=[x-ux*w,0,z-uz*w],d=[x+ux*w,0,z+uz*w];
    const e=[x+dx*.06-ux*w*.65,h*.55,z+dz*.06-uz*w*.65],f=[x+dx*.06+ux*w*.65,h*.55,z+dz*.06+uz*w*.65];
    const top=[x+dx*.17,h,z+dz*.17];
    for(const [v,t] of [[b,0],[d,0],[e,.55],[d,0],[f,.55],[e,.55],[e,.55],[f,.55],[top,1]]){
      p.push(...v);c.copy(base).lerp(tip,t);colors.push(c.r,c.g,c.b);
    }
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();return g;
}

export function createStreamedVegetation(world,terrain,sampler,settings,ready=()=>true){
  const T=world.THREE,b=terrain.bounds;
  const root=new T.Group();root.name='streamed grass';root.userData.visualOnly=true;
  const headless=world.headless, cells=new Map();let desired=new Map(),lastKey='',disposed=false,built=0,evicted=0,lastBuilt=0,peak=0;
  const geometry=headless?null:points(T);
  const material=headless?null:new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.98,metalness:0});
  // Shared name + bounded uniforms: WebGL GLSL and native WebGPU TSL
  // recipes use the same vertex transform. No per-instance CPU rewrites.
  const focusX={value:0},focusZ={value:0},range={value:settings.rings*CELL},time={value:0};
  const amplitude={value:settings.sway},speed={value:settings.windSpeed};
  if(material)describe(material,'streamedGrass',{focusX,focusZ,range,time,amplitude,speed});
  const dummy=headless?null:new T.Object3D(),tint=headless?null:new T.Color();
  function remove(id,cell){
    cell.mesh.removeFromParent();cell.mesh.dispose();cells.delete(id);evicted++;
  }
  function create(cx,cz){
    const x0=cx*CELL,z0=cz*CELL,mesh=new T.InstancedMesh(geometry,material,settings.density);
    mesh.position.set(x0,0,z0);mesh.name='vegetation '+cx+':'+cz;mesh.userData.visualOnly=true;
    mesh.castShadow=false;mesh.receiveShadow=true;
    let count=0;
    // Only test masks intersecting this cell. The extra 1.2m pad keeps the
    // whole bent tuft out of a building/road, not just its spawn center.
    const masks=settings.exclusions.filter(e=>e.minX<=x0+CELL&&e.maxX>=x0&&e.minZ<=z0+CELL&&e.maxZ>=z0);
    for(let i=0;i<settings.density;i++){
      const r=k=>hash(cx,cz,i*11+k,terrain.seed^0x55e0d991);
      const x=x0+r(0)*CELL,z=z0+r(1)*CELL;
      if(!sampler.contains(x,z)||masks.some(e=>x>=e.minX&&x<=e.maxX&&z>=e.minZ&&z<=e.maxZ))continue;
      const y=sampler.heightAt(x,z);
      const dx=sampler.heightAt(x+.5,z)-sampler.heightAt(x-.5,z),dz=sampler.heightAt(x,z+.5)-sampler.heightAt(x,z-.5);
      if(!Number.isFinite(dx)||!Number.isFinite(dz)||Math.hypot(dx,dz)>.74)continue;
      const m=sampler.moisture(x,z);
      if(r(2)>.35+m*.65)continue;
      const h=.72+r(3)*1.12;
      dummy.position.set(x-x0,y-.015,z-z0);dummy.rotation.set((r(4)-.5)*.15,r(5)*Math.PI*2,(r(6)-.5)*.15);
      dummy.scale.setScalar(h);dummy.updateMatrix();mesh.setMatrixAt(count,dummy.matrix);
      tint.setRGB(.58+m*.33+r(7)*.09,.65+m*.27+r(8)*.08,.50+m*.38+r(9)*.12);
      mesh.setColorAt(count,tint);count++;
    }
    mesh.count=count;mesh.visible=count>0;mesh.instanceMatrix.needsUpdate=true;
    if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    if(count){mesh.computeBoundingBox();mesh.computeBoundingSphere();
      // Shader displacement is omitted by Three's geometric instance bounds.
      // 1.4 sine amplitude * .85 * .5m² * 1.84 scale, rounded up safely.
      mesh.boundingBox.expandByScalar(.8);mesh.boundingSphere.radius+=.8;
    }
    root.add(mesh);return {mesh,count};
  }
  function update(position=world.me.pos){
    lastBuilt=0;
    if(disposed||headless)return;
    const x=Array.isArray(position)?position[0]:position?.x,z=Array.isArray(position)?position[1]:position?.z;
    if(!Number.isFinite(x)||!Number.isFinite(z))return;
    const cx=Math.floor(Math.max(b.minX,Math.min(b.maxX,x))/CELL),cz=Math.floor(Math.max(b.minZ,Math.min(b.maxZ,z))/CELL);
    const tier=world.graphics?.tier;
    const rings=tier==='low'?Math.min(1,settings.rings):settings.rings;
    focusX.value=x;focusZ.value=z;range.value=rings*CELL;
    amplitude.value=settings.sway*(tier==='low'?.45:tier==='balanced'?.75:1);
    if(!world.graphics?.reducedMotion && Number.isFinite(world.time))time.value=world.time;
    const key=cx+':'+cz+':'+rings;
    if(key!==lastKey){
      lastKey=key;desired=new Map();
      for(let dz=-rings;dz<=rings;dz++)for(let dx=-rings;dx<=rings;dx++){
        const a=cx+dx,c=cz+dz;
        if(a*CELL>=b.maxX||(a+1)*CELL<=b.minX||c*CELL>=b.maxZ||(c+1)*CELL<=b.minZ)continue;
        desired.set(a+':'+c,{cx:a,cz:c,d:Math.max(Math.abs(dx),Math.abs(dz)),m:Math.abs(dx)+Math.abs(dz)});
      }
      for(const [id,cell] of cells)if(!desired.has(id))remove(id,cell);
    }
    const canDraw=({cx,cz})=>{
      // Do not float grass above unloaded/coarse ground during a teleport.
      // Only cells whose clipped corners have their canonical fine terrain
      // already resident are built.
      const x0=Math.max(b.minX,cx*CELL),z0=Math.max(b.minZ,cz*CELL);
      const x1=Math.min(b.maxX,(cx+1)*CELL)-1e-5,z1=Math.min(b.maxZ,(cz+1)*CELL)-1e-5;
      return ready(x0,z0)&&ready(x1,z0)&&ready(x0,z1)&&ready(x1,z1);
    };
    for(const [k,c] of cells)if(!canDraw(desired.get(k)))remove(k,c);
    const queue=[...desired.entries()].filter(([k,p])=>!cells.has(k)&&canDraw(p)).sort((a,b)=>a[1].d-b[1].d||a[1].m-b[1].m||a[1].cz-b[1].cz||a[1].cx-b[1].cx);
    for(const [id,p] of queue.slice(0,settings.budget)){
      cells.set(id,create(p.cx,p.cz));lastBuilt++;built++;
    }
    peak=Math.max(peak,cells.size);
  }
  function stats(){
    return Object.freeze({cells:cells.size,instances:[...cells.values()].reduce((n,x)=>n+x.count,0),
      desired:desired.size,pending:disposed||headless?0:desired.size-cells.size,lastBuilt,built,evicted,peakCells:peak,
      maxCells:(settings.rings*2+1)**2,maxInstances:(settings.rings*2+1)**2*settings.density,maxCellsPerUpdate:settings.budget});
  }
  function invalidate(bounds){
    if(disposed)return;
    if(bounds!==undefined&&(!bounds||![bounds.minX,bounds.maxX,bounds.minZ,bounds.maxZ].every(Number.isFinite)||bounds.minX>bounds.maxX||bounds.minZ>bounds.maxZ))throw new RangeError('Invalid vegetation invalidation bounds');
    for(const [id,entry] of cells){const x=entry.mesh.position.x,z=entry.mesh.position.z;
      if(!bounds||x<=bounds.maxX&&x+CELL>=bounds.minX&&z<=bounds.maxZ&&z+CELL>=bounds.minZ)remove(id,entry);
    }
  }
  function dispose(){
    if(disposed)return;disposed=true;
    for(const [id,cell] of cells)remove(id,cell);
    desired.clear();root.removeFromParent();geometry?.dispose();material?.dispose();
  }
  return Object.freeze({root,update,invalidate,dispose,stats});
}
