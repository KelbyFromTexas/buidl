// Bounded, renderer-neutral local water accents. No gameplay RNG, collision or network state.
const MAX_TRACKS=24, MAX_WAKES=64, MAX_DROPS=256, MAX_RIPPLES=32, MAX_STREAMS=8;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const number=(v,d,a,b)=>clamp(Number.isFinite(v)?v:d,a,b);
function xyz(v) {
  const p=Array.isArray(v)?v:[v?.x,v?.y,v?.z];
  return p.length===3&&p.every(Number.isFinite)?p.slice():null;
}
function levelAt(value,x,z) {
  const y=typeof value==='function'?value(x,z):value;
  return Number.isFinite(y)?y:null;
}
export function createWaterEffects(world) {
  const T=world.THREE, wakes=[], drops=[], ripples=[], tracks=new Set(), streams=new Set();
  let mesh=null,cancel=null,last=0,serial=0,disposed=false;
  const worldPosition=new T.Vector3();
  const cap=(list,value,limit)=>{if(list.length>=limit)list.shift();list.push(value);};
  function make() {
    if(mesh||disposed||world.headless)return;
    const capacity=MAX_WAKES*12+MAX_DROPS*6+MAX_RIPPLES*16*6+MAX_STREAMS*18;
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(capacity*3),3).setUsage(T.DynamicDrawUsage));
    geometry.setAttribute('color',new T.BufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage));
    geometry.setDrawRange(0,0);
    const material=new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true});
    mesh=new T.Mesh(geometry,material); mesh.name='Water surface accents'; mesh.frustumCulled=false;mesh.raycast=()=>{};
    world.add(mesh);
    last=world.time;cancel=world.every(.05,update);
  }
  function ripple({at,radius=1,duration=.8}={}) {
    const p=xyz(at);if(!p||disposed||world.headless)return false;
    cap(ripples,{p,r:number(radius,1,.1,12),life:number(duration,.8,.2,4),start:world.time},MAX_RIPPLES);make();return true;
  }
  function splash({at,strength=1,direction=[0,0,0],radius=.9}={}) {
    const p=xyz(at);if(!p||disposed||world.headless)return false;
    const d=xyz(direction)??[0,0,0],s=number(strength,1,0,5);
    ripple({at:p,radius:number(radius,.9,.1,8)*(1+s*.22),duration:.8});
    const count=world.graphics?.reducedMotion?0:world.graphics?.tier==='low'?4:Math.ceil(8+s*3);
    for(let i=0;i<count;i++){
      const a=(serial++*2.399963229728653)% (Math.PI*2);
      cap(drops,{p:[...p],v:[Math.cos(a)*s+clamp(d[0],-8,8)*.2,1.4+s*(.4+.6*Math.abs(Math.sin(a))),Math.sin(a)*s+clamp(d[2],-8,8)*.2],
        floor:p[1],size:.035+.025*s,life:1.3,start:world.time},MAX_DROPS);
    }
    make();return true;
  }
  function track(target,{level=0,contains=()=>true,width=1.2,minSpeed=.7,contactHeight=.65,splashOnEnter=true}={}) {
    if(disposed||typeof contains!=='function'||!(typeof level==='function'||Number.isFinite(level))||tracks.size>=MAX_TRACKS||world.headless)return {stop(){}};
    const entry={target,level,contains,width:number(width,1.2,.1,8),minSpeed:number(minSpeed,.7,.05,100),contactHeight:number(contactHeight,.65,.05,3),splashOnEnter,prev:null,wet:false,emitAt:0};
    tracks.add(entry);make();return {stop(){tracks.delete(entry);}};
  }
  // A bounded decorative flowing ribbon for streams/waterfalls. The flow itself
  // is sampled from explicit segment endpoints, not a fluid solver.
  function stream({from,to,width=.7,speed=2}={}) {
    const a=xyz(from),b=xyz(to);
    if(!a||!b||disposed||world.headless||streams.size>=MAX_STREAMS||Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])<.01)return {stop(){}};
    const e={a,b,w:number(width,.7,.1,12),speed:number(speed,2,.1,20),last:world.time};streams.add(e);make();
    return {stop(){streams.delete(e);}};
  }
  function update() {
    const now=world.time,dt=clamp(now-last,0,.1);last=now;
    const reduced=!!world.graphics?.reducedMotion;
    for(const e of tracks) {
      const source=typeof e.target==='function'?e.target():e.target;
      const q=xyz(source?.isObject3D?source.getWorldPosition(worldPosition):source?.pos??source?.position??source);
      if(!q){e.prev=null;e.wet=false;continue;}
      const y=levelAt(e.level,q[0],q[2]),wet=y!==null&&e.contains(q[0],q[2])&&Math.abs(q[1]-y)<=e.contactHeight;
      const prev=e.prev,eWasWet=e.wet;e.prev=q;e.wet=wet;
      if(!wet||!prev||dt<=0)continue;
      const dx=q[0]-prev[0],dz=q[2]-prev[2],dist=Math.hypot(dx,dz);
      if(dist>8)continue; // don't draw through teleports
      if(!eWasWet&&e.splashOnEnter)splash({at:[q[0],y,q[2]],strength:1.2});
      if(reduced||dist/dt<e.minSpeed||now<e.emitAt)continue;
      e.emitAt=now+.12;
      cap(wakes,{p:[q[0],y,q[2]],dx:dx/dist,dz:dz/dist,w:e.width,life:2,start:now},MAX_WAKES);
    }
    for(const e of streams) if(e.a[1]-e.b[1]>.5&&!reduced&&now-e.last>.4){
      e.last=now;splash({at:e.b,strength:.7,radius:e.w});
    }
    for(let i=drops.length-1;i>=0;i--){
      const d=drops[i];d.v[1]-=9.8*dt;d.p=d.p.map((v,j)=>v+d.v[j]*dt);
      if(now-d.start>d.life||d.p[1]<d.floor||reduced)drops.splice(i,1);
    }
    for(const list of [wakes,ripples])for(let i=list.length-1;i>=0;i--)if(now-list[i].start>=list[i].life||(reduced&&list===wakes))list.splice(i,1);
    if(!mesh)return;
    let n=0;const p=mesh.geometry.attributes.position,c=mesh.geometry.attributes.color;
    const v=(a,alpha,tint)=>{p.setXYZ(n,...a);c.setXYZW(n,...tint,alpha);n++;};
    const white=[.9,.97,1],foam=[.69,.86,.95];
    const quad=(a,b,cc,d,alpha,tint=white)=>{for(const q of [a,b,cc,a,cc,d])v(q,alpha,tint);};
    for(const e of ripples){
      const t=(now-e.start)/e.life,r=e.r*(reduced?.6:.15+.85*t),a=(1-t)*.65;
      for(let i=0;i<16;i++){
        const make=(j,s)=>[e.p[0]+Math.cos(j*Math.PI/8)*r*s,e.p[1]+.035,e.p[2]+Math.sin(j*Math.PI/8)*r*s];
        quad(make(i,.93),make(i,1),make(i+1,1),make(i+1,.93),a);
      }
    }
    for(const e of wakes){
      const t=(now-e.start)/e.life,a=(1-t)*.75;
      for(const side of [-1,1]){
        const pos=(back,lateral)=>[e.p[0]-e.dx*back-e.dz*lateral*side,e.p[1]+.045,e.p[2]-e.dz*back+e.dx*lateral*side];
        const back=.25+t*1.5,spread=e.w*(.3+.8*t);
        quad(pos(back,spread-.11),pos(back,spread+.11),pos(back+.8,spread+.42),pos(back+.8,spread+.27),a,foam);
      }
    }
    const right=world.camera?.quaternion?new T.Vector3(1,0,0).applyQuaternion(world.camera.quaternion):new T.Vector3(1,0,0);
    for(const e of drops){const s=e.size,[x,y,z]=e.p,dx=right.x*s,dz=right.z*s;
      quad([x-dx,y,z-dz],[x,y-s,z],[x+dx,y,z+dz],[x,y+s,z],.8);}
    for(const e of streams){
      const dx=e.b[0]-e.a[0],dz=e.b[2]-e.a[2],h=Math.hypot(dx,dz),sx=h?-dz/h:1,sz=h?dx/h:0;
      const point=(t,s)=>[e.a[0]+dx*t+sx*e.w*s,e.a[1]+(e.b[1]-e.a[1])*t+.03,e.a[2]+dz*t+sz*e.w*s];
      quad(point(0,-.5),point(0,.5),point(1,.5),point(1,-.5),.38,foam);
      for(let i=0;i<2;i++){
        const t=reduced?(i+.2)/2:(now*e.speed*.25+i*.5)%1;
        quad(point(t,-.24),point(t,.24),point(Math.min(1,t+.12),.24),point(Math.min(1,t+.12),-.24),.6);
      }
    }
    mesh.geometry.setDrawRange(0,n);p.needsUpdate=true;c.needsUpdate=true;
    if(!tracks.size&&!streams.size&&!wakes.length&&!drops.length&&!ripples.length)release();
  }
  function release(){cancel?.();cancel=null;if(mesh){world.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();mesh=null;}}
  function dispose(){disposed=true;tracks.clear();streams.clear();wakes.length=drops.length=ripples.length=0;release();}
  return Object.freeze({ripple,splash,track,stream,stats:()=>({tracks:tracks.size,streams:streams.size,wakes:wakes.length,drops:drops.length,ripples:ripples.length,vertices:mesh?.geometry.drawRange.count??0}),dispose});
}
