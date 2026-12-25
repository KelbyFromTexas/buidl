// @buidl-art {"version":2,"style":"Weathered expedition sci-fi, cinematic dusk and practical signal technology.","palette":{"base":"#35434d","secondary":"#adb3b3","accent":"#8bf5ef","goal":"#f7af58","danger":"#e5655a"},"forms":"Reinforced concrete gantry, bevelled signal pylons, sculpted cliff ridges, copper and steel.","lighting":"Cool dusk fill, warm horizon rim, sparse cyan instrument lights.","motion":"Weighted calibration pulses and subtle camera response; no mandatory shake.","effects":"Concentric impact rings and a steady warm objective marker.","audio":"No authored music; visual confirmation is sufficient.","hud":"Circuit field instrumentation: objective, relay count, progress, and custom result panel.","board":{"hero":"Three weathered signal pylons lead to a broad three-lens gantry.","material":"Stone, painted metal, rubber seals, glass-like signal faces.","composition":"Open chicane with broad sky and high ridges framing the distant gantry.","reference":"An amber guide trail through a blue-gray dusk outpost; cyan lights mark restored technology.","ui":"Compact monospaced readouts and a left-aligned mission briefing.","motion":"A short compression, pulse and return as each relay comes alive."}}
import * as THREE from 'three';

const STATIONS = [[0,11.4],[3,-1],[0,-18]];
const START = [0,13];
const RANGE = 2.7;
let units=[], actors=[], started=false, last=-1, epoch=-1, showingResult=false, useHandle=null, useIndex=-1;
const near = (p, [x,z]) => Math.hypot(p.x-x,p.z-z) <= RANGE;
const resetLocal = world => { world.me.pos.set(START[0],0,START[1]); world.me.vel.set(0,0,0); world.me.yaw=0; };
const head = (world, title, description, actions, handler, kind='title') => world.ui.menu({ kind, eyebrow:'OUTPOST 07 / RELAY OPERATIONS',title,description,actions},handler);
function begin(world) {started=true;world.controller.speed=7;world.controller.jump=7;world.ui.notice('Walk to the lit pylon. E / Use to calibrate.');}
function finish(world) {
  showingResult=true;world.controller.speed=0;world.controller.jump=0;
  head(world,'Signal restored','All three relays are online. This outpost is back on the network.',
    world.isHost?[{id:'retry',label:'Recommission outpost',hint:'Reset the relay mission'}]:[{id:'continue',label:'Explore outpost',hint:'The host can restart the mission'}],
    id=>{if(id==='retry'&&world.isHost)world.send('relay-reset',{});else {world.controller.speed=7;world.controller.jump=7;}},'result');
}
function surface(world,geometry,material,position){
  const mesh=new THREE.Mesh(geometry,material);mesh.position.set(...position);mesh.receiveShadow=true;world.add(mesh);return mesh;
}
function pathStrip(world,points) {
  const pos=[],indices=[];
  for(let i=0;i<points.length;i++){
    const a=points[Math.max(0,i-1)],b=points[Math.min(points.length-1,i+1)],dx=b[0]-a[0],dz=b[1]-a[1],len=Math.hypot(dx,dz);
    for(const side of [-1,1])pos.push(points[i][0]+side*dz/len*2.2,.025,points[i][1]-side*dx/len*2.2);
    if(i){const k=i*2;indices.push(k-2,k,k-1,k-1,k,k+1);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setIndex(indices);g.computeVertexNormals();
  const road=world.surfaces.material('stone',{color:0x52565b,roughness:.88});road.side=THREE.DoubleSide;
  surface(world,g,road,[0,0,0]);
  // Subtle shoulder trim: discrete painted markings outside the running line.
  const stripe=new THREE.MeshStandardMaterial({color:0xb6aa8d,roughness:.85});
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1],[a,b]=points[i],dx=a-x,dz=b-z,len=Math.hypot(dx,dz);
    for(const side of [-1,1]){
      const m=surface(world,new THREE.BoxGeometry(.10,.035,len*.80),stripe,[(x+a)/2+side*dz/len*2.04,.052,(z+b)/2-side*dx/len*2.04]);m.rotation.y=Math.atan2(dx,dz);
    }
  }
}
export const playtest={version:1,steps:[
  {name:'Begin mission',key:'Enter',holdMs:140,settleMs:180,expect:{hud:'ui:objective',contains:'Calibrate relay 1'}},
  {name:'Calibrate nearby relay',key:'KeyE',holdMs:220,settleMs:180,expect:{shared:'relayCount',equals:1}},
  {name:'Walk towards the second relay',key:'KeyW',holdMs:700,expect:{move:0.25}}
]};
export default {
  title:'The Last Signal',
  setup(world){
    units=[];actors=[];started=false;last=-1;epoch=-1;showingResult=false;useHandle=null;useIndex=-1;
    world.graphics.configure({quality:'auto',exposure:1.06});
    world.sky(0x40586c,0xf1aa7c);
    world.scene.fog=new THREE.Fog(0x9b8d85,42,112);
    world.scene.add(new THREE.HemisphereLight(0xd2ebff,0x766858,2.1));
    const sun=new THREE.DirectionalLight(0xffd4a0,2.0);sun.position.set(-24,32,-34);sun.castShadow=true;sun.userData.graphicsShadow=true;
    Object.assign(sun.shadow.camera,{left:-34,right:34,top:34,bottom:-34,far:100});world.add(sun);
    world.surfaces.environment('dusk');
    world.ground((x,z)=>Math.abs(x)<20&&z>-34&&z<22?0:-Infinity);
    surface(world,new THREE.BoxGeometry(40,.8,56),world.surfaces.material('stone',{color:0x35434d,roughness:.96}),[0,-.4,-6]);
    // Authored cliffs frame the playable strip; no decorative rock in the route.
    const cliff=world.surfaces.material('stone',{color:0x46525b,roughness:1});
    for(const side of [-1,1])for(let i=0;i<7;i++){
      const height=6+(i%3)*4;
      const g=new THREE.CylinderGeometry(3.1,5.3,height,7,3);
      const pos=g.attributes.position;
      for(let j=0;j<pos.count;j++){const x=pos.getX(j),y=pos.getY(j),z=pos.getZ(j);
        const a=Math.atan2(z,x),scale=1+.10*Math.sin(3*a+i)+.09*Math.cos(y*.9+a*2+i);
        pos.setXYZ(j,x*scale+.035*y*y/height,y,z*scale+.17*y);
      }g.computeVertexNormals();
      const m=surface(world,g,cliff,[side*(19+(i%2)*1.8),height/2-1,18-i*8.5]);m.rotation.y=i*.75;m.castShadow=true;
    }
    const section=world.levelcraft.compose('signal-circuit',{seed:73,detail:'balanced'});
    pathStrip(world,section.plan.route);
    world.props.batch('relay-case',[{at:[-5,10],scale:1.1},{at:[5,5],scale:.8},{at:[-6,-1],scale:1.1},{at:[5,-15],rot:.6}]);
    world.props.make('conduit-gate',{at:[0,-29],scale:1.2});
    const activeMat=new THREE.MeshStandardMaterial({color:0xffb36b,emissive:0xff8741,emissiveIntensity:.65,roughness:.4});
    for(let i=0;i<STATIONS.length;i++){
      const [x,z]=STATIONS[i];
      // Keep the center of the path open; an interactable instrument sits on its shoulder.
      const root=new THREE.Group();root.position.set(x+1.2,0,z);world.add(root);
      const actor=world.motion.actor({height:.65});root.add(actor.root);actor.visual.add(world.props.make('signal-pylon',{add:false,scale:.82}));
      const lamp=new THREE.Mesh(new THREE.OctahedronGeometry(.28),activeMat.clone());lamp.position.set(0,2.2,0);actor.visual.add(lamp);
      const base=new THREE.Mesh(new THREE.CylinderGeometry(.72,.92,.12,12),world.surfaces.material('brushedMetal',{color:0x607a80}));base.position.y=.06;root.add(base);
      units.push({root,lamp});actors.push(actor);

    }
    world.on('relay-calibrate',(data,from)=>{
      if(!world.isHost||data?.i!==world.shared.relayCount||!Number.isInteger(data.i)||!STATIONS[data.i])return;
      const p=from===world.me.id?world.me:world.players.get(from);
      if(!p||!near(p.pos,STATIONS[data.i]))return;
      world.shared.relayCount++;
    });
    world.on('relay-reset',(_,from)=>{if(!world.isHost||from!==world.me.id||world.shared.relayCount!==3)return;world.shared.relayCount=0;world.shared.relayEpoch=(world.shared.relayEpoch??0)+1;});
    world.controller.mode='third';world.controller.distance=6;world.controller.action=false;world.controller.speed=0;world.controller.jump=0;world.controller.emotes=false;world.controller.genie=false;
    world.avatarFactory=player=>{const body=world.kit.avatar({avatar:{...player.avatar,color:0x547681,pants:0x273846,hat:'none'}});const helmet=world.props.make('visor-helm',{add:false,scale:1.04});helmet.position.y=-.055;body.userData.bones?.head?.add(helmet);return body;};
    world.me.pitch=-.13;resetLocal(world);world.ui.theme('circuit');
    head(world,'The Last Signal','Three relays are offline. Follow the old service line, calibrate each station in order, and bring the outpost back online.',
      [{id:'begin',label:'Begin expedition',hint:'WASD / stick · E / Use'}],()=>begin(world));
  },
  captureHandoff(world){return {version:1,started,showingResult,resultMenu:showingResult&&world.ui.open};},
  restoreHandoff(world,data){
    if(data?.version!==1||typeof data.started!=='boolean'||typeof data.showingResult!=='boolean')return;
    started=data.started;showingResult=data.showingResult;epoch=world.shared.relayEpoch??0;last=-1;
    if(started){world.ui.close();world.controller.speed=7;world.controller.jump=7;
      if(showingResult&&data.resultMenu===true&&world.shared.relayCount===3)finish(world);
    }
  },
  update(world){
    if(world.isHost&&world.shared.relayCount===undefined){world.shared.relayCount=0;world.shared.relayEpoch=0;}
    const count=Number.isInteger(world.shared.relayCount)?Math.max(0,Math.min(3,world.shared.relayCount)):0;
    const version=world.shared.relayEpoch??0;
    if(epoch!==version){if(epoch>=0){resetLocal(world);showingResult=false;world.ui.close();begin(world);}epoch=version;last=-1;}
    if(count!==last){
      units.forEach(({lamp},i)=>{const color=i<count?0x77e5cc:i===count?0xffad55:0x4d6b75;lamp.material.color.setHex(color);lamp.material.emissive.setHex(color);lamp.material.emissiveIntensity=i<=count?.65:.05;});
      if(last>=0&&count>last){const i=count-1;actors[i]?.cue('collect');world.fx.impact({at:[STATIONS[i][0]+1.2,.12,STATIONS[i][1]],color:0x77e5cc,radius:1.2});world.motion.camera('impact',{strength:.25});world.ui.notice('RELAY '+count+' ONLINE');}
      last=count;
    }
    if(started&&count===3&&!showingResult)finish(world);
    const nextUse=started&&count<3?count:-1;
    if(nextUse!==useIndex){
      useHandle?.remove();useHandle=null;useIndex=nextUse;
      if(nextUse>=0)useHandle=world.interact(units[nextUse].root,{range:3.1,label:'Calibrate relay '+(nextUse+1),
        onUse:()=>{if(started&&nextUse===(world.shared.relayCount??0)&&near(world.me.pos,STATIONS[nextUse]))world.send('relay-calibrate',{i:nextUse});}});
    }
    if(world.me.pos.y<-8||Math.abs(world.me.pos.x)>20||world.me.pos.z<-34||world.me.pos.z>22)resetLocal(world);
    world.ui.hud({section:'RELAY OPERATIONS',objective:count<3?'Calibrate relay '+(count+1):'All relays restored',stats:[{label:'ONLINE',value:count,max:3}]});
    // Active objective reads by silhouette, not only by color.
    units.forEach(({lamp},i)=>{lamp.rotation.y=world.graphics.reducedMotion?0:world.time*.55;lamp.scale.setScalar(i===count?1.2:.8);});
  },
};
