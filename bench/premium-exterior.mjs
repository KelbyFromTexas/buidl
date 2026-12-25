// Original graphics benchmark, not a selectable new-project template.
// An authored roadside outpost with actual local CC0 props, scanned materials,
// deterministic terrain, atmosphere, water and local sun lighting.
import * as T from 'three';
export default {
  title:'Roadside outpost — visual benchmark',
  setup(w){
    const terrain=w.largeWorld.build({areaSquareMiles:1000,seed:571,relief:0,baseHeight:0,appearance:'meadow',
      terrainBlend:{distance:120},surfaceTint:0xd0dfa8,vegetation:{density:44,rings:2,cellsPerUpdate:3,exclusions:[{at:[0,3],size:[8,25]},{at:[-1,-4],size:[11,11]},{at:[-12.5,-8],size:[12,13]}]},
      chunkMeters:256,detailStep:8,viewRings:2,chunksPerUpdate:2});
    w.atmospherics.configure({sunElevation:32,sunAzimuth:48,turbidity:2.6,cloudCover:.24,wind:.014,fogDensity:.004,fogColor:0xc5d2cf});
    w.lighting.configure({preset:'daylight',direction:[.63,.53,.56],color:0xffe3ba,intensity:3.0,ambient:.44,indirect:.95,distance:100,softness:2.3});
    w.graphics.configure({quality:'balanced',preserveArt:true,spatialUpscale:true,renderScale:.83,upscaleStrength:.16,ambientOcclusion:true,occlusionRadius:.85,occlusionStrength:.36,exposure:1.15});
    w.controller.mode='none';w.controller.avatars=false;w.controller.genie=false;
    w.camera.position.set(7.4,2.8,4.8);w.camera.lookAt(-.2,1.38,-3.8);
    const masonry=w.surfaces.scan('masonry-brick',{meters:4, color:0xe0dfd7});
    const road=w.surfaces.scan('road-asphalt',{meters:12});
    const plank=w.surfaces.scan('timber-planks',{meters:2,color:0xb9b09b});
    const trim=w.surfaces.material('paintedSteel',{color:0x43544c,wear:.75});
    const roof=w.surfaces.material('paintedSteel',{color:0x53635e,wear:.65});
    const box=(x,y,z,sx,sy,sz,m)=>{
      const b=new T.Mesh(new T.BoxGeometry(sx,sy,sz),m);
      b.position.set(x,y,z);b.castShadow=true;b.receiveShadow=true;w.add(b);return b;
    };
    // Route and pad visibly meet the terrain; no colliders or game logic.
    box(0,.035,3,8,.07,25,road);
    box(-1,.04,-4,11,.08,11,road);
    // A compact weathered workshop with garage opening, piers, lintel and roof.
    const x=1.5,z=-6.4;
    box(x,1.65,z-2.3,7,3.3,.32,masonry);
    box(x-3.35,1.65,z,.32,3.3,4.6,masonry);
    box(x+3.35,1.65,z,.32,3.3,4.6,masonry);
    box(x-2.7,1.65,z+2.3,1.3,3.3,.32,masonry);
    box(x+2.7,1.65,z+2.3,1.3,3.3,.32,masonry);
    box(x,2.94,z+2.3,4.3,.72,.32,masonry);
    box(x,3.39,z,7.6,.18,5.15,roof);
    const ribs=new T.Group(), ribGeo=new T.BoxGeometry(.08,.07,5.15), strips=[];
    for(let i=0;i<22;i++){const rib=new T.Mesh(ribGeo,trim);rib.position.set(x-3.5+i*.33,3.5,z);rib.castShadow=true;rib.receiveShadow=true;ribs.add(rib);strips.push(rib);}
    w.add(ribs);w.graphics.batchStaticDecor(ribs,strips,{static:true});
    box(x,3.59,z+2.64,7.65,.16,.16,trim);
    // An opened porch / deck with timber posts and a fitted shutter prop.
    box(x,0.08,z+2.95,5.5,.16,1.45,plank);
    box(x-2.45,1.5,z+3.3,.14,3,.14,trim);
    box(x+2.45,1.5,z+3.3,.14,3,.14,trim);
    box(x,3.07,z+3.3,5.1,.18,.2,trim);
    box(x,3.13,z+3.1,5.4,.12,1.55,roof);
    // At human scale, with shared scans and 3D models rather than random primitives.
    const model=(id,at,height,rot=0)=>w.curated.model(id,{at,height,rot});
    model('rollershutter-door',[x,z+2.1],2.62,0);
    model('utility-box-02',[x-3.0,z+2.62],1.15,.04);
    model('barrel-03',[x+2.6,z+3.7],.97,.2);
    model('wooden-crate-01',[x+2.22,z+3.23],.55,.32);
    model('old-tyre',[x+1.6,z+4.2],.55,-.3);
    model('street-lamp-01',[-4.2,1.1],3.9,0);
    model('concrete-road-barrier',[-1.4,5.9],.82,.15);
    model('rock-07',[-6.0,-.7],.25,.25);
    model('tree-stump-01',[-6.7,-4.3],.65,-.2);
    model('dead-tree-trunk',[-6.1,-7],.35,.8);
    model('fern-02',[-4.9,-2.5],.62,.2);
    model('fern-02',[-6.5,-5.7],.58,2.1);
    model('planter-box-01',[x+3.4,z+3.5],.62,1.1);
    // A still water area beyond the gravel pad; art only, no swimming rules.
    w.atmospherics.water({at:[-12.5,.09,-8],width:12,length:13,color:0x365961,roughness:.18,ripple:.48,depth:2.7});
    for(const p of [[-2,2,1.7,1.6],[2.2,1.2,2.1,1.0],[4,-3,2,1.1],[-4.7,-4.3,1.6,1.2]]){
      w.decals.add({at:[p[0],.087,p[1]],normal:[0,1,0],size:[p[2],p[3]],kind:'dirt',opacity:.48,rotation:.3});
    }
    w.hud.text('reference','ROADSIDE OUTPOST · graphics benchmark','top-left');
  },
  update(){}
};
