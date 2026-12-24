// Bounded reusable local visual overlays. No collision, network state, assets
// or scene-projection raycasts. Authors specify the surface or use analytic
// ground conformance. Depth testing stays enabled; no z-writing on overlays.
const MAX=96, GRID=4, RES=64;
const KINDS=['dirt','scuff','moss','impact'];
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
function scalar(v,lo,hi,d,name){
  v=v??d;if(!Number.isFinite(v)||v<lo||v>hi)throw new RangeError('Invalid decal '+name);return v;
}
function vector(v,n,def,limit,name){
  v=v??def;
  if(!Array.isArray(v)||v.length!==n||v.some(x=>!Number.isFinite(x)||Math.abs(x)>limit))throw new TypeError('Invalid decal '+name);
  return v;
}
function hash(i,j,k){
  let h=Math.imul(i+1,0x85ebca6b)^Math.imul(j+3,0xc2b2ae35)^Math.imul(k+9,0x9e3779b1);
  h=Math.imul(h^(h>>>16),0x7feb352d);return ((h^(h>>>15))>>>0)/4294967296;
}
function image(T,kind){
  const index=KINDS.indexOf(kind),data=new Uint8Array(RES*RES*4);
  const color=[[84,65,43],[29,35,36],[68,90,40],[33,29,26]][index];
  for(let y=0;y<RES;y++)for(let x=0;x<RES;x++){
    const a=(x+.5-RES/2)/(RES/2),b=(y+.5-RES/2)/(RES/2),n=hash(x,y,index);
    const r=kind==='scuff'?Math.hypot(a*.82,b*2.2):Math.hypot(a,b);
    const softness=clamp((1-r)*2.8,0,1),edge=clamp((1-r-.20*n)*5,0,1);
    const striation=kind==='scuff'?.25+.75*Math.abs(Math.sin(b*32+n*2)):kind==='impact'?Math.max(.1,(1-r)*1.7):.45+.55*n;
    const alpha=softness*edge*striation,shade=.72+.40*n,p=(y*RES+x)*4;
    data[p]=clamp(Math.round(color[0]*shade),0,255);data[p+1]=clamp(Math.round(color[1]*shade),0,255);data[p+2]=clamp(Math.round(color[2]*shade),0,255);
    data[p+3]=Math.round(255*alpha);
  }
  const t=new T.DataTexture(data,RES,RES,T.RGBAFormat);t.colorSpace=T.SRGBColorSpace;
  t.magFilter=T.LinearFilter;t.minFilter=T.LinearFilter;t.needsUpdate=true;return t;
}
export function createDecals(world){
  const T=world.THREE,headless=world.headless;
  const root=new T.Group();root.name='local visual decals';root.userData.visualOnly=true;
  const slots=[],live=new Map(),textures=new Map();let serial=0,disposed=false,mounted=false;
  const indices=[];
  for(let j=0;j<GRID;j++)for(let i=0;i<GRID;i++){
    const a=j*(GRID+1)+i,b=a+1,c=a+GRID+1,d=c+1;indices.push(a,b,c,b,d,c);
  }
  const uv=[];
  for(let j=0;j<=GRID;j++)for(let i=0;i<=GRID;i++)uv.push(i/GRID,j/GRID);
  function texture(kind){if(!textures.has(kind))textures.set(kind,image(T,kind));return textures.get(kind);}
  function acquire(){
    const vacant=slots.find(s=>s.id===null);if(vacant)return vacant;
    if(slots.length===MAX){const first=live.keys().next().value;const old=live.get(first);remove(first);return old;}
    let mesh=null;
    if(!headless){
      const geometry=new T.BufferGeometry();
      geometry.setAttribute('position',new T.BufferAttribute(new Float32Array((GRID+1)**2*3),3));
      geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      geometry.setIndex(indices);
      const material=new T.MeshStandardMaterial({color:0xffffff,transparent:true,depthWrite:false,depthTest:true,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,roughness:1,metalness:0,side:T.DoubleSide,alphaTest:.025});
      mesh=new T.Mesh(geometry,material);mesh.castShadow=false;mesh.receiveShadow=true;mesh.visible=false;mesh.userData.visualOnly=true;
      root.add(mesh);
    }
    const s={id:null,mesh,remaining:0};slots.push(s);return s;
  }
  function remove(id){
    const s=live.get(id);if(!s)return false;
    live.delete(id);s.id=null;s.remaining=0;if(s.mesh)s.mesh.visible=false;return true;
  }
  function add(options={}){
    if(disposed)throw new Error('Decals disposed');
    if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['at','normal','size','kind','opacity','rotation','lifetime','ground'].includes(k)))throw new TypeError('Invalid decal options');
    const at=vector(options.at,3,null,1e6,'at'),size=vector(options.size,2,[1,1],20,'size');
    if(size.some(x=>x<.025))throw new RangeError('Decal size must be .025–20m');
    const n=vector(options.normal,3,[0,1,0],1e6,'normal');
    const kind=options.kind??'dirt';if(!KINDS.includes(kind))throw new RangeError('Unknown decal kind');
    const opacity=scalar(options.opacity,0,1,.8,'opacity'),rotation=scalar(options.rotation,-Math.PI*2,Math.PI*2,0,'rotation');
    const lifetime=scalar(options.lifetime,0,600,0,'lifetime');
    if(options.ground!==undefined&&typeof options.ground!=='boolean')throw new TypeError('Invalid decal ground flag');
    const normal=new T.Vector3(...n);
    if(normal.lengthSq()<1e-12)throw new RangeError('Decal requires a nonzero normal');
    normal.normalize();
    // Construct world tangents and rotate around the supplied surface normal.
    const right=(Math.abs(normal.y)>.95?new T.Vector3(0,0,1):new T.Vector3(0,1,0)).cross(normal).normalize();
    right.applyAxisAngle(normal,rotation);
    const up=new T.Vector3().crossVectors(normal,right).normalize();
    const ground=options.ground===true;
    const center=new T.Vector3(...at);
    if(ground){center.y=world.groundAt(center.x,center.z);if(!Number.isFinite(center.y))throw new RangeError('Decal ground outside terrain');}
    const p=new Float32Array((GRID+1)**2*3);let off=0;
    for(let j=0;j<=GRID;j++)for(let i=0;i<=GRID;i++){
      const u=(i/GRID-.5)*size[0],v=(j/GRID-.5)*size[1];
      if(ground){
        const x=u*Math.cos(rotation)-v*Math.sin(rotation),z=u*Math.sin(rotation)+v*Math.cos(rotation);
        const y=world.groundAt(center.x+x,center.z+z);
        if(!Number.isFinite(y))throw new RangeError('Decal ground outside terrain');
        p[off++]=x;p[off++]=y-center.y+.035;p[off++]=z;
      }else{
        const o=right.clone().multiplyScalar(u).addScaledVector(up,v).addScaledVector(normal,.012);
        p[off++]=o.x;p[off++]=o.y;p[off++]=o.z;
      }
    }
    const s=acquire(),id=++serial;s.id=id;s.remaining=lifetime;
    live.set(id,s);
    if(s.mesh){
      if(!mounted){world.add(root);mounted=true;}
      const g=s.mesh.geometry,material=s.mesh.material;
      g.attributes.position.array.set(p);g.attributes.position.needsUpdate=true;
      g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
      s.mesh.position.copy(center);s.mesh.name='decal '+kind;s.mesh.renderOrder=2;
      const map=texture(kind);if(material.map!==map){material.map=map;material.needsUpdate=true;}
      material.opacity=opacity;s.mesh.visible=true;
    }
    return id;
  }
  function update(dt){
    if(disposed||!Number.isFinite(dt)||dt<=0)return;
    for(const [id,s] of live)if(s.remaining>0){s.remaining-=dt;if(s.remaining<=0)remove(id);}
  }
  function clear(){for(const id of live.keys())remove(id);}
  function dispose(){
    if(disposed)return;disposed=true;clear();
    for(const s of slots)if(s.mesh){s.mesh.removeFromParent();s.mesh.geometry.dispose();s.mesh.material.dispose();}
    for(const t of textures.values())t.dispose();
    slots.length=0;textures.clear();if(mounted){world.remove(root);mounted=false;}
  }
  return Object.freeze({root,add,remove,clear,update,dispose,stats:()=>Object.freeze({active:live.size,pooled:slots.length,textures:textures.size,max:MAX})});
}
