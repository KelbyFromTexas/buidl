// Presentation-only hand goals for the built-in humanoid. Never change a player's
// collision body, network state or whether gameplay considers an interaction legal.
import { solveTwoBone } from './locomotion.js';

const SIDES=['L','R'];
const vector=(THREE,v)=>{
  const a=Array.isArray(v)&&v.length===3?v:v?.isVector3?[v.x,v.y,v.z]:null;
  return a?.every(n=>typeof n==='number'&&Number.isFinite(n))?new THREE.Vector3(...a):null;
};
const clamp01=n=>Math.max(0,Math.min(1,n));

/** Bounded two-slot registry per connected player: world point, thing id or scene Object3D. */
export function createAvatarReach(world){
  const {THREE}=world, targets=new Map();
  function set(side,target,options={}){
    if(!SIDES.includes(side)||!options||typeof options!=='object')return false;
    const id=options.playerId??world.me.id;
    if(typeof id!=='string'||(id!==world.me.id&&!world.players.has(id)))return false;
    const entry=targets.get(id)??{};
    if(target==null){delete entry[side];if(!entry.L&&!entry.R)targets.delete(id);return true;}
    const point=vector(THREE,target), object=target instanceof THREE.Object3D?target:null;
    const thing=typeof target==='string'&&world.things.has(target)?target:null;
    if(!point&&!object&&!thing)return false;
    const offset=vector(THREE,options.offset??[0,0,0]);
    if(!offset)return false;
    const weight=options.weight??1, seconds=options.seconds??null;
    if(typeof weight!=='number'||!Number.isFinite(weight)||
      (seconds!==null&&(typeof seconds!=='number'||!Number.isFinite(seconds)||seconds<=0||seconds>60)))return false;
    entry[side]={point,object,thing,offset,weight:clamp01(weight),until:seconds===null?Infinity:world.time+seconds};
    targets.set(id,entry);return true;
  }
  function attached(object){
    let p=object;
    for(let depth=0;p&&depth<128;depth++,p=p.parent)if(p===world.scene)return true;
    return false;
  }
  /** Resolve once per animation step against current scene transforms; a removed target expires. */
  function get(id){
    const entry=targets.get(id);
    if(!entry)return null;
    const result={};
    for(const side of SIDES){
      const e=entry[side];if(!e)continue;
      if(world.time>=e.until){delete entry[side];continue;}
      const object=e.thing?world.things.get(e.thing)?.object:e.object;
      let goal;
      if(e.point)goal=e.point.clone().add(e.offset);
      else if(object&&attached(object)){object.updateWorldMatrix(true,false);goal=object.localToWorld(e.offset.clone());}
      else {delete entry[side];continue;}
      if([goal.x,goal.y,goal.z].every(Number.isFinite))result[side]={goal,weight:e.weight};
      else delete entry[side];
    }
    if(!entry.L&&!entry.R)targets.delete(id);
    return result;
  }
  return {set,get,drop:id=>targets.delete(id), rekey(from,to){if(from!==to&&targets.has(from)){targets.set(to,targets.get(from));targets.delete(from);}}};
}

/** After clip blending, steer each wrist to a reachable goal, keeping limb lengths fixed.
 * Fade out when cleared; reject invalid/too-far targets instead of stretching. */
export function createHandPlacement(THREE,root,bones){
  const state=Object.fromEntries(SIDES.map(side=>[side,{weight:0,goal:null,error:null,clamped:false}]));
  function reset(){for(const s of Object.values(state)){s.weight=0;s.goal=null;s.error=null;s.clamped=false;}}
  function apply(dt,goals,allowArm=()=>true){
    const k=1-Math.exp(-Math.max(0,Math.min(.3,dt))*20);
    for(const side of SIDES){
      const s=state[side], upper=bones['arm'+side],lower=bones['fore'+side],end=bones['hand'+side];
      if(!upper||!lower||!end||!allowArm(side)){Object.assign(s,{weight:0,goal:null,error:null,clamped:false});continue;}
      const request=goals?.[side], target=vector(THREE,request?.goal);
      if(target)s.goal=target;
      const desired=target&&Number.isFinite(request.weight)?clamp01(request.weight):0;
      s.weight+=(desired-s.weight)*k;
      s.error=null;s.clamped=false;
      if(!s.goal||s.weight<.01){s.goal=null;s.weight=0;continue;}
      upper.updateWorldMatrix(true,true);
      const a=upper.getWorldPosition(new THREE.Vector3()),b=lower.getWorldPosition(new THREE.Vector3()),c=end.getWorldPosition(new THREE.Vector3());
      const length=a.distanceTo(b)+b.distanceTo(c);
      // A goal several body-lengths away should not pin the arm toward the horizon.
      if(length<1e-5||s.goal.distanceTo(a)>length*2){s.goal=null;s.weight=0;continue;}
      const pole=new THREE.Vector3(side==='L'?-1:1,-.45,.35).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()));
      const solved=solveTwoBone(THREE,upper,lower,end,s.goal,{pole,minBend:5,maxBend:150,weight:s.weight});
      if(solved.ok){s.error=solved.error;s.clamped=solved.clamped;}
      else{s.weight=0;s.goal=null;}
    }
  }
  const status=()=>Object.fromEntries(SIDES.map(side=>[side,{weight:state[side].weight,error:state[side].error,clamped:state[side].clamped}]));
  return {apply,reset,status};
}
