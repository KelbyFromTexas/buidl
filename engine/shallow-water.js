// Local height-field water transport (not 3D/Navier-Stokes fluid physics).
// Fixed, conservative transfers and explicit steps make it suitable for games
// that run the same simulation on their chosen authority.
const MAX_GRIDS=4, MAX_AXIS=48, MAX_DEPTH=100, DT=.1;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const finite=(n,d,a,b)=>{if(n===undefined)return d;if(!Number.isFinite(n)||n<a||n>b)throw new RangeError('Invalid water grid parameter');return n;};
export function createShallowWater(world) {
  const T=world.THREE,grids=new Set();
  let disposed=false;
  function build({at=[0,0],cells=[24,24],cellMeters=2,conductivity=2,color=0x4aa5c8,opacity=.72,auto=false}={}) {
    if(disposed||grids.size>=MAX_GRIDS)throw new RangeError('Local water grid budget exhausted');
    if(!Array.isArray(at)||at.length!==2||!at.every(Number.isFinite)||!Array.isArray(cells)||cells.length!==2||
       !cells.every(n=>Number.isInteger(n)&&n>=2&&n<=MAX_AXIS))throw new TypeError('Invalid water grid bounds');
    at=at.slice();cells=cells.slice();
    const [nx,nz]=cells,cell=finite(cellMeters,2,.25,16),rate=finite(conductivity,2,.1,5),n=nx*nz;
    const minX=at[0]-nx*cell/2,minZ=at[1]-nz*cell/2;
    const depth=new Float64Array(n),floor=new Float64Array(n),out=new Float64Array(n),incoming=new Float64Array(n),delta=new Float64Array(n),vx=new Float64Array(n),vz=new Float64Array(n);
    const edges=[];
    for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
      const i=z*nx+x;if(x+1<nx)edges.push({a:i,b:i+1,x:1,z:0,q:0});if(z+1<nz)edges.push({a:i,b:i+nx,x:0,z:1,q:0});
    }
    let mesh=null,cancel=null,stopped=false,steps=0,handle;
    function index(x,z){if(!Number.isFinite(x)||!Number.isFinite(z))return -1;
      const ix=Math.floor((x-minX)/cell),iz=Math.floor((z-minZ)/cell);
      return ix<0||iz<0||ix>=nx||iz>=nz?-1:iz*nx+ix;}
    function coords(i){return [minX+(i%nx+.5)*cell,minZ+(Math.floor(i/nx)+.5)*cell];}
    function sampleFloor(){for(let i=0;i<n;i++){const y=world.groundAt(...coords(i));floor[i]=Number.isFinite(y)?y:Infinity;}}
    const volume=()=>depth.reduce((a,b)=>a+b,0)*cell*cell;
    function redraw() {
      if(!mesh)return;
      const p=mesh.geometry.attributes.position,normals=mesh.geometry.attributes.normal;let k=0;
      // Wet neighbours share the exact corner height. This avoids gapped
      // individual blue tiles while leaving transport on the conservative cells.
      const corners=new Float64Array((nx+1)*(nz+1));corners.fill(NaN);
      function corner(x,z){
        const key=z*(nx+1)+x;if(Number.isFinite(corners[key]))return corners[key];
        let sum=0,weight=0;
        for(let dz=-1;dz<=0;dz++)for(let dx=-1;dx<=0;dx++){
          const px=x+dx,pz=z+dz;if(px<0||px>=nx||pz<0||pz>=nz)continue;
          const i=pz*nx+px;if(depth[i]<.015||!Number.isFinite(floor[i]))continue;
          const w=Math.max(.015,depth[i]);sum+=(floor[i]+depth[i])*w;weight+=w;
        }
        return corners[key]=sum/Math.max(weight,.015)+.02;
      }
      const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3(),nrm=new T.Vector3();
      function triangle(q,r,s){
        a.fromArray(q);b.fromArray(r);c.fromArray(s);u.subVectors(b,a);v.subVectors(c,a);nrm.crossVectors(u,v).normalize();
        for(const pos of [q,r,s]){p.setXYZ(k,...pos);normals.setXYZ(k,nrm.x,nrm.y,nrm.z);k++;}
      }
      for(let i=0;i<n;i++){
        if(depth[i]<.015||!Number.isFinite(floor[i]))continue;
        const ix=i%nx,iz=Math.floor(i/nx),x=ix*cell-nx*cell/2,z=iz*cell-nz*cell/2;
        const A=[x,corner(ix,iz),z],B=[x,corner(ix,iz+1),z+cell],C=[x+cell,corner(ix+1,iz+1),z+cell],D=[x+cell,corner(ix+1,iz),z];
        triangle(A,B,C);triangle(A,C,D);
      }
      mesh.geometry.setDrawRange(0,k);p.needsUpdate=true;normals.needsUpdate=true;
    }
    function step(count=1) {
      if(stopped)return;
      if(!Number.isInteger(count)||count<1||count>20)throw new RangeError('Water step count must be 1–20');
      for(let s=0;s<count;s++){
        sampleFloor();out.fill(0);incoming.fill(0);delta.fill(0);vx.fill(0);vz.fill(0);
        for(const e of edges){
          const {a,b}=e;e.q=0;
          if(!Number.isFinite(floor[a])||!Number.isFinite(floor[b]))continue;
          const diff=floor[a]+depth[a]-floor[b]-depth[b],from=diff>0?a:b,to=diff>0?b:a;
          const q=Math.min(depth[from],MAX_DEPTH-depth[to],Math.abs(diff)*rate*DT*.25);
          e.q=diff>0?q:-q;out[from]+=q;incoming[to]+=q;
        }
        for(const {a,b,x,z,q} of edges){
          if(!q)continue;
          const from=q>0?a:b,to=q>0?b:a;
          const transfer=q*Math.min(1,depth[from]/out[from],(MAX_DEPTH-depth[to])/Math.max(incoming[to],1e-9));
          delta[a]-=transfer;delta[b]+=transfer;vx[a]+=transfer*x;vx[b]+=transfer*x;vz[a]+=transfer*z;vz[b]+=transfer*z;
        }
        for(let i=0;i<n;i++){depth[i]=clamp(depth[i]+delta[i],0,MAX_DEPTH);vx[i]*=cell/DT;vz[i]*=cell/DT;}
        steps++;
      }
      redraw();
    }
    function fill(x,z,metres) {
      if(stopped)throw new Error('Water grid disposed');
      if(!Number.isFinite(metres)||Math.abs(metres)>MAX_DEPTH)throw new RangeError('Invalid water depth change');
      const i=index(x,z);if(i<0)return 0;sampleFloor();if(!Number.isFinite(floor[i]))return 0;
      const prev=depth[i];depth[i]=clamp(prev+metres,0,MAX_DEPTH);redraw();return (depth[i]-prev)*cell*cell;
    }
    function depthAt(x,z){const i=index(x,z);return i<0?0:depth[i];}
    function levelAt(x,z){const i=index(x,z);if(i<0||depth[i]<.015||!Number.isFinite(floor[i]))return -Infinity;return floor[i]+depth[i];}
    function flowAt(x,z){const i=index(x,z);return i<0?[0,0]:[vx[i],vz[i]];}
    function snapshot(){return {version:1,at:[...at],cells:[nx,nz],cellMeters:cell,depth:[...depth]};}
    function restore(s){
      if(stopped)throw new Error('Water grid disposed');
      if(!s||s.version!==1||!Array.isArray(s.at)||s.at.length!==2||s.at.some((v,i)=>v!==at[i])||!Array.isArray(s.cells)||s.cells.length!==2||
        s.cells[0]!==nx||s.cells[1]!==nz||s.cellMeters!==cell||!Array.isArray(s.depth)||s.depth.length!==n||
        s.depth.some(v=>!Number.isFinite(v)||v<0||v>MAX_DEPTH))throw new TypeError('Invalid water grid snapshot');
      depth.set(s.depth);vx.fill(0);vz.fill(0);sampleFloor();redraw();
    }
    function stop(){if(stopped)return;stopped=true;cancel?.();if(mesh){world.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();}grids.delete(handle);}
    if(!world.headless){
      const geometry=new T.BufferGeometry(),positions=new Float32Array(n*18);
      geometry.setAttribute('position',new T.BufferAttribute(positions,3).setUsage(T.DynamicDrawUsage));
      geometry.setAttribute('normal',new T.BufferAttribute(new Float32Array(n*18),3).setUsage(T.DynamicDrawUsage));
      geometry.setDrawRange(0,0);
      const material=new T.MeshStandardMaterial({color,transparent:true,opacity:finite(opacity,.72,.05,1),roughness:.2,metalness:.08,depthWrite:false,side:T.DoubleSide,forceSinglePass:true});
      mesh=new T.Mesh(geometry,material);mesh.position.set(at[0],0,at[1]);mesh.frustumCulled=false;mesh.name='Local shallow water';mesh.raycast=()=>{};world.add(mesh);
    }
    sampleFloor();
    handle=Object.freeze({object:mesh,step,fill,depthAt,levelAt,flowAt,snapshot,restore,stop,
      stats:()=>({cells:n,wet:depth.reduce((sum,d)=>sum+(d>=.015),0),volume:volume(),steps})});
    grids.add(handle);
    // Only opt in if no gameplay authority depends on local wall-clock time.
    if(auto)cancel=world.every(DT,()=>step());
    return handle;
  }
  function dispose(){disposed=true;for(const g of grids)g.stop();}
  return Object.freeze({build,dispose,stats:()=>({grids:grids.size,maxGrids:MAX_GRIDS})});
}
