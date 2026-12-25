// Deterministic authoring-time approximation of static diffuse radiance.
// Explicit axis-aligned opaque proxies only: no renderer, scene traversal,
// game RNG, dynamic state or per-frame sampling. Coefficients fit Three SH L2.
const MAX_PROBES=64, MAX_PROXIES=64, MAX_RAYS=128;
const TAU=2*Math.PI, GOLDEN=Math.PI*(3-Math.sqrt(5));
const vec=(v,min,max)=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&n>=min&&n<=max);
function color(value,label,max=3){
  if(!vec(value,0,max))throw new RangeError(label+' must be three linear RGB values in 0..'+max);
  return [...value];
}
function bounds(v,label){
  if(!vec(v,-1e6,1e6))throw new RangeError(label+' must be a bounded finite XYZ vector');
  return [...v];
}

// Slab intersection with a signed outward face normal. Axes are checked
// independently, avoiding infinities on a ray parallel to a face.
function trace(origin,direction,solids,limit){
  let best=null,bestT=limit,bestAxis=0,bestSign=1;
  for(const solid of solids){
    let near=0,far=bestT,axis=0,sign=1,valid=true;
    for(let i=0;i<3;i++){
      const d=direction[i],o=origin[i],lo=solid.min[i],hi=solid.max[i];
      if(Math.abs(d)<1e-10){if(o<lo||o>hi){valid=false;break;}continue;}
      let a=(lo-o)/d,b=(hi-o)/d;
      const s=d>0?-1:1;
      if(a>b){const swap=a;a=b;b=swap;}
      if(a>near){near=a;axis=i;sign=s;}
      far=Math.min(far,b);
      if(near>far){valid=false;break;}
    }
    if(valid&&near>1e-6&&near<bestT){best=solid;bestT=near;bestAxis=axis;bestSign=sign;}
  }
  return best?{solid:best,t:bestT,axis:bestAxis,sign:bestSign}:null;
}
function inside(origin,solids){
  return solids.some(s=>origin.every((v,i)=>v>=s.min[i]&&v<=s.max[i]));
}
function basis([x,y,z]){
  return [0.282095,0.488603*y,0.488603*z,0.488603*x,1.092548*x*y,1.092548*y*z,
    0.315392*(3*z*z-1),1.092548*x*z,0.546274*(x*x-y*y)];
}

/**
 * Produce 27 RGB L2 SH radiance coefficients per regular grid cell.
 * Sky radiance smoothly blends with ground by ray elevation. A ray hit
 * returns an approximate Lambertian response of that proxy, bounded by its
 * diffuse albedo. A single upward/outward visibility sample estimates whether
 * that surface can receive sky; this is not multi-bounce or exact raytracing.
 */
export function bakeStaticIrradiance(options={}){
  if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Static bake requires options');
  const at=bounds(options.at,'Bake center'),size=bounds(options.size,'Bake size');
  if(!size.every(n=>n>=.1&&n<=5000))throw new RangeError('Bake size must be 0.1..5000 metres');
  const resolution=options.resolution??[2,2,2];
  if(!vec(resolution,1,8)||!resolution.every(Number.isInteger)||resolution.reduce((a,b)=>a*b,1)>MAX_PROBES)throw new RangeError('Static bake permits at most '+MAX_PROBES+' probes');
  const rays=options.samples??64;
  if(!Number.isInteger(rays)||rays<16||rays>MAX_RAYS)throw new RangeError('Bake samples must be 16..'+MAX_RAYS);
  const distance=options.distance??Math.min(250,Math.max(...size)*4);
  if(!Number.isFinite(distance)||distance<.1||distance>5000)throw new RangeError('Bake ray distance must be 0.1..5000 metres');
  const bounce=options.bounce??.65;
  if(!Number.isFinite(bounce)||bounce<0||bounce>1)throw new RangeError('Bake bounce must be 0..1');
  const sky=color(options.sky??[.44,.59,.82],'Sky'),ground=color(options.ground??[.12,.1,.08],'Ground');
  const proxies=options.proxies??[];
  if(!Array.isArray(proxies)||proxies.length>MAX_PROXIES)throw new RangeError('Static bake permits at most '+MAX_PROXIES+' proxies');
  const solids=proxies.map(s=>{
    const min=bounds(s?.min,'Proxy min'),max=bounds(s?.max,'Proxy max');
    if(!min.every((n,i)=>n<max[i]))throw new RangeError('Proxy min must be below max on each axis');
    return {min,max,albedo:color(s.albedo??[.5,.5,.5],'Proxy albedo',1)};
  });
  // Equal solid-angle Fibonacci directions; all cell samples use the same
  // deterministic set to eliminate frame noise and seed dependence.
  const directions=Array.from({length:rays},(_,i)=>{
    const y=1-2*(i+.5)/rays,r=Math.sqrt(Math.max(0,1-y*y)),a=GOLDEN*i+TAU*.17;
    const d=[r*Math.cos(a),y,r*Math.sin(a)];
    return {d,sh:basis(d),env:sky.map((v,c)=>ground[c]+(v-ground[c])*(y*.5+.5))};
  });
  const [nx,ny,nz]=resolution,weight=4*Math.PI/rays,coefficients=[];
  let blockedRays=0,insideProbes=0;
  for(let iz=0;iz<nz;iz++)for(let iy=0;iy<ny;iy++)for(let ix=0;ix<nx;ix++){
    const o=[ix,iy,iz].map((v,i)=>at[i]+size[i]*((v+.5)/resolution[i]-.5));
    const c=new Array(27).fill(0);
    if(inside(o,solids)){insideProbes++;coefficients.push(...c);continue;}
    for(const {d,sh,env} of directions){
      const hit=trace(o,d,solids,distance);
      let radiance=env;
      if(hit){
        blockedRays++;
        radiance=[0,0,0];
        if(bounce>0){
          const n=[0,0,0];n[hit.axis]=hit.sign;
          const hitAt=o.map((v,i)=>v+d[i]*hit.t+n[i]*.0001);
          // A single outward sample guided toward sky. An underside never
          // samples through its own surface. Sky gradient approximates
          // cosine-weighted incident radiance rather than inventing sun energy.
          const toward=[n[0],n[1]+.75,n[2]],length=Math.hypot(...toward);
          for(let i=0;i<3;i++)toward[i]/=length;
          if(!inside(hitAt,solids)&&!trace(hitAt,toward,solids,distance)){
            const blend=.5+.5*n[1];
            radiance=sky.map((v,i)=>(ground[i]+(v-ground[i])*blend)*hit.solid.albedo[i]*bounce);
          }
        }
      }
      for(let j=0;j<9;j++)for(let k=0;k<3;k++)c[3*j+k]+=radiance[k]*sh[j]*weight;
    }
    coefficients.push(...c);
  }
  return {at,size,resolution:[...resolution],coefficients,diagnostics:{probes:nx*ny*nz,samples:rays,proxies:solids.length,blockedRays,insideProbes}};
}
