import * as THREE from 'three';
// @buidl-art {"version":1,"style":"Grounded high-country survey expedition","palette":{"base":"#536b58","secondary":"#8a8571","accent":"#e8bd75","goal":"#81d0ba","danger":"#b96552"},"forms":"Layered terrain, rugged rocks, conifers and practical survey equipment","lighting":"Clear morning sunlight, atmospheric distance and earth-toned bounce","motion":"Stable travel and readable local landmarks","effects":"Atmospheric depth with restrained navigation cues","audio":"No external audio services required; route readable without sound","hud":"Compact route card, world coordinates and expedition actions"}
export const playtest={version:1,steps:[
  {name:'Expedition starts in the base region',stage:'start',expect:{hud:'expedition-progress',contains:'0 / 2'}},
  {name:'Travel to the remote survey relay',stage:'progress',key:'KeyF',holdMs:700,settleMs:400,expect:{hud:'expedition-progress',contains:'1 / 2'}},
  {name:'Travel to the border ridge',stage:'finish',key:'KeyF',holdMs:700,settleMs:400,expect:{hud:'expedition-progress',contains:'COMPLETE'}},
  {name:'Retry from the base camp',stage:'retry',key:'KeyR',holdMs:600,settleMs:350,expect:{hud:'expedition-progress',contains:'0 / 2'}}
]};
const WAYPOINTS=[
  {id:'base',name:'Meridian Camp',x:0,z:0},
  {id:'relay',name:'Highland Relay',x:-8400,z:-6200},
  {id:'ridge',name:'Border Ridge',x:24600,z:-24600}
];
const SEED=27183, SAVE_VERSION=1;
let terrain,regions,showMap=false;
const finite=Number.isFinite;
function load(w){
  const s=w.save.get();
  return s?.expedition?.version===SAVE_VERSION&&Number.isInteger(s.expedition.stage)&&s.expedition.stage>=0&&s.expedition.stage<=2?s.expedition.stage:0;
}
function stage(w){return Number.isInteger(w.me.data.expeditionStage)&&w.me.data.expeditionStage>=0&&w.me.data.expeditionStage<=2?w.me.data.expeditionStage:0;}
function save(w,value){
  w.me.data.expeditionStage=value;
  w.save.set({expedition:{version:SAVE_VERSION,stage:value}});
}
function travel(w,poi){
  if(!terrain.contains(poi.x,poi.z))return false;
  const y=terrain.heightAt(poi.x,poi.z);
  if(!finite(y))return false;
  // Same global coordinates for terrain, collision, local decoration and player state.
  w.me.pos.set(poi.x,y,poi.z);w.me.vel.set(0,0,0);w.me.yaw=0;w.me.pitch=-.1;w.me.onGround=true;
  terrain.update([poi.x,poi.z]);
  return true;
}
function registerPOI(p){
  const {x,z,id}=p;
  // A beacon pillar, utility cabinet, equipment box and boulder cluster mark a local field station.
  regions.register({id:id+'-beacon',at:[x,z-14],kind:'marker',size:[1.4,5,1.4],color:0xe4b870,solid:true});
  regions.register({id:id+'-station',at:[x-4,z-11],kind:'curated',asset:'utility-box-02',size:[1.65,2,.78],solid:true});
  regions.register({id:id+'-crate',at:[x-2,z-13],kind:'box',size:[1.6,.9,1.3],color:0x776b54,solid:true});
  regions.register({id:id+'-drum',at:[x+3,z-10],kind:'curated',asset:'barrel-03',size:[.69,1,.69],solid:true});
  regions.register({id:id+'-stone',at:[x+6,z-18],kind:'rock',size:[2.8,2.1,2.4],color:0x8a8580,solid:true});
  for(const [i,dx,dz,h] of [[0,-8,-17,9],[1,8,-20,10],[2,12,-28,7]]){
    regions.register({id:id+'-shelter-tree-'+i,at:[x+dx,z+dz],kind:'tree',size:[3.2,h,3.2],color:0x4c6246,solid:true});
  }
}
function arrived(w,p){return Math.hypot(w.me.pos.x-p.x,w.me.pos.z-p.z)<12&&Math.abs(w.me.pos.y-terrain.heightAt(w.me.pos.x,w.me.pos.z))<3;}
export default {
  title:'Far Meridian — Large World Expedition',
  setup(w){
    showMap=false;
    terrain=w.largeWorld.build({areaSquareMiles:1000,seed:SEED,chunkMeters:256,detailStep:8,viewRings:2,chunksPerUpdate:2});
    regions=terrain.regions;
    w.graphics.configure({preserveArt:true});
    w.interest.configure({enabled:true,avatarDistance:300,thingDistance:250,hysteresis:.15});
    w.controller.mode='third';w.controller.speed=8;w.controller.distance=5.5;w.controller.jump=6;
    w.controller.genie=false;w.controller.emotes=false;w.controller.action=false;
    w.camera.far=1350;
    w.sky(0x5d91ba,0xc8d4cb);w.scene.fog=new THREE.Fog(0xbccbc6,240,1150);
    w.scene.add(new THREE.HemisphereLight(0xd5e9fa,0x666a4d,1.9));
    const sun=new THREE.DirectionalLight(0xffe2b2,2.15);sun.position.set(100,140,60);w.scene.add(sun);
    for(const p of WAYPOINTS)registerPOI(p);
    regions.scatter({id:'highcountry-conifers',kind:'tree',count:10,scale:[.85,1.65],solid:true,color:0x536b55});
    regions.scatter({id:'highcountry-rocks',kind:'rock',count:7,scale:[.6,1.8],solid:true,color:0x85857b});
    const initial=load(w);w.me.data.expeditionStage=initial;
    travel(w,WAYPOINTS[initial]);
  },
  update(w){
    let progress=stage(w);
    if(progress<2){
      const next=WAYPOINTS[progress+1];
      if(w.input.pressed('KeyF'))travel(w,next);
      // Survey progress is earned from actual arrival, not the key press itself.
      if(arrived(w,next)){save(w,++progress);w.hud.toast('Surveyed '+next.name);}
    }
    if(progress===2&&w.input.pressed('KeyR')){if(travel(w,WAYPOINTS[0])){save(w,0);progress=0;}}
    const next=WAYPOINTS[Math.min(progress+1,2)];
    const km=Math.hypot(w.me.pos.x-next.x,w.me.pos.z-next.z)/1000;
    w.hud.text('expedition-title','FAR MERIDIAN\n'+terrain.bounds.areaSquareMiles.toFixed(1)+' mi² · streamed terrain','top-left');
    w.hud.text('expedition-progress',progress===2?'COMPLETE · 2 / 2':'SURVEY '+progress+' / 2 | '+next.name+'\n'+km.toFixed(2)+' km away','top-right');
    w.hud.text('expedition-coordinate','X '+(w.me.pos.x/1000).toFixed(2)+' km · Z '+(w.me.pos.z/1000).toFixed(2)+' km','bottom-left');
    if(progress<2){w.hud.button('KeyF','Travel to '+next.name);w.hud.clear('KeyR');}
    else {w.hud.clear('KeyF');w.hud.button('KeyR','Retry expedition');}
    if(w.input.pressed('KeyM'))showMap=!showMap;
    w.hud.button('KeyM',showMap?'Hide map':'Map');
    if(showMap)w.hud.map(WAYPOINTS.map(p=>({x:p.x,z:p.z,color:p.id===next.id?'#f0c178':'#8bd1b9'})),{radius:52000,pos:'bottom-right'});
    else w.hud.clear('map');
  },
};
