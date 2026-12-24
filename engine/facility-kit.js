// Original modular facility construction. Gameplay collision is synchronous and
// independent of decorative meshes, streaming assets and display quality.
const DEFAULT = ['..PRE', '..L..', '.RJC.', '..S..'];
const NAMES = Object.freeze({ S: 'ACCESS', C: 'PASSAGE', J: 'JUNCTION', P: 'POWER', R: 'STORAGE', L: 'LAB', E: 'EXIT' });
const KIND = Object.freeze({ S:'spawn', C:'corridor', J:'junction', P:'power', R:'storage', L:'lab', E:'exit' });
const DIRS = [[0,-1], [1,0], [0,1], [-1,0]];
const corridor = c => c === 'S' || c === 'C' || c === 'J';
const coord = (r,c) => r + ':' + c;
const bounded = (v,min,max,fallback) => v === undefined ? fallback :
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : (() => { throw new RangeError('Facility dimension out of range'); })();
const GLYPHS = {
  A:['01110','10001','10001','11111','10001','10001','10001'], B:['11110','10001','10001','11110','10001','10001','11110'],
  C:['01111','10000','10000','10000','10000','10000','01111'], E:['11111','10000','10000','11110','10000','10000','11111'],
  G:['01111','10000','10000','10111','10001','10001','01111'], I:['11111','00100','00100','00100','00100','00100','11111'],
  J:['00111','00010','00010','00010','10010','10010','01100'], L:['10000','10000','10000','10000','10000','10000','11111'],
  N:['10001','11001','10101','10011','10001','10001','10001'], O:['01110','10001','10001','10001','10001','10001','01110'],
  P:['11110','10001','10001','11110','10000','10000','10000'], R:['11110','10001','10001','11110','10100','10010','10001'],
  S:['01111','10000','10000','01110','00001','00001','11110'], T:['11111','00100','00100','00100','00100','00100','00100'],
  U:['10001','10001','10001','10001','10001','10001','01110'], W:['10001','10001','10001','10101','10101','11011','10001'],
  X:['10001','10001','01010','00100','01010','10001','10001'],
};
// Signs are authored local bitmap lettering, not network images or font assets.
function signTexture(T, text, exit) {
  const width=128,height=32,data=new Uint8Array(width*height*4), scale=3;
  const color=exit?[99,217,173]:[239,218,168];
  const dot=(x,y,r,g,b)=>{ const i=((height-1-y)*width+x)*4; data[i]=r;data[i+1]=g;data[i+2]=b;data[i+3]=255; };
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const border=x<2||y<2||x>=width-2||y>=height-2;
    const stripe=x>=4&&x<9;
    const rgb=border||stripe ? (exit?[37,145,111]:[144,105,48]):[19,25,27];
    dot(x,y,...rgb);
  }
  // Glyph length <= 8 letters. Scale for JUNCTION/PASSAGE at the same height.
  const s=Math.min(scale,Math.floor(110/(text.length*6-1)));
  const left=Math.floor((width-(text.length*6-1)*s)/2)+3, top=Math.floor((height-7*s)/2);
  for(let k=0;k<text.length;k++){
    const glyph=GLYPHS[text[k]];
    if(!glyph)continue;
    for(let y=0;y<7;y++)for(let x=0;x<5;x++)if(glyph[y][x]==='1')for(let j=0;j<s;j++)for(let i=0;i<s;i++)
      dot(left+(k*6+x)*s+i,top+y*s+j,...color);
  }
  const t=new T.DataTexture(data,width,height);
  t.name='facility signage: '+text;t.colorSpace=T.SRGBColorSpace;t.magFilter=T.NearestFilter;t.minFilter=T.LinearMipmapLinearFilter;
  t.generateMipmaps=true;t.needsUpdate=true;return t;
}
function blueprint(input) {
  const layout = input ?? DEFAULT;
  if(!Array.isArray(layout)||layout.length<1||layout.length>12)throw new RangeError('Facility expects 1–12 layout rows');
  const tiles=[], lookup=new Map();let start=null,exit=null;
  layout.forEach((row,r)=>{
    if(typeof row!=='string'||row.length>12||!/^[. SCJPRLE]*$/.test(row))throw new RangeError('Invalid facility row (use . SCJPRLE, at most 12 columns)');
    for(let c=0;c<row.length;c++){
      const type=row[c];if(type==='.'||type===' ')continue;
      const tile={row:r,col:c,type};
      if(type==='S'){if(start)throw new RangeError('Facility requires exactly one spawn');start=tile;}
      if(type==='E'){if(exit)throw new RangeError('Facility allows at most one exit');exit=tile;}
      tiles.push(tile);lookup.set(coord(r,c),tile);
    }
  });
  if(!start||tiles.length>48)throw new RangeError('Facility requires a spawn and at most 48 connected cells');
  const discovered=new Set([coord(start.row,start.col)]), q=[start];
  for(let i=0;i<q.length;i++)for(const [dx,dz] of DIRS){
    const {row,col}=q[i],id=coord(row+dz,col+dx),t=lookup.get(id);
    if(t&&!discovered.has(id)){discovered.add(id);q.push(t);}
  }
  if(discovered.size!==tiles.length)throw new RangeError('Facility cells must connect orthogonally to spawn');
  return {tiles,lookup,start,exit};
}

// Merge each local chunk's surfaces by material. Structural colliders use separate
// lightweight boxes; no per-prop calls are paid in the renderer after batching.
function merge(T, parts) {
  let n=0;
  for(const part of parts)n+=(part.index?.count??part.attributes.position.count);
  const p=new Float32Array(n*3), Norm=new Float32Array(n*3), uv=new Float32Array(n*2), uv1=new Float32Array(n*2);let j=0;
  for(const g of parts){
    const {position,normal,uv:tex,uv1:ao}=g.attributes,index=g.index,count=index?.count??position.count;
    for(let i=0;i<count;i++,j++){
      const k=index?index.getX(i):i;
      p.set([position.getX(k),position.getY(k),position.getZ(k)],j*3);
      Norm.set([normal.getX(k),normal.getY(k),normal.getZ(k)],j*3);
      uv.set([tex.getX(k),tex.getY(k)],j*2);
      uv1.set([(ao??tex).getX(k),(ao??tex).getY(k)],j*2);
    }
    g.dispose();
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(p,3));
  g.setAttribute('normal',new T.BufferAttribute(Norm,3));
  g.setAttribute('uv',new T.BufferAttribute(uv,2));
  g.setAttribute('uv1',new T.BufferAttribute(uv1,2));
  g.computeBoundingBox();g.computeBoundingSphere();return g;
}

export function createFacilityKit(world) {
  const T=world.THREE, builds=new Set();
  const build=(options={})=>{
    if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Facility options must be an object');
    if(builds.size>=3)throw new RangeError('At most three active facility builds per world');
    const bp=blueprint(options.layout), size=bounded(options.cellSize,4,8,5), h=bounded(options.height,2.8,5,3.5), half=size/2;
    const at=options.at??[0,0], seed=options.seed??1337;
    if(!Array.isArray(at)||at.length!==2||!at.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=10_000)||
      !Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new RangeError('Invalid facility placement or seed');
    if(options.decorate!==undefined&&typeof options.decorate!=='boolean')throw new RangeError('decorate must be boolean');
    if(options.curated!==undefined&&typeof options.curated!=='boolean')throw new RangeError('curated must be boolean');
    const decorate=options.decorate!==false;
    const root=new T.Group();root.name='facility';
    const staticGeo=new Set(), materials=new Map(), signMaps=[], batches=new Map(), colliders=[], curated=[];let placeholderTriangles=0;
    // A pure layout-local hash: art never consumes the simulation RNG.
    function pick(tile, salt=0) {
      let q=(seed ^ Math.imul(tile.row+17,0x85ebca6b) ^ Math.imul(tile.col+23,0xc2b2ae35) ^ Math.imul(salt+1,0x9e3779b9))>>>0;
      q=Math.imul(q^(q>>>16),0x7feb352d);q=Math.imul(q^(q>>>15),0x846ca68b);return (q^(q>>>16))>>>0;
    }
    const anchors=bp.tiles.map(t=>Object.freeze({
      row:t.row,col:t.col,id:(KIND[t.type]+'-'+t.row+'-'+t.col),kind:KIND[t.type],
      x:at[0]+(t.col-bp.start.col)*size,z:at[1]+(t.row-bp.start.row)*size,
    }));
    const byCell=new Map(anchors.map(a=>[coord(a.row,a.col),a]));
    const spec = {
      floor:['concreteStained','stone',{color:0x7e8584,wear:.65}],
      wet:['dampConcrete','stone',{color:0x75817f,wear:.45}],
      wall:['concrete','stone',{color:0x9b9b90,wear:.25}],
      stained:['concreteStained','stone',{color:0x94988f,wear:.55}],
      ceiling:['paintedSteel','paintedMetal',{color:0x565f60,wear:.38}],
      steel:['bareSteel','brushedMetal',{color:0x9aa5a8,wear:.18}],
      trim:['paintedSteel','paintedMetal',{color:0x465752,wear:.24}],
      orange:['rustedSteel','paintedMetal',{color:0xa96d38,wear:.58}],
      rust:['rustedSteel','paintedMetal',{color:0x82614b,wear:.7}],
      dark:['rubberFloor','rubber',{color:0x4d5150,wear:.45}],
      tile:['ceramicTile','ceramic',{color:0xb8b6ab,wear:.32}],
      stripe:['safetyStripe','paintedMetal',{color:0xc5a755,wear:.4}],
    };
    const mat=key=>{
      if(materials.has(key))return materials.get(key);
      let m;
      if(key==='light'){
        m=new T.MeshStandardMaterial({color:0xd5e2dc,roughness:.36,emissive:0xc5e6e0,emissiveIntensity:1.5});
      }else if(key==='emergency'){
        m=new T.MeshStandardMaterial({color:0xad462b,roughness:.45,emissive:0xc74121,emissiveIntensity:1.2});
      }else if(key==='signal'){
        m=new T.MeshStandardMaterial({color:0x3c9988,roughness:.42,emissive:0x35ac92,emissiveIntensity:.9});
      }else if(key.startsWith('sign:')){
        const text=key.slice(5),texture=signTexture(T,text,text==='EXIT');signMaps.push(texture);
        m=new T.MeshBasicMaterial({map:texture,color:0xffffff,toneMapped:false});
      }else{
        const [name,legacy,o]=spec[key];
        const tint={ceiling:0xe2e7df,trim:0xd1ded8,orange:0xffddbe,rust:0xb6c2c0};
        // Industrial tile sets contain absolute albedo; do not darken them a
        // second time with intended display colors. Legacy fallback uses
        // the original palette, while real scans use their natural color.
        try{m=world.surfaces.material(name,{wear:o.wear,color:tint[key],curated:options.curated!==false});}
        catch{m=world.surfaces?.material?.(legacy,o)??new T.MeshStandardMaterial({color:o.color,roughness:.73});}
      }
      m.name='facility '+key; materials.set(key,m);return m;
    };
    const colliderGeo=new T.BoxGeometry(1,1,1), colliderMat=new T.MeshBasicMaterial({visible:false});
    const collider=(x,y,z,w,height,d,name)=>{
      const m=new T.Mesh(colliderGeo,colliderMat);m.name='facility collision: '+name;
      m.position.set(x,y,z);m.scale.set(w,height,d);m.visible=false;m.userData.camera=height>=2;m.raycast=()=>{};
      root.add(m);colliders.push(m);
    };
    // 4x4 chunk grouping limits draw groups while restoring spatial culling.
    function batch(tile,key,g,position,rotation=0,scaleUV=false) {
      if(scaleUV)world.surfaces?.meterUV?.(g);
      if(rotation)g.rotateY(rotation);
      g.translate(...position);
      const id=Math.floor(tile.row/4)+':'+Math.floor(tile.col/4)+'|'+key;
      let list=batches.get(id);if(!list)batches.set(id,list={key,parts:[]});
      list.parts.push(g);
    }
    function box(tile,key,x,y,z,w,height,d,solid=false,tag='wall') {
      batch(tile,key,new T.BoxGeometry(w,height,d),[x,y,z],0,true);
      if(solid)collider(x,y,z,w,height,d,tag);
    }
    function pipe(tile,key,x,y,z,r,length,axis) {
      const geo=new T.CylinderGeometry(r,r,length,10,1);
      if(axis==='z')geo.rotateX(Math.PI/2);
      else if(axis==='x')geo.rotateZ(Math.PI/2);
      batch(tile,key,geo,[x,y,z]);
    }
    // Edge geometry: u is tangent to the edge, offset is distance *inside*
    // the cell. Only cardinal edges are accepted, so all colliders remain AABBs.
    function edgeBox(tile,key,x,z,dx,dz,u,y,offset,w,height,depth,solid=false,tag='wall') {
      const px=x+dx*(half-offset)-dz*u,pz=z+dz*(half-offset)+dx*u;
      box(tile,key,px,y,pz,dx?depth:w,height,dx?w:depth,solid,tag);
    }
    function edgeSign(tile,text,x,z,dx,dz,y) {
      const px=x+dx*(half-.23),pz=z+dz*(half-.23);
      edgeBox(tile,'trim',x,z,dx,dz,0,y,.17,1.48,.38,.10);
      batch(tile,'sign:'+text,new T.PlaneGeometry(1.37,.32),[px,y,pz],Math.atan2(-dx,-dz));
    }
    function boundaryDecor(tile,x,z,dx,dz) {
      if(!decorate)return;
      // Quiet wall breaks: two panels separated by a maintenance seam; trim
      // at bottom and capped conduits. Clearance at adjacent doorways remains.
      const tone=(pick(tile,dx+dz+17)&1)?'trim':'rust';
      for(const u of [-size*.24,size*.24]){
        edgeBox(tile,tone,x,z,dx,dz,u,1.05,.12,size*.39,1.52,.08);
        edgeBox(tile,'steel',x,z,dx,dz,u,1.82,.18,size*.39,.065,.065);
        edgeBox(tile,'dark',x,z,dx,dz,u,.29,.19,size*.39,.07,.065);
        for(const e of [-1,1])edgeBox(tile,'steel',x,z,dx,dz,u+e*size*.16,1.68,.18,.055,.055,.06);
      }
      edgeBox(tile,'trim',x,z,dx,dz,0,h-.44,.12,size-.15,.12,.13);
      edgeBox(tile,'dark',x,z,dx,dz,0,.12,.14,size-.13,.23,.12);
    }
    function portalTrim(tile, target,x,z,dx,dz,doorW,doorH) {
      if(!decorate)return;
      // Bolted door liner, lintel luminous label and low hazard threshold.
      for(const side of [-1,1]){
        const u=side*(doorW/2+.09);
        edgeBox(tile,'steel',x,z,dx,dz,u,doorH/2,.11,.13,doorH,.18);
        edgeBox(tile,'stripe',x,z,dx,dz,u+side*.105,.68,.14,.13,1.1,.065);
      }
      edgeBox(tile,'trim',x,z,dx,dz,0,doorH+.07,.13,doorW+.28,.17,.17);
      if(h-doorH>.38)edgeSign(tile,NAMES[target.type],x,z,dx,dz,Math.min(h-.21,doorH+.29));
      else {
        // At minimum ceiling heights the main opening cannot lose headroom.
        // Mount a small directional plaque on a pier instead of inside the hole.
        const u=doorW/2+(size-doorW)*.25;
        const px=x+dx*(half-.22)-dz*u,pz=z+dz*(half-.22)+dx*u;
        const w=Math.min(.72,(size-doorW)*.42);
        batch(tile,'sign:'+NAMES[target.type],new T.PlaneGeometry(w,w/4),[px,1.95,pz],Math.atan2(-dx,-dz));
      }
      edgeBox(tile,'stripe',x,z,dx,dz,0,.012,.20,doorW,.024,.28);
    }
    function placeCurated(tile,id,x,z,y,height,footW,footD,rot=0){
      if(!world.curated?.model||options.curated===false)return false;
      let fallback, mesh;
      try{
        const entry=world.curated.list?.().find(e=>e.id===id&&e.kind==='model');
        const dimensions=entry?.dimensions;
        if(!dimensions||!(dimensions[1]>0))return false;
        const w=dimensions[0]*height/dimensions[1],d=dimensions[2]*height/dimensions[1];
        // Show a matched-size placeholder until actual textured geometry is
        // loaded. Failed loads leave a visible prop, never an invisible wall.
        mesh=world.curated.model(id,{at:[x,z],y,height,rot,solid:false,add:false,
          onLoad(){if(fallback)fallback.visible=false;}});
        if(!mesh?.isObject3D)return false;
        root.add(mesh);curated.push(mesh);
        const g=id==='barrel-03'?new T.CylinderGeometry(w/2,w/2,height,12):new T.BoxGeometry(w,height,d);
        if(id!=='barrel-03')world.surfaces?.meterUV?.(g);
        staticGeo.add(g);placeholderTriangles+=(g.index?.count??g.attributes.position.count)/3;
        fallback=new T.Mesh(g,mat(id==='metal-toolbox'?'orange':'rust'));
        fallback.name='facility unloaded asset placeholder: '+id;fallback.position.set(x,y+height/2,z);fallback.rotation.y=rot;
        fallback.castShadow=fallback.receiveShadow=true;
        fallback.visible=mesh.userData.curatedStatus!=='ready';root.add(fallback);
        // Collision is independent of network timing. Rotate footprint to
        // its cardinal bounds if needed, and never create a collider on props
        // intentionally placed atop a workbench.
        if(footW&&footD){
          const ww=Math.abs(Math.cos(rot))*w+Math.abs(Math.sin(rot))*d, dd=Math.abs(Math.sin(rot))*w+Math.abs(Math.cos(rot))*d;
          collider(x,y+height/2,z,Math.max(footW,ww),height,Math.max(footD,dd),'asset '+id);
        }
        return true;
      }catch(e){
        if(mesh){world.curated.release?.(mesh);mesh.removeFromParent();}
        return false;
      }
    }
    function props(tile,a,closed) {
      if(!decorate || !closed.length)return;
      const {x,z}=a,[dx,dz]=closed[pick(tile,8)%closed.length];
      // Every large prop is attached to an exterior wall, never a doorway.
      const spot=(u,dist)=>[x+dx*(half-dist)-dz*u,z+dz*(half-dist)+dx*u];
      const panel=(key,u,y,dist,w,hh,d,solid=false,tag='prop')=>edgeBox(tile,key,x,z,dx,dz,u,y,dist,w,hh,d,solid,tag);
      if(tile.type==='P'){
        panel('rust',0,1.01,.48,size*.67,2.02,.83,true,'power cabinet');
        for(let q=-1;q<=1;q++){
          const u=q*size*.2;
          panel('trim',u,1.45,.93,size*.18,.83,.055);
          panel(q===0?'signal':'dark',u,1.65,.965,.24,.085,.024);
          panel('steel',u+.16,1.15,.965,.08,.24,.045);
          for(let s=0;s<3;s++)panel('dark',u,.53+s*.1,.935,size*.15,.045,.025);
        }
        panel('orange',0,2.09,.54,size*.69,.08,.84);
        const [boxX,boxZ]=spot(size*.38,.54);
        if(!placeCurated(tile,'utility-box-02',boxX,boxZ,0,.56,.46,.46))
          box(tile,'steel',boxX,.28,boxZ,.43,.56,.48,true,'utility box');
      }else if(tile.type==='R'){
        // Sidewall storage rack with a distinct warehouse silhouette.
        panel('trim',0,.95,.51,size*.62,1.9,.84,true,'rack');
        for(let j=0;j<3;j++){
          panel('steel',0,.28+j*.66,.95,size*.60,.085,.12);
          for(let k=-1;k<=1;k++)panel((pick(tile,j*5+k+44)&1)?'orange':'rust',k*size*.17,.52+j*.66,.98,size*.17,.42,.14);
        }
        for(const side of [-1,1])panel('steel',side*size*.31,.95,.96,.075,1.9,.10);
        const [barrelX,barrelZ]=spot(size*.39,.72);
        if(!placeCurated(tile,'barrel-03',barrelX,barrelZ,0,.9,.57,.57)){
          pipe(tile,'rust',barrelX,.45,barrelZ,.28,.9,'y');pipe(tile,'steel',barrelX,.19,barrelZ,.29,.06,'y');pipe(tile,'steel',barrelX,.71,barrelZ,.29,.06,'y');
          collider(barrelX,.45,barrelZ,.56,.9,.56,'barrel');
        }
      }else if(tile.type==='L'){
        panel('tile',0,.88,.58,size*.65,.12,.92,true,'laboratory bench');
        for(const q of [-1,1])panel('trim',q*size*.27,.39,.58,.18,.78,.8,true,'bench leg');
        panel('trim',-size*.2,1.15,.24,.72,.5,.24);
        panel('signal',-size*.2,1.17,.38,.53,.32,.055);
        const [toolX,toolZ]=spot(size*.17,.50);
        if(!placeCurated(tile,'metal-toolbox',toolX,toolZ,.95,.22,.0,.0))
          box(tile,'orange',toolX,1.06,toolZ,.42,.22,.29);
        // Wall-mounted rail above bench, deliberately no extra obstructing bodies.
        panel('steel',0,1.70,.18,size*.60,.07,.1);
      }else if(tile.type==='E'){
        panel('orange',0,1.15,.17,size*.61,1.96,.13);
        panel('dark',0,1.35,.27,size*.51,.78,.06);
        panel('signal',0,1.32,.315,size*.44,.12,.035);
        panel('stripe',0,.27,.23,size*.62,.25,.055);
        panel('steel',-size*.26,1.2,.28,.10,.9,.06);
      }else if(tile.type==='S'||tile.type==='J'){
        panel('trim',0,1.28,.23,size*.32,.72,.24);
        panel('dark',0,1.34,.37,size*.26,.40,.035);
        panel('signal',0,1.34,.397,size*.18,.08,.025);
        // Secondary red light, visible not a dynamic light source.
        panel('emergency',size*.26,1.94,.20,.13,.13,.12);
      }else if(tile.type==='C' && (pick(tile,44)%3)===0) {
        panel('orange',0,1.12,.24,.44,.65,.29);
        panel('steel',0,1.28,.41,.28,.14,.045);
      }
    }
    let removed=false,handle;
    function release(){
      if(removed)return;
      removed=true;builds.delete(handle);
      for(const c of colliders)world.removeSolid(c);
      // Curated loader has its own retain/dispose and cache; our root owns only
      // meshes/geometry created by this builder, not streamed resources.
      for(const model of curated){world.curated?.release?.(model);model.removeFromParent();}
      for(const g of staticGeo)g.dispose();
      for(const material of materials.values())material.dispose();
      for(const texture of signMaps)texture.dispose();
      colliderGeo.dispose();colliderMat.dispose();
    }
    try{
      for(const tile of bp.tiles){
        const a=byCell.get(coord(tile.row,tile.col)),{x,z}=a,closed=[];
        const floor=tile.type==='L'?'tile':tile.type==='P'?'wet':'floor';
        box(tile,floor,x,-.09,z,size,.18,size,true,'floor');
        box(tile,'ceiling',x,h+.09,z,size,.18,size,true,'ceiling');
        if(decorate){
          // Slab floor seams barely above the surface; steel channels, air duct,
          // pipework, and suspended fluorescent diffuser define coherent scale.
          for(const side of [-1,1]){
            box(tile,'dark',x+side*(half-.37),.006,z,.024,.012,size-.10);
            box(tile,'trim',x+side*(half-.50),h-.13,z,.22,.18,size-.08);
          }
          const runX=(tile.type==='R'||tile.type==='L');
          const dx=runX?0:size*.29,dz=runX?size*.29:0, axis=runX?'x':'z';
          pipe(tile,'steel',x+dx,h-.23,z+dz,.10,size-.09,axis);
          pipe(tile,'rust',x-dx,h-.24,z-dz,.13,size-.08,axis);
          const axisLength=Math.min(1.85,size*.55);
          box(tile,'trim',x,h-.095,z,runX?axisLength:.34,.18,runX?.34:axisLength);
          box(tile,'light',x,h-.193,z,runX?axisLength-.12:.235,.035,runX?.235:axisLength-.12);
          // Wire tray and periodic brackets cast small shadows without per-object draws.
          for(const side of [-1,1]){
            box(tile,'steel',x+dx,h-.27,z+dz+ (runX?0:side*size*.31),runX?.12:.31,.065,runX?.31:.12);
            box(tile,'dark',x+side*size*.20,.009,z, .075,.018, size*.78);
          }
          if(tile.type==='J')box(tile,'stripe',x,.006,z,.56,.012,.56);
        }
        for(let i=0;i<DIRS.length;i++){
          const [dx,dz]=DIRS[i], target=bp.lookup.get(coord(tile.row+dz,tile.col+dx));
          if(!target){
            closed.push([dx,dz]);
            edgeBox(tile,(pick(tile,i)%4===0?'stained':'wall'),x,z,dx,dz,0,h/2,0,size+.17,h,.18,true,'outer wall');
            boundaryDecor(tile,x,z,dx,dz);
            continue;
          }
          const doorW=Math.min(size-.6,corridor(tile.type)&&corridor(target.type)?3.15:2.35);
          const doorH=Math.min(h-.24,2.53);
          // Build one structural boundary only, decorate on both faces.
          if(dx>0||dz>0){
            const pier=(size-doorW)/2;
            if(pier>0)for(const sign of [-1,1])edgeBox(tile,'wall',x,z,dx,dz,sign*(doorW+ (size-doorW)/2)/2,h/2,0,pier+.018,h,.18,true,'door pier');
            edgeBox(tile,'trim',x,z,dx,dz,0,(h+doorH)/2,0,doorW,h-doorH,.18,true,'door header');
          }
          portalTrim(tile,target,x,z,dx,dz,doorW,doorH);
        }
        props(tile,a,closed);
      }
      let triangles=placeholderTriangles;
      for(const [key,entry] of batches){
        const g=merge(T,entry.parts); staticGeo.add(g);
        triangles+=g.attributes.position.count/3;
        const m=new T.Mesh(g,mat(entry.key));m.name='facility batch '+key;
        m.castShadow=!entry.key.startsWith('sign:')&&entry.key!=='light';
        m.receiveShadow=true;root.add(m);
      }
      // Vertex budget accounts for authored geometry only; curated asset files
      // have their own manifest budgets and are deliberately lazy.
      if(triangles>55_000)throw new RangeError('Facility visual geometry budget exceeded');
      const spawn=byCell.get(coord(bp.start.row,bp.start.col)), exit=bp.exit ? byCell.get(coord(bp.exit.row,bp.exit.col)):null;
      const contains=(x,z)=>{
        if(!Number.isFinite(x)||!Number.isFinite(z))return false;
        // exact seams belong to an adjacent occupied cell if either side exists
        const col=(x-at[0])/size+bp.start.col,row=(z-at[1])/size+bp.start.row;
        for(const r of new Set([Math.floor(row+.5),Math.ceil(row-.5)]))
          for(const c of new Set([Math.floor(col+.5),Math.ceil(col-.5)]))
            if(Math.abs(row-r)<=.5&&Math.abs(col-c)<=.5&&bp.lookup.has(coord(r,c)))return true;
        return false;
      };
      handle=Object.freeze({root,anchors:Object.freeze(anchors),
        spawn:Object.freeze({x:spawn.x,z:spawn.z}),exit:exit?Object.freeze({x:exit.x,z:exit.z}):null,
        contains,remove:()=>{if(!removed){world.remove(root);release();}},
        stats:Object.freeze({cells:bp.tiles.length,drawGroups:batches.size+curated.length,triangles,colliders:colliders.length,curated:curated.length})});
      builds.add(handle);
      root.addEventListener('removed',release);
      world.add(root);
      for(const c of colliders)world.addSolid(c);
      return handle;
    }catch(error){
      for(const entry of batches.values())for(const p of entry.parts)p.dispose();
      if(root.parent)world.remove(root);
      release();throw error;
    }
  };
  return Object.freeze({build,dispose(){for(const build of [...builds])build.remove();}});
}
