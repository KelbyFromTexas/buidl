// Authored spatial rhythms for a small playable slice, not a world generator or a collider.
// Coordinates in the public plan are world-space [x,z]; all heights are sampled at composition time.
const TAU = Math.PI * 2;
const RECIPES = {
  'pilgrim-pass': {
    title: 'The Split Meridian', genre: 'exploration / traversal',
    colors: [0x455865,0xc3a886,0xf1b64f], width: 1.85, sight: 1.1,
    route: [[0,12],[-3,6],[-4,0],[2,-6],[3,-12],[0,-18]],
    focus: [0,-25], height: 7.6, radius: 3.6,
    beats: [
      ['threshold',0,'A broken pair of waystones frames the first turn.'],
      ['reveal',2,'The low saddle opens onto a split meridian wheel.'],
      ['turn',3,'Repaired survey marks point across the old wash.'],
      ['payoff',5,'The last intact inscription sits beneath the wheel.']
    ],
    side: [[-10,5,1.5],[10,3,1.05],[-12,-8,1.85],[12,-11,1.6],[-10,-21,1.4],[11,-24,1.1]],
    grades: [[-5,1,11,12,2.65],[4,-11,12,9,-.7],[0,-23,10,9,1.3]],
    pockets: [[-10,-2],[10,-4]], motif: 'survey cairns and broken lintels'
  },
  'signal-circuit': {
    title:'The Last Signal', genre:'racing / time trial',
    colors:[0x2f454f,0xd0cfba,0xff763c], width: 2.4, sight: 1.15,
    route:[[0,13],[0,6],[3,-1],[-2,-7],[-3,-12],[0,-18]],
    focus:[0,-25], height:6.7, radius:4.3,
    beats:[
      ['threshold',0,'The pit exit narrows attention to the first timing mark.'],
      ['reveal',1,'Signal fins repeat along the outside of the chicane.'],
      ['turn',3,'Counterweighted crash cushions show the hard braking line.'],
      ['payoff',5,'A three-lens timing gantry crowns the finish.']
    ],
    side:[[-9,7,1.05],[10,5,1.15],[-10,-2,1.1],[12,-7,1.45],[-12,-13,1.5],[10,-18,1.25]],
    grades: [[7,0,9,10,1.35],[-8,-9,8,9,1.1],[0,-19,14,9,.65]],
    pockets:[[-12,2],[12,-13]], motif:'pit shelters and chamfered signal fins'
  },
  'glasshouse-court': {
    title:'The Rain Clock', genre:'cozy / puzzle',
    colors:[0x3b625c,0xc7bda1,0xe6a45e], width:1.75, sight:1.05,
    route:[[0,11],[3,6],[4,0],[0,-6],[-3,-11],[0,-16]],
    focus:[0,-22], height:6.2, radius:3.25,
    beats:[
      ['threshold',0,'Two empty nurseries flank the path into the garden.'],
      ['reveal',2,'Open planting beds expose the broken irrigation wheel.'],
      ['turn',3,'Capped pipes give way to the one working channel.'],
      ['payoff',5,'The rain clock is framed by the surviving iron ribs.']
    ],
    side:[[-10,6,1.2],[11,5,1.1],[-11,-4,1.25],[12,-5,1.45],[-10,-15,1.45],[10,-17,1.12]],
    grades: [[0,-5,11,11,-.85],[-9,-12,8,10,.66],[7,2,8,9,.46]],
    pockets:[[-11,1],[11,-11]], motif:'vaulted frames and terraced nursery beds'
  }
};
export const LEVEL_RECIPES = Object.freeze(Object.keys(RECIPES));
const finite = (v,fallback=0)=>Number.isFinite(v)?v:fallback;
function rng(seed) {
  let n=seed>>>0;
  return () => {n=Math.imul(n,1664525)+1013904223>>>0; return n/4294967296;};
}
function segmentDistance(p,a,b){
  const x=b[0]-a[0], z=b[1]-a[1], along=Math.min(1,Math.max(0,((p[0]-a[0])*x+(p[1]-a[1])*z)/(x*x+z*z || 1)));
  return Math.hypot(p[0]-a[0]-along*x,p[1]-a[1]-along*z);
}
function makePlan(kind, options) {
  if(!Object.hasOwn(RECIPES,kind)) throw new RangeError('Unknown level recipe');
  const coord=v=>Math.max(-1e5,Math.min(1e5,finite(v)));
  const spec=RECIPES[kind], ox=coord(options.origin?.[0]), oz=coord(options.origin?.[1]), h=finite(options.heading)%TAU;
  const sin=Math.sin(h), cos=Math.cos(h), place=([x,z])=>[ox+x*cos+z*sin,oz-x*sin+z*cos];
  const detail=['low','balanced','high'].includes(options.detail)?options.detail:'balanced';
  const max={low:5,balanced:12,high:22}[detail], random=rng(finite(options.seed,73));
  const route=spec.route.map(place), focus=place(spec.focus), start=route[0], objective=route.at(-1);
  const pockets=spec.pockets.map(at=>({at:place(at),radius:1.45}));
  const protectedSite=(p,r)=> route.some((a,i)=>i && segmentDistance(p,route[i-1],a)<spec.width+r) ||
    segmentDistance(p,start,focus)<spec.sight+r || Math.hypot(p[0]-objective[0],p[1]-objective[1])<3.3+r ||
    Math.hypot(p[0]-focus[0],p[1]-focus[1])<spec.radius+r ||
    pockets.some(s=>Math.hypot(p[0]-s.at[0],p[1]-s.at[1])<s.radius+r);
  const sides=spec.side.map(([x,z,scale],i)=>({at:place([x,z]),scale,heading:h+(x>0?-1:1)*(.12+.055*(i%3)),radius:scale*2.1}));
  const trim=[];
  for(let i=0;i<max*12 && trim.length<max;i++){
    const x=(random()<.5?-1:1)*(4+random()*10), z=11-random()*32;
    const p=place([x,z]), scale=.35+random()*.45, r=scale*1.45;
    if(protectedSite(p,r)||[...sides,...trim].some(s=>Math.hypot(p[0]-s.at[0],p[1]-s.at[1])<r+s.radius+.3))continue;
    trim.push({at:p,scale,heading:h+random()*TAU,radius:r});
  }
  return {recipe:kind,title:spec.title,genre:spec.genre,heading:h,detail,colors:spec.colors.map((c,i)=>{
    const v=options.colors?.[i]; return Number.isInteger(v)&&v>=0&&v<=0xffffff?v:c;
  }),route,start,objective,clearRadius:spec.width,objectiveClearRadius:3.3,
    landmark:{at:focus,height:spec.height,radius:spec.radius}, sightline:{from:start,to:focus,radius:spec.sight},
    camera:{from:place([1.2,spec.route[0][1]+5]),eyeHeight:3.4,lookAt:focus,lookHeight:3.2},
    beats:spec.beats.map(([role,index,description])=>({role,at:[...route[index]],description})),
    grades:spec.grades.map(([x,z,rx,rz,rise])=>({at:place([x,z]),rx,rz,rise})),
    // Beyond the playable slice. Two skyline wings leave a gap behind the landmark.
    backdrop:[[-18,-31,1,1],[19,-35,1.1,-1],[-27,-43,1.35,1],[29,-48,1.5,-1]].map(([x,z,scale,side])=>({at:place([x,z]),heading:h,scale,side})),
    pockets,sides,trim, motif:spec.motif};
}
// Optional ground profile. Never installs physics or a floor by itself. Use the *same*
// function for the rendered terrain and world.ground so collision and visible elevation agree.
// Smooth compact supports (zero slope at the ridge center and at each outer edge).
function grade(plan,x,z){
  if(!Number.isFinite(x)||!Number.isFinite(z))return 0;
  let y=0; const co=Math.cos(plan.heading),si=Math.sin(plan.heading);
  for(const b of plan.grades){
    const dx=x-b.at[0],dz=z-b.at[1],u=(dx*co-dz*si)/b.rx,v=(dx*si+dz*co)/b.rz;
    const t=1-u*u-v*v;if(t>0)y+=b.rise*t*t;
  }
  return y;
}
// Compact transform-and-bake writer. A whole arrangement always uses at most two draws (lit body
// and unlit signal markings); there is no animation loop, light, broad-phase collider or texture readback.
function buildMeshes(w,plan){
  const T=w.THREE, [dark,pale,accent]=plan.colors;
  const group=new T.Group(); group.name='Levelcraft: '+plan.title; group.userData.scenery=true;
  const bins=[{p:[],n:[],c:[]},{p:[],n:[],c:[]}], mat4=new T.Matrix4(), nm=new T.Matrix3(), o=new T.Object3D(), v=new T.Vector3(), c=new T.Color();
  const geos={block:new T.BoxGeometry(1,1,1), pillar:new T.CylinderGeometry(.42,.5,1,6),
    plate:new T.CylinderGeometry(.44,.5,1,8), rock:new T.DodecahedronGeometry(.5,0),
    disc:new T.CylinderGeometry(.5,.5,1,16), hoop:new T.TorusGeometry(.5,.036,5,28),
    rib:new T.TorusGeometry(.5,.026,4,18,Math.PI)};
  let frame=new T.Matrix4(); const yAxis=new T.Vector3(0,1,0);
  function site(p,yaw,scale=1){
    const y=w.groundAt(...p);
    if(!Number.isFinite(y))return false;
    frame=new T.Matrix4().makeRotationAxis(yAxis,yaw).scale(new T.Vector3(scale,scale,scale)).setPosition(p[0],y,p[1]);
    return true;
  }
  function part(id,color,pos,size,rot=[],signal=false){
    const g=geos[id],b=bins[signal?1:0]; o.position.set(...pos); o.rotation.set(rot[0]||0,rot[1]||0,rot[2]||0); o.scale.set(...size);o.updateMatrix();
    mat4.multiplyMatrices(frame,o.matrix);nm.getNormalMatrix(mat4);c.setHex(color);
    const p=g.attributes.position,n=g.attributes.normal,end=g.index?.count??p.count;
    for(let i=0;i<end;i++){const j=g.index?g.index.getX(i):i;
      v.fromBufferAttribute(p,j).applyMatrix4(mat4);b.p.push(v.x,v.y,v.z);
      v.fromBufferAttribute(n,j).applyNormalMatrix(nm);b.n.push(v.x,v.y,v.z);b.c.push(c.r,c.g,c.b);
    }
  }
  const block=(col,x,y,z,a,b,d,rz=0,glow=false)=>part('block',col,[x,y,z],[a,b,d],[0,0,rz],glow);
  const pillar=(col,x,y,z,a,b,d,rz=0)=>part('pillar',col,[x,y,z],[a,b,d],[0,0,rz]);
  const hoop=(col,x,y,z,s,ang=0)=>part('hoop',col,[x,y,z],[s,s,s],[0,ang,0]);
  const blend=(a,b,f)=>new T.Color(a).lerp(new T.Color(b),f).getHex();
  const mid=blend(dark,pale,.18),soft=blend(dark,pale,.40),light=blend(pale,0xffffff,.16);
  // Compose depth as silhouettes, not uniform scatter. Safe behind the goal and outside the sightline.
  for(const d of plan.backdrop){if(!site(d.at,d.heading,d.scale))continue;
    if(plan.recipe==='pilgrim-pass'){
      for(let i=0;i<4;i++){
        const x=(i-1.5)*2.2,y=3.7+Math.sin(i*2+d.side)*2.2;
        part('rock',i%2?soft:mid,[x,y*.34,-i*.68],[5.8,y*1.62,4.8],[0,i*.74,.12*d.side]);
        part('rock',pale,[x+.15,y*.95,-i*.68],[2.2,.8+i*.16,2.25],[0,.5*i,.13]);
      }
    }else if(plan.recipe==='signal-circuit'){
      for(let i=0;i<3;i++)block(i===2?soft:mid,0,.35+i*.4,-i*.78,11.6,.65+i*.8,.93);
      for(const x of [-4.9,-2.45,0,2.45,4.9]){block(dark,x,2.73,-2.6,.16,5.46,.22);block(pale,x,4.86,-1.35,.14,.18,3);}
      block(mid,0,5.5,-1.65,12.2,.24,3.7);block(accent,0,5.38,.18,12.2,.21,.15);
      for(let i=0;i<8;i++)block(i%3?dark:pale,i*1.22-4.3,1.72,-1.55,.88,.75,.25);
    }else{
      // Broken cold-frame galleries: regular bays, interrupted roofline, no opaque glass walls.
      for(let i=0;i<4;i++){const x=(i-1.5)*2;
        for(const z of [-1.5,1.5])pillar(mid,x,1.6,z,.22,3.2,.22);
        if(i!==2){block(soft,x,3.68,-.75,.17,.17,1.98);part('rib',mid,[x,3.15,0],[3,3,3],[0,Math.PI/2,0]);}
      }
      for(const z of [-1.5,1.5]){
        block(pale,0,.32,z,7.6,.64,.62);block(dark,0,3.13,z,7.4,.18,.21);
      }
      block(mid,-1,4.64,0,5.3,.14,.16);
    }
  }
  if(site(plan.landmark.at,plan.heading)){
    if(plan.recipe==='pilgrim-pass'){
      part('plate',dark,[0,.32,0],[6.4,.64,3.3]);part('plate',pale,[0,.69,0],[5.7,.19,3.10]);
      for(const x of [-1,0,1])block(accent,x,.82,.97,.55,.07,.14);
      for(const s of [-1,1]){
        pillar(pale,s*2.05,2.65,0,1.15,5,1.6,s*-.11);
        block(dark,s*2.03,2.25,.52,.24,2.6,.22,s*-.11);
        block(accent,s*1.86,4.75,.45,.48,.16,.4,0,true);
      }
      // Index teeth and narrow meridian sighting slits give the wheel an authored function.
      for(let j=0;j<16;j++){const a=j*TAU/16;block(j%4?mid:accent,Math.sin(a)*2.32,4.35+Math.cos(a)*2.32,.09,.09,j%4?.19:.37,.20,-a);}
      hoop(accent,0,4.35,0,4.75);hoop(dark,0,4.35,0,3.7,.48);
      part('rock',pale,[0,4.35,0],[.72,3,.7]);part('rock',accent,[0,6.85,0],[.58,1.45,.55]);
    }else if(plan.recipe==='signal-circuit'){
      for(const s of [-1,1]){block(dark,s*3.35,2.85,0,.85,5.7,1.65,s*.055);
        block(pale,s*3.35,1,0,1.5,2,1.8); block(accent,s*3.35,1.7,.92,1.12,.28,.08,0,true);}
      for(const x of [-3.3,3.3]){for(let j=0;j<3;j++)block(dark,x,.66+j*.35,.94,1.18,.09,.085);
        block(pale,x,4.03,-.53,1.65,.22,1.95);block(mid,x,4.41,-.53,.19,1.6,.18,x*.22);}
      block(dark,0,5.83,0,8,1.4,1.45);block(pale,0,6.62,0,8.1,.16,1.55);
      for(const x of [-2.7,2.7])for(let i=0;i<3;i++)block(mid,x,5.51+i*.26,.78,.63,.09,.10);
      for(const x of [-1.7,0,1.7]){
        part('disc',pale,[x,5.83,.76],[.99,.16,.99],[Math.PI/2,0,0]);
        part('disc',accent,[x,5.83,.88],[.7,.1,.7],[Math.PI/2,0,0],true);
      }
    }else{
      for(const z of [-1.1,1.1]){
        for(const x of [-2.6,2.6])pillar(dark,x,1.6,z,.28,3.2,.28);
        part('rib',dark,[0,3.18,z],[5.2,5.2,5.2]);
      }
      for(const x of [-1.9,0,1.9])block(dark,x,3.18+Math.sqrt(2.6**2-x*x),0,.12,.12,2.3);
      pillar(pale,0,1.08,0,1.4,2.16,1.6);
      hoop(accent,0,3.15,.35,3.37);part('disc',dark,[0,3.15,.35],[.56,.53,.56],[Math.PI/2,0,0]);
      for(let i=0;i<8;i++){let a=i*Math.PI/4;block(pale,Math.sin(a)*.88,3.15+Math.cos(a)*.88,.35,.15,1.6,.12,-a);
        block(mid,Math.sin(a)*1.59,3.15+Math.cos(a)*1.59,.35,.52,.22,.62,-a);}
      for(const x of [-2.35,2.35]){part('plate',pale,[x,.18,0],[1.35,.36,1.62]);hoop(accent,x,1.88,0,.61);}
      for(const z of [2,2.45,2.9])block(mid,0,.14,z,.95,.27,.42);
    }
  }
  for(const [index,s] of plan.sides.entries()){if(!site(s.at,s.heading,s.scale))continue;
    if(plan.recipe==='pilgrim-pass'){
      part('rock',dark,[0,.69,0],[3.25,1.8,2.4]); part('rock',pale,[-.3,1.64,0],[2.2,1.14,1.4],[0,.4,-.14]);
      if(index%3===0){pillar(mid,.2,2.54,0,.68,1.46,.81,-.12);part('rock',light,[.24,3.36,0],[.75,.76,.83]);
        for(const y of [2.12,2.39,2.66])block(accent,.15,y,.37,.43,.07,.09,-.12,true);}
      else {part('rock',mid,[.62,1.91,-.2],[1.4,.83,1.28],[0,.35,.21]);}
      for(let j=0;j<3;j++)part('rock',j%2?pale:mid,[-.7+j*.45,.24,.72+j*.14],[.55,.51,.43],[0,j,.2]);
    }else if(plan.recipe==='signal-circuit'){
      block(dark,0,.34,0,2.3,.68,1.5);block(pale,.1,1.38,0,.65,2.18,.62,-.28);
      block(accent,.4,2.17,.25,.68,.5,.25,-.28,true);block(dark,-.78,.63,-.1,.47,.35,1.35);
      if(index%2===0){for(const x of [-.86,.86])for(let j=0;j<2;j++){
        part('hoop',dark,[x,.64+j*.25,-.43],[.72,.72,.72],[Math.PI/2,0,0]);}
        block(pale,0,1.36,.43,.55,.12,.12,-.28);}
      else {for(let j=0;j<3;j++)block(mid,-.68,.57+j*.20,.26,.48,.11,.7);}
    }else{
      part('plate',pale,[0,.26,0],[3,.53,2.5]);part('plate',dark,[0,.59,0],[2.42,.38,1.94]);
      for(const [x,z,h] of [[-.55,.1,.95],[.28,-.15,1.42],[.7,.35,.69]]){
        part('rock',dark,[x,.72+h*.45,z],[.66,h,.72],[0,x,-x*.26]);
        part('rock',index%2?accent:light,[x-h*.09,.83+h*.84,z],[.34,.5,.38]);
        for(const sign of [-1,1])part('rock',soft,[x+sign*.24,.80+h*.38,z+.05],[.27,.62,.33],[.12,0,-sign*.62]);}
      for(const x of [-1.13,1.13])pillar(mid,x,.5,.55,.14,.95,.14);
    }
  }
  for(const s of plan.trim){if(!site(s.at,s.heading,s.scale))continue;
    if(plan.recipe==='pilgrim-pass'){part('rock',pale,[0,.32,0],[1.8,.85,1.18]);part('rock',dark,[.38,.76,.1],[1,.44,.73]);}
    else if(plan.recipe==='signal-circuit'){block(dark,0,.2,0,1.65,.4,.85);block(accent,0,.42,0,1.26,.09,.62);}
    else {part('plate',pale,[0,.18,0],[1.58,.36,1.25]);part('rock',dark,[0,.55,0],[.96,.81,.99]);}
  }
  // Small, flush shoulder marks read without turning the level into a glowing dotted line.
  // Keep them outside the gait lane. If one overhangs a steep surface or void, omit it.
  for(let i=1;i<plan.route.length;i++){
    const a=plan.route[i-1], b=plan.route[i], dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz), yaw=Math.atan2(dx,dz);
    for(const side of [-1,1]){
      const x=(a[0]+b[0])*.5+side*dz/len*(plan.clearRadius+.3), z=(a[1]+b[1])*.5-side*dx/len*(plan.clearRadius+.3);
      const y=w.groundAt(x,z);
      if(!Number.isFinite(y)||![-.72,.72].every(d=>Math.abs(w.groundAt(x+d*dx/len,z+d*dz/len)-y)<.08)||!site([x,z],yaw))continue;
      block(pale,0,.025,0,.3,.045,1.45);block(accent,0,.052,.48,.19,.018,.37,0,true);
    }
  }
  for(const g of Object.values(geos))g.dispose();
  for(let i=0;i<bins.length;i++){const b=bins[i]; if(!b.p.length)continue;
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(b.p,3));g.setAttribute('normal',new T.Float32BufferAttribute(b.n,3));
    g.setAttribute('color',new T.Float32BufferAttribute(b.c,3));g.computeBoundingSphere();
    const mat=i?new T.MeshBasicMaterial({vertexColors:true}):new T.MeshStandardMaterial({vertexColors:true,roughness:.76});
    const mesh=new T.Mesh(g,mat);mesh.name=i?'Signal inlays':'Architecture and set dressing';mesh.receiveShadow=!i;
    group.add(mesh);
  }
  return group;
}
export function createLevelcraft(world){
  const active=new Set();
  function plan(kind,options={}){return makePlan(kind,options);}
  return {recipes:LEVEL_RECIPES,plan,grade,dispose(){for(const cleanup of active)cleanup();},
    compose(kind, options={}){
      if(active.size>=8)throw new RangeError('Dispose old level compositions before creating more');
      const p=plan(kind,{...options,detail:options.detail??world.graphics?.tier});
      const object=buildMeshes(world,p); world.add(object);let disposed=false;
      const dispose=()=>{if(disposed)return;disposed=true;active.delete(dispose);world.remove(object);
        for(const child of object.children){child.geometry.dispose();child.material.dispose();}object.clear();};
      active.add(dispose);return {plan:p,object,dispose};
    }
  };
}
