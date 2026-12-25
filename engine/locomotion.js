// Optional presentation-only avatar locomotion. Neither a root-motion controller nor
// a collision solver: the existing player simulation remains authoritative.
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const finite=(x,fallback,lo,hi)=>clamp(typeof x==='number'&&Number.isFinite(x)?x:fallback,lo,hi);
const smooth=(a,b,x)=>{ const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t); };
export const LOCOMOTION_DEFAULTS=Object.freeze({
  enabled:false, walkSpeed:1.8, runSpeed:5.2, strideWalk:1.2, strideRun:2.2,
  footIK:true, motionMatch:true, maxStep:.24, maxSlope:35,
});
export function locomotionSettings(input={}) {
  const walkSpeed=finite(input.walkSpeed,1.8,.5,8);
  return Object.freeze({
    enabled:input.enabled===true, walkSpeed,
    runSpeed:finite(input.runSpeed,Math.max(5.2,walkSpeed+.25),walkSpeed+.25,16),
    strideWalk:finite(input.strideWalk,1.2,.3,4), strideRun:finite(input.strideRun,2.2,.4,6),
    footIK:input.footIK!==false,motionMatch:input.motionMatch!==false,
    maxStep:finite(input.maxStep,.24,.02,.5),maxSlope:finite(input.maxSlope,35,0,60),
  });
}
/** One-dimensional speed blend space: normalized idle/walk/run; original direction
 * and backwards controls stay in the rig's procedural torso layer. */
export function locomotionBlend(speed, settings=LOCOMOTION_DEFAULTS) {
  speed=finite(speed,0,0,30);
  const walking=smooth(.08,settings.walkSpeed,speed), running=smooth(settings.walkSpeed,settings.runSpeed,speed);
  return {idle:1-walking,walk:walking*(1-running),run:walking*running};
}
export function strideFrequency(speed,weights,settings) {
  const moving=weights.walk+weights.run;
  if(moving<.001)return 0;
  const stride=(weights.walk*settings.strideWalk+weights.run*settings.strideRun)/moving;
  return clamp(speed/stride,0,4);
}
/** Bounded nearest-pose entry matching over the baked gait table, not a mocap
 * database. Searches no more than 36 corresponding walk/run phase samples.
 * Quaternion signs are immaterial; stable tie-break is first phase. */
export function matchLocomotionPhase(pose,walk,run,weights,joints) {
  const rows=Math.min(36,walk.rows,run.rows);
  if(!rows)return 0;
  const q=new Float64Array(4);
  let best=Infinity,bestPhase=0;
  const r=weights.run/Math.max(.0001,weights.walk+weights.run);
  for(let i=0;i<rows;i++) {
    const phase=i/rows;
    const a=Math.floor(phase*walk.rows)*(walk.n*4+3),b=Math.floor(phase*run.rows)*(run.n*4+3);
    let score=0;
    for(const j of joints) {
      if(j<0||j>=walk.n||j>=run.n) continue;
      const x=a+j*4,y=b+j*4,z=j*4;
      let dot=0,len=0,pdot=0;
      for(let k=0;k<4;k++)dot+=walk.table[x+k]*run.table[y+k];
      const sign=dot<0?-1:1;
      for(let k=0;k<4;k++){q[k]=walk.table[x+k]*(1-r)+run.table[y+k]*r*sign;len+=q[k]*q[k];pdot+=pose[z+k]*q[k];}
      score+=1-clamp(Math.abs(pdot)/Math.max(1e-8,Math.sqrt(len)),0,1);
    }
    if(score<best-1e-9){best=score;bestPhase=phase;}
  }
  return bestPhase;
}

const unitScale = v => v.x>0 && Math.abs(v.x-v.y)<1e-5*Math.max(1,v.x) && Math.abs(v.x-v.z)<1e-5*Math.max(1,v.x);
/** Analytic two-bone IK: pole is a world-space direction toward the bend,
 * min/max bend are degrees of flex from straight. Non-uniform/mirrored chains
 * and zero-length bones fail closed. No positions or lengths are changed. */
export function solveTwoBone(THREE, upper, lower, end, target, options={}) {
  if(!upper?.isObject3D||lower?.parent!==upper||end?.parent!==lower)return {ok:false,error:'invalid-chain'};
  const make=v=>Array.isArray(v)&&v.length===3?new THREE.Vector3(...v):v?.isVector3?v.clone():null;
  if(!options||typeof options!=='object')options={};
  const goal=make(target);
  if(!goal||![goal.x,goal.y,goal.z].every(Number.isFinite))return {ok:false,error:'invalid-target'};
  upper.updateWorldMatrix(true,true);
  for(const bone of [upper,lower,end]){
    const scale=bone.getWorldScale(new THREE.Vector3());
    if(!unitScale(scale)||!Number.isFinite(scale.x))return {ok:false,error:'unsupported-scale'};
  }
  const A=upper.getWorldPosition(new THREE.Vector3()), B=lower.getWorldPosition(new THREE.Vector3()), C=end.getWorldPosition(new THREE.Vector3());
  const l1=A.distanceTo(B),l2=B.distanceTo(C);
  if(!(l1>1e-5&&l2>1e-5&&Number.isFinite(l1+l2)))return {ok:false,error:'degenerate-chain'};
  const dir=goal.clone().sub(A),distance=dir.length();
  if(distance<1e-6)dir.copy(C).sub(A);
  if(dir.lengthSq()<1e-10) dir.copy(B).sub(A);
  dir.normalize();
  const min=finite(options.minBend,4,0,170)*Math.PI/180;
  const max=finite(options.maxBend,150,min*180/Math.PI,179)*Math.PI/180;
  const lengthAt=angle=>Math.sqrt(Math.max(1e-12,l1*l1+l2*l2+2*l1*l2*Math.cos(angle)));
  const d=clamp(distance,lengthAt(max),lengthAt(min));
  const suppliedPole=make(options.pole);
  if(options.pole!==undefined&&!suppliedPole)return {ok:false,error:'invalid-pole'};
  const out=suppliedPole??B.clone().sub(A);
  if(![out.x,out.y,out.z].every(Number.isFinite))return {ok:false,error:'invalid-pole'};
  out.addScaledVector(dir,-out.dot(dir));
  if(out.lengthSq()<1e-10){out.copy(B).sub(A).addScaledVector(dir,-B.clone().sub(A).dot(dir));}
  if(out.lengthSq()<1e-10){out.set(Math.abs(dir.x)<.7?1:0,Math.abs(dir.x)<.7?0:1,0).addScaledVector(dir,-out.dot(dir));}
  out.normalize();
  const along=(l1*l1-l2*l2+d*d)/(2*d);
  const knee=A.clone().addScaledVector(dir,along).addScaledVector(out,Math.sqrt(Math.max(0,l1*l1-along*along)));
  const tip=A.clone().addScaledVector(dir,d);
  const weight=finite(options.weight,1,0,1);
  const oldUpper=upper.quaternion.clone(),oldLower=lower.quaternion.clone();
  function aim(bone,child,where){
    const origin=bone.getWorldPosition(new THREE.Vector3());
    const from=child.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
    const to=where.clone().sub(origin).normalize();
    if(from.lengthSq()<1e-10||to.lengthSq()<1e-10)return;
    const desired=new THREE.Quaternion().setFromUnitVectors(from,to).multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
    if(bone.parent)desired.premultiply(bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert());
    bone.quaternion.copy(desired).normalize();bone.updateWorldMatrix(false,true);
  }
  aim(upper,lower,knee);aim(lower,end,tip);
  upper.quaternion.slerp(oldUpper,1-weight).normalize();lower.quaternion.slerp(oldLower,1-weight).normalize();
  upper.updateWorldMatrix(false,true);
  const achieved=end.getWorldPosition(new THREE.Vector3());
  return {ok:true,clamped:Math.abs(d-distance)>1e-5,error:achieved.distanceTo(goal)};
}

/** A local plant lock per ankle. Terrain only: reject ledges, voids, steep slopes,
 * elevated platforms, airborne poses and discontinuities rather than stretching a leg. */
export function createFootPlacement(THREE,root,bones,shape) {
  const feet=['L','R'].map(side=>({side,lock:null,weight:0}));
  let pelvisOffset=0;
  const reset=()=>{for(const state of feet){state.lock=null;state.weight=0;}pelvisOffset=0;};
  let previous=null;
  function apply(dt,{sample,phase,weights,settings,grounded,allowLeg=()=>true}) {
    if(!grounded||typeof sample!=='function'||!bones.footL||!bones.footR){reset();previous=null;return 0;}
    root.updateWorldMatrix(true,true);
    const origin=root.getWorldPosition(new THREE.Vector3()),scale=root.getWorldScale(new THREE.Vector3());
    if(!unitScale(scale)){reset();previous=null;return 0;}
    if(previous&&previous.distanceTo(origin)>Math.max(1,scale.x*1.5))reset();
    previous=origin.clone();
    let base;
    try{base=sample(origin.x,origin.z);}catch{reset();return 0;}
    if(!Number.isFinite(base)||Math.abs(base-origin.y)>.18*scale.x){reset();return 0;}
    const stride=weights.walk+weights.run, stance=.58-.18*weights.run/Math.max(.001,stride);
    // Plan contacts once, with the same validated terrain samples used for
    // both the optional crouch and leg solve.
    let crouch=0;
    const plans=[];
    for(const state of feet){
      const {side}=state, upper=bones['thigh'+side],lower=bones['shin'+side],end=bones['foot'+side];
      if(!upper||!lower||!end||!allowLeg(side)){state.weight=0;state.lock=null;continue;}
      const p=((phase+(side==='R'?.5:0))%1+1)%1;
      const movingContact=p<stance?smooth(0,.10,p)*(1-smooth(stance-.12,stance,p)):0;
      const contact=1-stride+stride*movingContact;
      const ankle=end.getWorldPosition(new THREE.Vector3());
      if(contact<.06)state.lock=null;
      if(contact>.45&&!state.lock)state.lock=ankle.clone();
      const x=state.lock?.x??ankle.x,z=state.lock?.z??ankle.z;
      let y,nx,nz;
      try{
        const e=.07*scale.x;
        y=sample(x,z);nx=(sample(x+e,z)-sample(x-e,z))/(2*e);nz=(sample(x,z+e)-sample(x,z-e))/(2*e);
      }catch{y=NaN;}
      const grade=Math.atan(Math.hypot(nx,nz));
      const height=(shape['foot'+side]?.[2]??.09)*scale.x;
      if(![y,nx,nz].every(Number.isFinite)||Math.abs(y-base)>settings.maxStep*scale.x||grade>settings.maxSlope*Math.PI/180||
          (state.lock&&Math.hypot(x-ankle.x,z-ankle.z)>.24*scale.x)){state.lock=null;state.weight=0;continue;}
      const target=new THREE.Vector3(x,y+height,z),offset=target.y-ankle.y;
      if(Math.abs(offset)>settings.maxStep*scale.x){state.lock=null;state.weight=0;continue;}
      crouch=Math.max(crouch,Math.max(0,base-y)/scale.x*contact);
      plans.push({state,side,upper,lower,end,target,nx,nz,contact});
    }
    // Lower the *hips bone only* toward a downhill planted foot. A small visual
    // crouch keeps legs in anatomical reach; the collision capsule and root stay put.
    pelvisOffset+=(Math.min(settings.maxStep*.6,crouch)-pelvisOffset)*(1-Math.exp(-Math.max(0,dt)*14));
    if(bones.hips&&pelvisOffset>.001){bones.hips.position.y-=pelvisOffset;bones.hips.updateWorldMatrix(false,true);}
    let amount=0;
    for(const {state,side,upper,lower,end,target,nx,nz,contact} of plans){
      state.weight+=(contact-state.weight)*(1-Math.exp(-Math.max(0,dt)*18));
      if(state.weight<.01)continue;
      const orientation=end.getWorldQuaternion(new THREE.Quaternion()),parent=lower.getWorldQuaternion(new THREE.Quaternion());
      // Bend toward the character's forward axis. Retain the ankle orientation
      // before leg correction (including yaw/pitch), then gently follow normal.
      const pole=new THREE.Vector3(side==='L'?-.15:.15,.15,-1).applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()));
      const result=solveTwoBone(THREE,upper,lower,end,target,{pole,minBend:4,maxBend:150,weight:state.weight});
      if(result.ok){
        const normal=new THREE.Vector3(-nx,1,-nz).normalize(),tilt=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),normal);
        const desired=orientation.clone().premultiply(tilt);
        orientation.slerp(desired,state.weight);
        end.quaternion.copy(lower.getWorldQuaternion(parent).invert().multiply(orientation)).normalize();
        end.updateWorldMatrix(false,true);amount+=state.weight;
      }
    }
    return amount;
  }
  return {apply,reset};
}
