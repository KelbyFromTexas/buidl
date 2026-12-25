// Original ready-to-place set dressing. Y-up, metres, fronts face -Z; base anchors are at ground level.
// Decorative only: add collisions or gameplay separately. Models are baked once per used type and world.
const entries = [
  ['ridge-arch','highland','architecture','Trailhead arch with pegged lintel and a carved brass sun'],
  ['trail-lantern','highland','prop','Hanging six-pane lantern with a shepherd-hook bracket'],
  ['field-pack','highland','accessory','Waxed canvas hiking pack with bedroll and brass closures'],
  ['cedar','highland','environment','Wind-bent alpine cedar with layered asymmetric needle fans'],
  ['signal-pylon','relay','prop','Ceramic field receiver with an offset mast and signal bands'],
  ['relay-case','relay','prop','Octagonal equipment case with raised corner guards and latches'],
  ['visor-helm','relay','accessory','Pilot helmet with wraparound visor slit and side couplings'],
  ['conduit-gate','relay','architecture','A segmented transit gate with cable ribs and inset status strips'],
  ['tide-arch','tidal','architecture','Twin eroded basalt uprights carrying a suspended tide bell'],
  ['reef-fan','tidal','environment','Sea fan with curved branching coral and a basalt holdfast'],
  ['tide-buoy','tidal','prop','Seal-ringed navigation float with cage, beacon and rope eye'],
  ['shell-satchel','tidal','accessory','Scalloped diver pouch with stitched webbing and coil closure'],
];
export const PROP_CATALOG = Object.freeze(entries.map(([id, family, category, description]) =>
  Object.freeze({id, family, category, description})));
const known = new Set(PROP_CATALOG.map(e => e.id));
const palette = {
  bark:['wood',0x744637], timber:['wood',0xad7751], brass:['brushedMetal',0xc19156], amber:['ceramic',0xffcd71],
  pine:['cloth',0x25574e], tip:['cloth',0x4b7e64], canvas:['cloth',0x637660], saddle:['cloth',0x976649], strap:['rubber',0x493f37],
  shale:['stone',0x576572], alloy:['brushedMetal',0x9aa6a9], enamel:['paintedMetal',0xe58b45],
  ink:['rubber',0x263748], cyan:['ceramic',0x84e0d4], ivory:['ceramic',0xd9d2af],
  basalt:['stone',0x515b68], copper:['brushedMetal',0xb87951], kelp:['cloth',0x4c827a],
  shell:['ceramic',0xd7ae88], coral:['stone',0xb96756],
};
const TAU = Math.PI * 2;
const num = (v, d=0) => Number.isFinite(v) ? v : d;

// Geometry is authored per silhouette and manufactured into one buffer per surface, not one draw per detail.
function bake(T, id) {
  const buckets = new Map();
  const V=(v)=>new T.Vector3(...v);
  const add=(mat,g,p=[0,0,0],r=[0,0,0],s=[1,1,1])=>{
    const matrix = new T.Matrix4().compose(V(p),new T.Quaternion().setFromEuler(new T.Euler(...r)),V(s));
    g.applyMatrix4(matrix);
    const b=buckets.get(mat)??{p:[],n:[],u:[]}; buckets.set(mat,b);
    const {position:a,normal:n,uv:uv}=g.attributes, idx=g.index;
    for(let j=0,len=idx?idx.count:a.count;j<len;j++){
      const i=idx?idx.getX(j):j;
      b.p.push(a.getX(i),a.getY(i),a.getZ(i));b.n.push(n.getX(i),n.getY(i),n.getZ(i));b.u.push(uv.getX(i),uv.getY(i));
    }
    g.dispose();
  };
  const cut=(m,points,z,d,bevel=.025)=>{const s=new T.Shape(); points.forEach(([x,y],i)=>i?s.lineTo(x,y):s.moveTo(x,y));s.closePath();
    add(m,new T.ExtrudeGeometry(s,{depth:d,steps:1,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel,bevelSegments:1,curveSegments:6}),[0,0,z]);};
  const orb=(m,p,s,r=[0,0,0])=>add(m,new T.SphereGeometry(1,12,8),p,r,s);
  const drum=(m,p,h,rt,rb,n=12,s=[1,1,1],r=[0,0,0])=>add(m,new T.CylinderGeometry(rt,rb,h,n),p,r,s);
  const tor=(m,p,r,t,rot=[0,0,0],scale=[1,1,1])=>add(m,new T.TorusGeometry(r,t,6,20),p,rot,scale);
  const tube=(m,pts,rad,segments=12)=>{
    const curve=new T.CatmullRomCurve3(pts.map(V),false,'centripetal');
    add(m,new T.TubeGeometry(curve,segments,rad,6,false));
  };
  const pole=(m,a,b,ra,rb,n=8)=>{const A=V(a),B=V(b),dir=B.clone().sub(A),h=dir.length();
    const g=new T.CylinderGeometry(rb,ra,h,n);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize()));
    add(m,g,A.lerp(B,.5).toArray());};
  const box=(m,p,s,r=[0,0,0])=>add(m,new T.BoxGeometry(...s),p,r);
  const ringY=[Math.PI/2,0,0],ringX=[0,Math.PI/2,0];
  const mirror=(pts,side)=>pts.map(([x,y])=>[side*x,y]);

  if(id==='ridge-arch'){
    for(const side of [-1,1]){
      const x=1.57*side;
      cut('shale',mirror([[1.14,.03],[1.99,.03],[1.87,.57],[1.51,.79],[1.19,.56]],side),-.42,.84,.045);
      pole('timber',[x,.45,0],[x-.11*side,3.24,0],.225,.18,8);
      pole('bark',[x,2.12,0],[side*.75,3.06,0],.1,.13,7);
      for(const y of [.81,2.8]) drum('brass',[x-(y-.45)*.04*side,y,0],.075,.23,.225,8);
    }
    cut('timber',[[-1.96,3.07],[-1.88,3.35],[-.76,3.47],[0,3.61],[.77,3.47],[1.88,3.35],[1.99,3.07],[0,3.16]],-.22,.44,.035);
    drum('brass',[0,3.36,-.27],.07,.17,.17,12,[1,1,1],ringY);
    for(let i=0;i<6;i++){const a=i*TAU/6;box('brass',[Math.sin(a)*.235,3.36+Math.cos(a)*.235,-.265],[.04,.095,.04],[0,0,-a]);}
  } else if(id==='trail-lantern'){
    drum('shale',[0,.12,0],.24,.24,.31,8);pole('timber',[0,.14,0],[0,2.02,0],.11,.072);
    tube('brass',[[0,1.8,0],[.06,2.06,0],[.29,2.14,0],[.49,2.06,0],[.48,1.92,0]],.033);
    tor('brass',[.48,1.88,0],.09,.016);
    drum('bark',[.48,1.71,0],.15,.07,.245,6);drum('amber',[.48,1.43,0],.4,.179,.144,6);
    drum('brass',[.48,1.2,0],.085,.184,.13,6);
    for(let i=0;i<6;i++){let a=i*TAU/6;pole('bark',[.48+.145*Math.sin(a),1.22,.145*Math.cos(a)],[.48+.184*Math.sin(a),1.65,.184*Math.cos(a)],.015,.017,5);}
  } else if(id==='field-pack'||id==='shell-satchel'){
    const tidal=id==='shell-satchel',main=tidal?'kelp':'canvas',trim=tidal?'copper':'brass',lid=tidal?'shell':'saddle';
    orb(main,[0,.303,0],[.27,.302,.15]);
    if(tidal){
      // A scalloped shell flap with a flared edge and radiating ribs; not another square field pack.
      cut(lid,[[-.038,.30],[-.17,.345],[-.269,.438],[-.263,.486],[-.218,.484],[-.203,.541],[-.156,.529],[-.122,.578],[-.07,.56],[-.025,.601],[.023,.578],[.071,.601],[.123,.552],[.166,.558],[.204,.512],[.247,.51],[.267,.446],[.174,.351],[.038,.30]],-.150,.101,.010);
      tube(trim,[[-.21,.37,-.006],[-.293,.28,-.01],[-.28,.117,-.016],[-.164,.09,-.005]],.014);
    }else{
      cut(main,[[-.18,.071],[-.202,.116],[-.192,.245],[-.169,.266],[.169,.266],[.192,.24],[.202,.114],[.174,.071]],-.158,.12,.022);
      cut(lid,[[-.23,.435],[-.20,.515],[.175,.505],[.23,.444],[.197,.350],[.061,.294],[-.059,.294],[-.204,.351]],-.147,.125,.025);
      // Saddle seam and flap piping are part of the silhouette at the scale of a character's back.
      tube('strap',[[-.20,.39,-.174],[-.177,.35,-.174],[0,.309,-.174],[.178,.351,-.174],[.20,.389,-.174]],.007);
    }
    for(const side of [-1,1]){
      const x=side*.145;tube('strap',[[x,.16,.08],[x,.125,.23],[x,.34,.24],[x,.46,.105]],.024,9);
      box('strap',[x,.345,-.17],[.036,.19,.021],[-.15,0,0]);tor(trim,[x,.29,-.184],.029,.007,[0,0,0],[.78,1,1]);
    }
    if(tidal){
      for(let i=-3;i<=3;i++){const x=i*.071;tube(trim,[[x,.563-.10*(Math.abs(i)/3),-.157],[x*.73,.413,-.169],[x*.26,.326,-.159]],.006,6);}
      tor(trim,[0,.29,-.188],.035,.009);
    }else{
      drum(main,[0,.53,.02],.58,.096,.096,12,[1,1,1],[0,0,Math.PI/2]);
      for(const side of [-1,1])tor('strap',[side*.168,.53,.02],.096,.013,ringX);
    }
  } else if(id==='cedar'){
    pole('bark',[0,0,0],[.19,3.64,-.08],.19,.035,8);
    for(let i=0;i<5;i++){
      const y=.81+i*.57,r=1.14-i*.16;
      for(let k=0;k<5;k++){
        const a=(k/5+i*.084)*TAU,v=.84+.17*Math.sin(k*4+i),end=[.07+Math.cos(a)*r*v,y+.07,Math.sin(a)*r*v];
        if(i<3)pole('bark',[.07,y+.31,0],end,.055,.02,5);
        // Build a flattened, forked sweep, crest down its spine, long drooping tips.
        // Ring centres follow the bough away from the trunk. Not a stack of complete cone meshes.
        const sections=[[0,.05,.43],[.25,.24,.34],[.40,.39,.23],[.51,.24,.19],[.66,.32,.16],[.74,.20,.11],[.84,.23,.065],[1,.024,-.02]];
        const pos=[],uv=[],idx=[];
        for(const [j,[along,width,dy]] of sections.entries()){
          const x=along*r*v,h=dy*(.72+r*.29);
          for(const [off,up] of [[-width,-.028],[0,width*.62],[width,-.028],[0,-width*.28]]){
            pos.push(x,h+up,off*r);uv.push(along,off+.5);
          }
          if(j>0)for(let n=0;n<4;n++){const old=(j-1)*4,cur=j*4,h=(n+1)%4;idx.push(old+n,old+h,cur+n,old+h,cur+h,cur+n);}
        }
        idx.push(0,2,1,0,3,2,28,29,30,28,30,31);
        const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));geo.setIndex(idx);
        const facets=geo.toNonIndexed();geo.dispose();facets.computeVertexNormals();
        add((i+k)%4?'pine':'tip',facets,[.07,y,0],[0,-a,0]);
      }
    }
    drum('tip',[.2,3.64,-.08],.89,.01,.3,7);
  } else if(id==='signal-pylon'){
    drum('ink',[0,.16,0],.32,.4,.51,8);drum('alloy',[0,.48,0],.32,.26,.38,8);
    drum('ivory',[0,1.1,0],1.08,.245,.265,8);
    for(const y of [.62,.73,1.48,1.59])drum('enamel',[0,y,0],.049,.276,.276,8);
    pole('alloy',[0,1.55,0],[.1,2.49,0],.096,.036);
    for(let i=0;i<3;i++){const y=1.84+i*.18,r=.24-i*.044;drum('ivory',[.04+i*.018,y,0],.085,r,r*.58,12);}
    orb('cyan',[.1,2.51,0],[.068,.095,.068]);box('ink',[0,1.03,-.252],[.19,.33,.032]);
    for(const y of [.96,1.04,1.12])box('cyan',[0,y,-.273],[.119,.026,.013]);
  } else if(id==='relay-case'){
    const oct=(w,y,h,b)=>[[-w+b,y],[w-b,y],[w,y+b],[w,y+h-b],[w-b,y+h],[-w+b,y+h],[-w,y+h-b],[-w,y+b]];
    cut('ink',oct(.53,.025,.59,.084),-.31,.62);cut('enamel',oct(.50,.30,.30,.059),-.32,.64);
    for(const x of [-.33,.33]){
      box('ink',[x,.60,0],[.065,.036,.65]);
      box('alloy',[x,.333,-.352],[.104,.146,.039]);box('ink',[x,.324,-.375],[.062,.057,.014]);
    }
    tube('ink',[[-.20,.59,0],[-.15,.72,0],[.15,.72,0],[.20,.59,0]],.031);
    box('ivory',[0,.33,-.354],[.18,.058,.014]);
    for(const x of [-.082,.0,.082])cut('ink',[[x-.04,.456],[x-.009,.492],[x+.054,.492],[x+.017,.456]],-.349,.012,.003);
  } else if(id==='visor-helm'){
    orb('ivory',[0,.205,0],[.228,.205,.218]);orb('ink',[0,.201,-.067],[.212,.133,.179]);
    cut('enamel',[[-.206,.235],[-.155,.294],[0,.31],[.155,.294],[.206,.235],[.11,.259],[-.11,.259]],-.205,.05,.009);
    for(const side of [-1,1]){
      drum('alloy',[side*.218,.174,.008],.047,.076,.076,12,[1,1,1],[0,0,Math.PI/2]);
      tor('cyan',[side*.244,.174,.008],.047,.01,ringX);
    }
    tube('cyan',[[-.133,.204,-.211],[-.04,.219,-.241],[.071,.218,-.235]],.006,8);
  } else if(id==='conduit-gate'){
    for(const side of [-1,1]){
      cut('ink',mirror([[1.37,.04],[2.22,.04],[2.1,.4],[2.1,2.55],[1.19,3.45],[.12,3.45],[.12,3.18],[1.02,3.18],[1.66,2.45],[1.66,.43]],side),-.35,.70,.04);
      cut('ivory',mirror([[1.64,.37],[2.09,.37],[2.07,2.44],[1.79,2.35]],side),-.37,.74,.016);
      cut('enamel',mirror([[1.66,2.52],[2.11,2.58],[1.23,3.49],[.03,3.49],[.03,3.20],[1.05,3.20]],side),-.36,.72,.025);
      cut('cyan',mirror([[1.81,.73],[1.9,.78],[1.92,2.22],[1.82,2.15]],side),-.397,.016,.005);
      for(const y of [.45,.53,.61])box('alloy',[1.88*side,y,-.386],[.31,.025,.026]);
    }
    box('alloy',[0,3.34,0],[.18,.34,.83]);
  } else if(id==='tide-arch'){
    for(const side of [-1,1]){
      cut('basalt',mirror([[1.03,.05],[1.94,.05],[1.79,.81],[1.88,1.64],[1.49,2.16],[1.57,2.7],[1.29,3.01],[1.12,2.55],[1.17,1.98],[.96,1.66],[1.13,1.04]],side),-.37,.74,.065);
      tube('kelp',[[1.28*side,2.67,-.39],[1.34*side,2.32,-.45],[1.12*side,1.99,-.43]],.035);
    }
    tube('copper',[[-1.37,2.73,0],[-.67,2.53,0],[0,2.49,0],[.67,2.53,0],[1.37,2.73,0]],.052);
    tor('copper',[0,2.44,0],.093,.021);drum('copper',[0,2.17,0],.38,.115,.28,12);
    tor('shell',[0,1.97,0],.265,.027,ringY);orb('copper',[0,1.93,0],[.065,.085,.065]);
  } else if(id==='reef-fan'){
    drum('basalt',[0,.105,0],.21,.30,.42,7,[1,1,.68]);tube('coral',[[0,.14,0],[.035,.49,.03],[-.06,.78,.01],[.07,1.14,-.06]],.059);
    for(const side of [-1,1])for(let i=0;i<3;i++){
      const base=.29+i*.23,w=.56-i*.115, end=[side*w,base+.43,.075*Math.cos(i+side)];
      tube('coral',[[0,base,0],[side*w*.63,base+.11,.025],end],.035-i*.004,9);
      tube('shell',[[side*w*.60,base+.105,.025],[side*w*.57,base+.25,.042],[side*w*.73,base+.39,.065]],.018,7);
      orb('shell',end,[.027,.039,.027]);
    }
  } else if(id==='tide-buoy'){
    drum('basalt',[0,.09,0],.18,.28,.34);orb('kelp',[0,.37,0],[.44,.353,.44]);
    tor('copper',[0,.37,0],.44,.027,ringY);drum('shell',[0,.68,0],.12,.21,.31);
    drum('amber',[0,.94,0],.36,.128,.124,8);
    for(let i=0;i<4;i++){const a=i*TAU/4;pole('copper',[.17*Math.sin(a),.72,.17*Math.cos(a)],[.133*Math.sin(a),1.14,.133*Math.cos(a)],.014,.014);}
    drum('copper',[0,1.16,0],.12,.09,.19,8);tor('copper',[0,1.28,0],.09,.019);
  }
  return [...buckets].map(([key,b])=>{
    const g=new T.BufferGeometry();
    for(const [name,list,size] of [['position',b.p,3],['normal',b.n,3],['uv',b.u,2]])g.setAttribute(name,new T.Float32BufferAttribute(list,size));
    g.computeBoundingBox();g.computeBoundingSphere();return [key,g];
  });
}

export function createPremiumAssets(world){
  const T=world.THREE, models=new Map(), materials=new Map(), batches=new Set();
  const weakBatches=typeof WeakRef==='function' && typeof FinalizationRegistry==='function';
  const finalizer=weakBatches?new FinalizationRegistry(ref=>batches.delete(ref)):null;
  let live=true;
  const mat=key=>{
    if(!materials.has(key)){
      const [kind,color]=palette[key];const m=world.surfaces.material(kind,{color});
      m.name='prop surface: '+key;
      if(key==='cyan'||key==='amber'){m.emissive.setHex(color);m.emissiveIntensity=.21;}
      materials.set(key,m);
    }
    return materials.get(key);
  };
  const parts=id=>{
    if(!live)throw Error('Prop library disposed');
    if(!known.has(id))throw new RangeError('Unknown built-in prop: '+String(id));
    if(!models.has(id))models.set(id,bake(T,id));
    return models.get(id);
  };
  const pose=(target,opt={},local=false)=>{
    const x=num(opt.at?.[0]),z=num(opt.at?.[1]);target.position.set(x,num(opt.y,local?0:num(world.groundAt(x,z))),z);
    target.rotation.y=num(opt.rot);target.scale.setScalar(Math.min(100,Math.max(.001,num(opt.scale,1))));target.updateMatrix();
  };
  const mark=(mesh,id)=>{mesh.name=id+': '+mesh.material.name;mesh.castShadow=mesh.receiveShadow=true;return mesh;};
  return {
    list:()=>PROP_CATALOG,
    make(id,opt={}){
      const root=new T.Group();root.name=id;
      for(const [key,g] of parts(id))root.add(mark(new T.Mesh(g,mat(key)),id));
      pose(root,opt,opt.add===false);if(opt.add!==false)world.add(root);return root;
    },
    batch(id,placements,opt={}){
      if(!Array.isArray(placements)||placements.length<1||placements.length>256)throw new RangeError('Use 1–256 placements per prop batch');
      const source=parts(id),root=new T.Group(),tmp=new T.Object3D(),matrices=placements.map(p=>{pose(tmp,p??{},opt.add===false);return tmp.matrix.clone();});
      root.name=id+': batch';
      for(const [key,g] of source){
        const mesh=mark(new T.InstancedMesh(g,mat(key),matrices.length),id);
        matrices.forEach((matrix,i)=>mesh.setMatrixAt(i,matrix));mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();root.add(mesh);
      }
      // Track mounted batches only: unattached prefab creation must not pin transient groups.
      const ref=weakBatches?new WeakRef(root):{deref:()=>root}; let owned=true;
      const release=()=>{if(!owned)return;owned=false;for(const child of root.children)child.dispose();batches.delete(ref);finalizer?.unregister(ref);};
      root.addEventListener('added',()=>{owned=true;batches.add(ref);finalizer?.unregister(ref);finalizer?.register(root,ref,ref);});root.addEventListener('removed',release);
      root.userData.release=()=>{if(root.parent)root.removeFromParent();else release();};
      if(opt.add!==false)world.add(root);return root;
    },
    dispose(){
      if(!live)return;live=false;
      for(const ref of batches)ref.deref()?.userData.release();
      for(const section of models.values())for(const [,g] of section)g.dispose();
      for(const m of materials.values())m.dispose();
      models.clear();materials.clear();batches.clear();
    },
  };
}
