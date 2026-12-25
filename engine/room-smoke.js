// A bounded CPU signed-distance/transport field for one room or local volume.
// Uses actual world solid AABBs (including invisible colliders), deliberately
// conservative occupancy, and the same ordinary instanced material on both backends.
const MAX_ROOMS=3, MAX_CELLS=4096, MAX_SOLIDS=128, DT=.1;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isFinite)?v.slice():null;
const validBound=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
function boxSdf(x,y,z,b){
  const dx=Math.max(b[0]-x,x-b[3]),dy=Math.max(b[1]-y,y-b[4]),dz=Math.max(b[2]-z,z-b[5]);
  return Math.hypot(Math.max(dx,0),Math.max(dy,0),Math.max(dz,0))+Math.min(Math.max(dx,dy,dz),0);
}
export function createRoomSmoke(world){
  const T=world.THREE,rooms=new Set();let disposed=false;
  function build({at=[0,2,0],size=[12,5,12],cells=[16,8,16],wind=[0,.2,0],dissipation=.06,color=0x9999a6,auto=true}={}){
    if(disposed||rooms.size>=MAX_ROOMS)throw new RangeError('Room smoke volume budget exhausted');
    at=vec(at,3);size=vec(size,3);cells=vec(cells,3);wind=vec(wind,3);
    if(!at||!size||!cells||!wind||!size.every(n=>validBound(n,1,80))||
      !cells.every(n=>Number.isInteger(n)&&validBound(n,2,24))||!wind.every(n=>Math.abs(n)<=10)||
      !validBound(dissipation,0,2))throw new TypeError('Invalid room smoke grid');
    const [nx,ny,nz]=cells,N=nx*ny*nz;if(N>MAX_CELLS)throw new RangeError('Room smoke cell budget exceeded');
    const mins=at.map((v,i)=>v-size[i]/2),maxs=at.map((v,i)=>v+size[i]/2),cell=size.map((v,i)=>v/cells[i]);
    const xyz=i=>[i%nx,Math.floor(i/nx)%ny,Math.floor(i/(nx*ny))];
    const center=i=>xyz(i).map((v,j)=>mins[j]+(v+.5)*cell[j]);
    const density=new Float32Array(N),distance=new Float32Array(N),solid=new Uint8Array(N),out=new Float32Array(N),delta=new Float32Array(N);
    const dx=new Float32Array(N),dy=new Float32Array(N),dz=new Float32Array(N);
    const edges=[],verts=Array.from({length:N},(_,i)=>center(i));
    for(let i=0;i<N;i++){const [x,y,z]=xyz(i);if(x+1<nx)edges.push({a:i,b:i+1,axis:0});if(y+1<ny)edges.push({a:i,b:i+nx,axis:1});if(z+1<nz)edges.push({a:i,b:i+nx*ny,axis:2});}
    let mesh=null,cancel=null,stopped=false,handle,colliders=0;
    function index(x,y,z){const q=[x,y,z];if(!q.every(Number.isFinite))return -1;
      const [ix,iy,iz]=q.map((v,j)=>Math.floor((v-mins[j])/cell[j]));
      return ix<0||iy<0||iz<0||ix>=nx||iy>=ny||iz>=nz?-1:ix+nx*(iy+ny*iz);}
    function refresh(){
      if(stopped)throw new Error('Room smoke disposed');
      const boxes=[];
      for(const b of world.solids?.values?.()??[]){
        const values=[b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z];
        if(!values.every(Number.isFinite)||values.some((v,i)=>i<3&&v>values[i+3]))continue;
        if(values.some((v,i)=>i<3&&(v>=maxs[i]||values[i+3]<=mins[i])))continue;
        if(boxes.length>=MAX_SOLIDS)throw new RangeError('Room smoke collider budget exceeded; use a smaller room');
        boxes.push(values);
      }
      colliders=boxes.length;
      for(let i=0;i<N;i++){
        const p=verts[i];let d=Math.min(...p.map((v,j)=>Math.min(v-mins[j],maxs[j]-v))),blocked=false;
        for(const b of boxes){
          d=Math.min(d,boxSdf(...p,b));
          if(!blocked&&p.every((v,j)=>v+cell[j]/2>b[j]&&v-cell[j]/2<b[j+3]))blocked=true;
        }
        distance[i]=d;solid[i]=blocked?1:0;
        if(blocked){density[i]=dx[i]=dy[i]=dz[i]=0;}
      }
      redraw();
    }
    function occupiedAt(x,y,z){const i=index(x,y,z);return i<0||!!solid[i];}
    function distanceAt(x,y,z){const i=index(x,y,z);return i<0?-Infinity:distance[i];}
    function densityAt(x,y,z){const i=index(x,y,z);return i<0?0:density[i];}
    // Sample at half a cell or finer. Very long paths are conservatively
    // blocked rather than tunnelling through walls with a capped loop.
    function blocksSegment(a,b){
      a=vec(a,3);b=vec(b,3);if(!a||!b)return true;
      const n=Math.max(1,Math.ceil(Math.max(...a.map((v,j)=>Math.abs(v-b[j])/cell[j]))*2));
      if(n>96)return true;
      for(let k=0;k<=n;k++){const q=a.map((v,j)=>v+(b[j]-v)*k/n);if(occupiedAt(...q))return true;}return false;
    }
    function inject(p,amount=1){if(stopped)throw new Error('Room smoke disposed');p=vec(p,3);
      if(!p||!validBound(amount,0,8))throw new TypeError('Invalid room smoke source');const i=index(...p);
      if(i<0||solid[i])return false; density[i]=Math.min(8,density[i]+amount);redraw();return true;}
    function impulse(p,{velocity=[0,1,0],radius=2}={}){
      if(stopped)throw new Error('Room smoke disposed');p=vec(p,3);velocity=vec(velocity,3);
      if(!p||!velocity||!velocity.every(v=>Math.abs(v)<=10)||!validBound(radius,.25,20))throw new TypeError('Invalid smoke impulse');
      for(let i=0;i<N;i++)if(!solid[i]){const q=verts[i],r=Math.hypot(...p.map((v,j)=>v-q[j]))/radius;if(r<1){
        dx[i]=clamp(dx[i]+velocity[0]*(1-r),-10,10);dy[i]=clamp(dy[i]+velocity[1]*(1-r),-10,10);dz[i]=clamp(dz[i]+velocity[2]*(1-r),-10,10);
      }}
    }
    function setWind(v){if(stopped)throw new Error('Room smoke disposed');v=vec(v,3);if(!v||!v.every(n=>Math.abs(n)<=10))throw new TypeError('Invalid smoke wind');wind=v;}
    function step(count=1){
      if(stopped)return;if(!Number.isInteger(count)||count<1||count>10)throw new RangeError('Invalid room smoke step count');
      const flows=[dx,dy,dz];
      for(let k=0;k<count;k++){
        out.fill(0);delta.fill(0);
        for(const e of edges){
          const {a,b,axis}=e;e.q=0;if(solid[a]||solid[b])continue;
          const velocity=wind[axis]+(flows[axis][a]+flows[axis][b])*.5;
          const advect=clamp(velocity*DT/cell[axis],-.35,.35)*(velocity>=0?density[a]:density[b]);
          e.q=(density[a]-density[b])*.07+advect;
          out[e.q>=0?a:b]+=Math.abs(e.q);
        }
        for(const {a,b,q} of edges)if(q){
          const i=q>0?a:b,transfer=q*Math.min(1,density[i]/Math.max(out[i],1e-9));delta[a]-=transfer;delta[b]+=transfer;
        }
        const fade=Math.exp(-dissipation*DT);
        for(let i=0;i<N;i++){
          density[i]=solid[i]?0:clamp((density[i]+delta[i])*fade,0,8);
          dx[i]*=.9;dy[i]*=.9;dz[i]*=.9;
        }
      }
      redraw();
    }
    let stamp=null;
    function makeMesh(){
      const pixels=new Uint8Array(32*32*4);
      for(let y=0;y<32;y++)for(let x=0;x<32;x++){
        const r=Math.hypot((x+.5)/16-1,(y+.5)/16-1),i=(y*32+x)*4;
        pixels[i]=pixels[i+1]=pixels[i+2]=255;pixels[i+3]=Math.round(255*Math.max(0,1-r)**2);
      }
      stamp=new T.DataTexture(pixels,32,32);stamp.minFilter=stamp.magFilter=T.LinearFilter;stamp.needsUpdate=true;
      const material=new T.MeshBasicMaterial({color,map:stamp,transparent:true,opacity:.34,depthWrite:false,side:T.DoubleSide,forceSinglePass:true});
      mesh=new T.InstancedMesh(new T.PlaneGeometry(1,1),material,Math.min(N,768));mesh.count=0;mesh.name='Room smoke billboard field';mesh.frustumCulled=false;mesh.raycast=()=>{};
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);world.add(mesh);
    }
    const dummy=new T.Object3D();
    function redraw(){
      if(!mesh)return;
      const reduced=!!world.graphics?.reducedMotion,limit=reduced?96:world.graphics?.tier==='low'?192:768;
      const candidates=[];for(let i=0;i<N;i++)if(!solid[i]&&density[i]>.008)candidates.push(i);
      // Transparent plane sorting is approximate per room. Select densest
      // cells first, then draw selected cells back-to-front from the camera.
      const cp=world.camera?.position;
      candidates.sort((a,b)=>density[b]-density[a]||a-b);
      candidates.length=Math.min(candidates.length,limit,mesh.instanceMatrix.count);
      if(cp)candidates.sort((a,b)=>{
        const dist=i=>verts[i].reduce((sum,v,j)=>sum+(v-[cp.x,cp.y,cp.z][j])**2,0);return dist(b)-dist(a);
      });
      let n=0;for(const i of candidates){
        const p=verts[i],scale=Math.min(.7,.24+Math.sqrt(density[i])*.42)*Math.min(...cell);
        dummy.position.set(...p);if(world.camera?.quaternion)dummy.quaternion.copy(world.camera.quaternion);
        dummy.scale.set(scale,scale,scale);dummy.updateMatrix();mesh.setMatrixAt(n++,dummy.matrix);
      }
      mesh.count=n;mesh.instanceMatrix.needsUpdate=true;
    }
    function stop(){if(stopped)return;stopped=true;cancel?.();if(mesh){world.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();stamp.dispose();}rooms.delete(handle);}
    // Validate/calculate room occupancy before allocating any renderer resources.
    refresh();if(!world.headless)makeMesh();
    handle=Object.freeze({object:mesh,refresh,occupiedAt,blocksSegment,distanceAt,densityAt,inject,impulse,setWind,step,stop,
      stats:()=>({cells:N,colliders,blocked:solid.reduce((a,b)=>a+b,0),density:density.reduce((a,b)=>a+b,0),drawn:mesh?.count??0})});
    rooms.add(handle);if(auto)cancel=world.every(DT,()=>step());
    return handle;
  }
  function dispose(){disposed=true;for(const r of rooms)r.stop();}
  return Object.freeze({build,dispose,stats:()=>({rooms:rooms.size,maxRooms:MAX_ROOMS})});
}
