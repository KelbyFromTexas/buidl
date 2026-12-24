import * as THREE from 'three';
const CRYSTALS=[['amber',0,-1.4],['jade',-4,-6],['azure',4,-10]];
const NAME='relay';
let collect,quest,grade,meshes=[],interactions=[],lastScore=-1;
const pos=(world,id)=>id===world.me.id?world.me.pos:world.players.get(id)?.pos;
const within=(p,x,z)=>p&&Math.hypot(p.x-x,p.z-z)<2.6;
const COLORS=[0xffc46d,0x79ebbf,0x7ab8f8];
const mesh=(w,g,m,x,y,z)=>{const o=new THREE.Mesh(g,m);o.position.set(x,y,z);o.castShadow=o.receiveShadow=true;return w.add(o);};
function init(w){
  if(!w.isHost)return;
  if(!quest.state()?.quests?.[NAME])quest.command({type:'accept',quest:NAME});
  w.shared.trailElapsed??=0;
  w.shared.trailScore??=0;
}
function reset(w){
  collect.reset();quest.reset();grade.reset();w.shared.trailElapsed=0;w.shared.trailScore=0;w.shared.trailGrade='';init(w);
}
export const playtest={version:1,steps:[
  {name:'Collect the first crystal',key:'KeyE',holdMs:300,settleMs:350,expect:{shared:'trailScore',equals:1}},
  {name:'Score is reflected in HUD',expect:{hud:'trail-score',contains:'1 / 3'}},
  {name:'Walk along the route',key:'KeyW',holdMs:800,expect:{move:0.2}}
]};
export default {
  title:'Crystal Relay — Mod Starter',
  setup(w){
    meshes=[];interactions=[];lastScore=-1;
    // These are three executable rule mods; the game supplies scene, collision,
    // keyboard/touch interactions, host validation, presentation and replay.
    collect=w.mods.install('platformer.collect',{scope:'shared'});
    quest=w.mods.install('rpg.quest-journal',{scope:'shared',config:{target:3}});
    grade=w.mods.install('platformer.grading',{scope:'shared',config:{target:35,required:3}});
    init(w);
    w.controller.speed=7;w.controller.jump=7;w.controller.genie=false;w.controller.action=false;w.controller.emotes=false;
    w.camera.far=180;w.me.pitch=-.21;
    w.sky(0x374663,0xefbb9f);w.scene.fog=new THREE.Fog(0xefbb9f,40,120);
    w.scene.add(new THREE.HemisphereLight(0xd2e9ff,0x6a665d,2.0));
    const sun=new THREE.DirectionalLight(0xffdda9,2.2);sun.position.set(-15,24,9);sun.castShadow=true;sun.userData.graphicsShadow=true;w.scene.add(sun);
    const stone=w.surfaces.material('stone',{color:0x7d87a1,roughness:.83});
    const bronze=w.surfaces.material('brushedMetal',{color:0xb49771});
    w.surfaces.environment('dusk');
    w.ground((x,z)=>Math.hypot(x,z+4)<22?0:-Infinity);
    mesh(w,new THREE.CylinderGeometry(22,18,2,48),stone,0,-1,-4);
    // Warm geometric inlays and tall broken columns form a readable visual route.
    for(let i=0;i<14;i++){
      const a=i*Math.PI*2/14, r=18, h=3+(i%3)*1.35;
      mesh(w,new THREE.CylinderGeometry(.7,1,h,6),stone,Math.cos(a)*r,h/2,-4+Math.sin(a)*r);
      mesh(w,new THREE.CylinderGeometry(.76,.8,.3,6),bronze,Math.cos(a)*r,h+.15,-4+Math.sin(a)*r);
    }
    for(let i=0;i<CRYSTALS.length;i++){
      const [id,x,z]=CRYSTALS[i];
      mesh(w,new THREE.CylinderGeometry(1.15,1.35,.25,12),stone,x,.125,z);
      const ring=mesh(w,new THREE.TorusGeometry(1,.045,6,32),bronze,x,.26,z);ring.rotation.x=-Math.PI/2;
      const material=new THREE.MeshStandardMaterial({color:COLORS[i],roughness:.24,metalness:.23,emissive:COLORS[i],emissiveIntensity:.38});
      const crystal=mesh(w,new THREE.OctahedronGeometry(.7,0),material,x,1.4,z);
      crystal.scale.y=1.55;meshes.push({id,x,z,crystal});
    }
    w.on('modtrail:claim',(data,from)=>{
      if(!w.isHost||!data||typeof data.id!=='string')return;
      const row=CRYSTALS.find(r=>r[0]===data.id);
      if(!row||!within(pos(w,from),row[1],row[2]))return;
      const before=collect.state().balance;
      const after=collect.command({type:'collect',id:row[0]}).state.balance;
      if(after>before){
        quest.command({type:'progress',quest:NAME});w.shared.trailScore=after;
        if(quest.state().quests[NAME].done){const r=grade.command({type:'finish',objectives:after,seconds:w.shared.trailElapsed??0});w.shared.trailGrade=r.state.grade;}
      }
    });
    w.on('modtrail:retry',(_,from)=>{if(w.isHost&&from===w.me.id&&grade.state()?.complete)reset(w);});
  },
  update(w,dt){
    init(w);
    if(w.isHost&&!grade.state()?.complete)w.shared.trailElapsed=Math.min(3600,(w.shared.trailElapsed??0)+dt);
    const score=collect.state()?.balance??0, done=grade.state()?.complete===true;
    const ids=collect.state()?.ids??[];
    if(score!==lastScore){
      for(const old of interactions)old.remove();interactions=[];
      for(const [i,m] of meshes.entries()){
        m.crystal.visible=!ids.includes(m.id);
        if(m.crystal.visible)interactions.push(w.interact(m.crystal,{label:'Recover '+m.id+' crystal',range:2.6,onUse:()=>w.send('modtrail:claim',{id:m.id})}));
        else if(lastScore>=0&&score>lastScore)w.fx.impact({at:[m.x,.3,m.z],color:COLORS[i],radius:1.1});
      }
      lastScore=score;
    }
    for(const [i,m] of meshes.entries())if(m.crystal.visible){m.crystal.rotation.y=w.graphics.reducedMotion?0:w.time*.6+i; m.crystal.position.y=1.4+(w.graphics.reducedMotion?0:Math.sin(w.time*2+i)*.13);}
    w.hud.text('trail-score','Crystals  '+score+' / 3','top-left');
    // The completion grade is derived from the mod, never from a fake UI flag.
    w.hud.text('trail-goal',done?'RELAY COMPLETE · Grade '+(grade.state()?.grade??''):'Recover three crystals','top');
    if(done&&w.isHost){w.hud.button('KeyR','Retry');if(w.input.pressed('KeyR'))w.send('modtrail:retry',{});}else w.hud.clear('KeyR');
  },
};
