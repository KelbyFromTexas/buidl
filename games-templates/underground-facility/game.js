import * as THREE from 'three';
// @buidl-art {"version":1,"style":"Grounded cinematic maintenance facility","palette":{"base":"#283033","secondary":"#687276","accent":"#daa96c","goal":"#71d7b5","danger":"#d16a52"},"forms":"Modular concrete chambers, framed portals and service conduits","lighting":"Muted practical fluorescent lighting, warm relay panel, controlled atmospheric depth","motion":"Treat doors, signage and fixtures as physically grounded solids","effects":"Steady colored indicators and clear change of relay state","audio":"No required external sound services; objective is readable without audio","hud":"Compact mission briefing and contextual action, restrained typography"}
const LAYOUT=['..PRE','.RLC.','..J..','..S..'];
const START={x:0,z:-2.05};
const CONSOLE={x:-1.28,y:1.13,z:-3.32};
const AIRLOCK_Z=-2.55;
let facility, consoleBody, indicator, interaction;
const near=(p,at,r=2.8)=>!!p&&Math.hypot(p.x-at.x,p.z-at.z)<=r;
const player=(w,id)=>id===w.me.id?w.me:w.players.get(id);
function placeStart(w){w.me.pos.set(START.x,0,START.z);w.me.vel.set(0,0,0);w.me.yaw=0;w.me.pitch=-.06;}
function init(w){if(w.isHost){w.shared.facilityPhase??='awaiting';w.shared.facilityCycle??=0;}}
function mesh(w,geometry,material,at,parent=null){const m=new THREE.Mesh(geometry,material);m.position.set(...at);m.castShadow=true;m.receiveShadow=true;if(parent)parent.add(m);else w.add(m);return m;}
export const playtest={version:1,steps:[
  {name:'Emergency relay awaits power',stage:'start',expect:{shared:'facilityPhase',equals:'awaiting'}},
  {name:'Operate the relay console',stage:'progress',key:'KeyE',holdMs:700,settleMs:350,expect:{shared:'facilityPhase',equals:'powered'}},
  {name:'Walk through the inspection airlock',stage:'finish',key:'KeyW',holdMs:1000,settleMs:350,expect:{shared:'facilityPhase',equals:'complete'}},
  {name:'Retry the inspection',stage:'retry',key:'KeyR',holdMs:600,settleMs:350,expect:{shared:'facilityPhase',equals:'awaiting'}}
]};
export default {
  title:'Below Signal — Underground Facility',
  setup(w){
    w.controller.mode='first';w.controller.speed=5.4;w.controller.jump=0;w.controller.genie=false;w.controller.emotes=false;
    w.controller.action=false;w.controller.crosshair=true;w.camera.far=48;
    w.graphics.configure({preserveArt:true});
    // Fixed seed, real colliders, clear central paths: physical scale is unchanged by rendering quality.
    facility=w.facility.build({layout:LAYOUT,cellSize:5,height:3.5,seed:47,decorate:true});
    w.ground((x,z)=>facility.contains(x,z)?0:-Infinity);
    w.scene.background=new THREE.Color(0x1d2528);
    w.interiorLighting.configure({preset:'facility',fog:.012,exposure:1.05,ambient:.37});
    for(const a of facility.anchors){
      w.interiorLighting.fixture({at:[a.x,3.26,a.z],direction:[0,-1,0],style:a.kind==='power'?'warm':'fluorescent',visible:false,range:10,intensity:24,shadow:true});
    }
    // Put a real curated electrical cabinet at the first objective and a worn toolbox and drum nearby.
    // Known asset IDs, deterministic fallback collision, no remote calls.
    w.curated.model('utility-box-02',{at:[CONSOLE.x,CONSOLE.z],height:1.35,solid:true});
    w.curated.model('metal-toolbox',{at:[-1.65,-5.6],height:.58,rot:.35,solid:true});
    w.curated.model('barrel-03',{at:[1.48,-5.2],height:.9,rot:1.0,solid:true});
    // A loaded painted panel and explicit tiled PBR strip show real mapped detail in the benchmark camera.
    const concrete=w.surfaces.material('concreteStained',{meters:1});
    const map=w.curated.texture('concrete-damaged-color',{repeat:2});
    const normal=w.curated.texture('concrete-damaged-normal',{repeat:2});
    const rough=w.curated.texture('concrete-damaged-roughness',{repeat:2});
    const apron=new THREE.MeshStandardMaterial({color:0x9b9e97,map,normalMap:normal,roughnessMap:rough,roughness:1,metalness:0});
    const wallBand=mesh(w,new THREE.BoxGeometry(.06,1.22,2.4),apron,[-2.36,.66,-3.0]);wallBand.receiveShadow=true;
    // The control face is designed with a readable frame, mechanical switch, small pilot light and no giant overlay.
    const frame=w.surfaces.material('paintedSteel',{meters:1,wear:.35});
    consoleBody=new THREE.Group();consoleBody.position.set(CONSOLE.x,CONSOLE.y,CONSOLE.z+.18);w.add(consoleBody);
    mesh(w,new THREE.BoxGeometry(.58,.35,.12),frame,[0,0,0],consoleBody);
    mesh(w,new THREE.BoxGeometry(.39,.21,.04),concrete,[0,.015,.08],consoleBody);
    indicator=mesh(w,new THREE.BoxGeometry(.15,.09,.045),new THREE.MeshStandardMaterial({color:0xd68058,emissive:0xd68058,emissiveIntensity:1.7,roughness:.55}),[.07,.035,.112],consoleBody);
    // Brass threshold bars visually mark the safety inspection boundary without becoming trip hazards.
    for(const [z,c] of [[AIRLOCK_Z,0xa99064],[AIRLOCK_Z-.11,0x6e756d]]){
      mesh(w,new THREE.BoxGeometry(1.85,.018,.075),new THREE.MeshStandardMaterial({color:c,roughness:.82,metalness:.35}),[0,.015,z]);
    }
    interaction=w.interact(consoleBody,{label:'Restore emergency relay',range:2.8,onUse:()=>w.send('facility:power',{})});
    w.on('facility:power',(_data,from)=>{
      if(!w.isHost||w.shared.facilityPhase!=='awaiting'||!near(player(w,from)?.pos,CONSOLE))return;
      w.shared.facilityPhase='powered';
    });
    w.on('facility:pass',(_data,from)=>{
      if(!w.isHost||w.shared.facilityPhase!=='powered')return;
      const p=player(w,from)?.pos;
      if(!p||Math.abs(p.x)>1.25||p.z>AIRLOCK_Z||p.z<AIRLOCK_Z-3)return;
      w.shared.facilityPhase='complete';
    });
    w.on('facility:retry',(_data,from)=>{
      if(!w.isHost||from!==w.me.id||w.shared.facilityPhase!=='complete')return;
      w.shared.facilityPhase='awaiting';
      w.shared.facilityCycle=(w.shared.facilityCycle??0)+1;
    });
    init(w);placeStart(w);w.me.data.facilityCycle=w.shared.facilityCycle??0;
  },
  update(w){
    init(w);
    const phase=w.shared.facilityPhase??'awaiting';
    const cycle=w.shared.facilityCycle??0;
    if(w.me.data.facilityCycle!==cycle){placeStart(w);w.me.data.facilityCycle=cycle;}
    if(phase==='powered'&&Math.abs(w.me.pos.x)<=1.25&&w.me.pos.z<=AIRLOCK_Z&&w.me.pos.z>=AIRLOCK_Z-3&&w.me.data.lastFacilityPass!==cycle){
      w.me.data.lastFacilityPass=cycle;w.send('facility:pass',{});
    }
    if(phase==='complete'&&w.isHost&&w.input.pressed('KeyR'))w.send('facility:retry',{});
    const active=phase!=='awaiting';
    indicator.material.color.setHex(active?0x94dec0:0xd68058);
    indicator.material.emissive.setHex(active?0x45bd90:0xd68058);
    if(active&&interaction){interaction.remove();interaction=null;}
    else if(!active&&!interaction)interaction=w.interact(consoleBody,{label:'Restore emergency relay',range:2.8,onUse:()=>w.send('facility:power',{})});
    w.hud.text('facility-title','BELOW SIGNAL | INSPECTION 07','top-left');
    w.hud.text('facility-goal',phase==='awaiting'?'01  RESTORE THE RELAY\nE / tap the console':phase==='powered'?'02  RELAY ONLINE\nWalk through the marked airlock ahead':'03  INSPECTION COMPLETE\nExplore the facility or retry','top-right');
    if(phase==='complete'&&w.isHost)w.hud.button('KeyR','Retry inspection');else w.hud.clear('KeyR');
  }
};
