// Optional shared digit chains for the built-in player's low-poly hands. The
// original mitt geometry is rigidly weighted to the wrists; only those triangles
// are removed when the optional articulated hand is installed.
const SIDES=['L','R'];
export const DIGITS=Object.freeze(['thumb','index','middle','ring','pinky']);
const LIMITS=Object.freeze([85,100,80]);
const poses={
  open:[0,0,0,0,0],relaxed:[.23,.15,.19,.23,.26],fist:[.72,1,1,1,1],
  cylinder:[.66,.65,.72,.76,.82],pinch:[.9,.8,.28,.4,.55],point:[.65,0,1,1,1],
};
export const GRIP_PRESETS=Object.freeze(Object.keys(poses));
const finite=(v)=>typeof v==='number'&&Number.isFinite(v);
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const RAD=Math.PI/180;
const UV=[.1772,.2213]; // verified solid skin texel from the existing shared player atlas
const geometries=new WeakMap();

/** Keep the engine's original geometry resources untouched and share the new index.
 * Fail closed for an unfamiliar hand topology, including mixed weights. */
export function handlessGeometry(THREE,original,names){
  if(geometries.has(original))return geometries.get(original);
  const wrists=SIDES.map(s=>names.indexOf('hand'+s));
  if(wrists.some(i=>i<0)||!original.index||!original.attributes.skinIndex||!original.attributes.skinWeight)return null;
  const ids=original.attributes.skinIndex,weights=original.attributes.skinWeight;
  function rigid(v,j){let sum=0;for(let k=0;k<4;k++)if(ids.getComponent(v,k)===j)sum+=weights.getComponent(v,k);return sum;}
  const kept=[],removed=[0,0];
  for(let i=0;i<original.index.count;i+=3){
    const tri=[0,1,2].map(k=>original.index.getX(i+k));
    const wrist=wrists.findIndex(j=>tri.every(v=>rigid(v,j)>.999));
    if(wrist>=0){removed[wrist]++;continue;}
    // A triangle partially bound to a wrist would leave an unsafe seam.
    if(wrists.some(j=>tri.some(v=>rigid(v,j)>1e-4)))return null;
    kept.push(...tri);
  }
  if(!removed.every(n=>n>0))return null;
  const geometry=new THREE.BufferGeometry();
  for(const [key,value] of Object.entries(original.attributes))geometry.setAttribute(key,value);
  geometry.setIndex(new THREE.BufferAttribute(new original.index.array.constructor(kept),1));
  geometry.boundingBox=original.boundingBox?.clone()??null;geometry.boundingSphere=original.boundingSphere?.clone()??null;
  const result={geometry,removed};geometries.set(original,result);return result;
}

/** Build one small skinned mesh per wrist, with five three-joint digit chains.
 * The generated capsule segments overlap at the joints to prevent gaps at flexion. */
function handTemplate(THREE,side){
  const sign=side==='L'?1:-1;
  const desc=[{name:'palm'+side,parent:-1,position:[0,0,0],rotation:[0,0,0]}];
  const parts=[{bone:0,kind:'palm'}],chains={};
  const lengths=[[.026,.020,.017],[.033,.026,.020],[.037,.028,.021],[.033,.025,.019],[.028,.021,.016]];
  const spread=[-.048,-.029,-.007,.014,.034];
  for(const [j,digit] of DIGITS.entries()){
    chains[digit]=[];let parent=0;
    for(let i=0;i<3;i++){
      const bone=desc.length,thumb=j===0;
      const position=i?[0,-lengths[j][i-1],0]:[sign*.006,thumb?-.022:-.071,spread[j]];
      const rotation=i?[0,0,0]:thumb?[.78,0,sign*.12]:[j===1?.07:j===4?-.08:0,0,0];
      desc.push({name:digit+side+(i+1),parent,position,rotation});
      chains[digit].push(bone);parts.push({bone,kind:'finger',length:lengths[j][i],radius:(thumb?.0105:j===4?.0077:.0089)*(1-i*.085)});parent=bone;
    }
  }
  // Populate matrices iteratively; desc is in parent-first order.
  const rest=[];
  for(const d of desc){const local=new THREE.Matrix4().compose(new THREE.Vector3(...d.position),new THREE.Quaternion().setFromEuler(new THREE.Euler(...d.rotation)),new THREE.Vector3(1,1,1));rest.push(d.parent<0?local:rest[d.parent].clone().multiply(local));}
  const position=[],normal=[],uv=[],skinIndex=[],skinWeight=[],indices=[];
  for(const part of parts){
    let geo;
    if(part.kind==='palm'){
      geo=new THREE.SphereGeometry(1,12,8);geo.scale(.022,.046,.041);geo.translate(sign*.006,-.033,.003);
    }else{
      geo=new THREE.CapsuleGeometry(part.radius,Math.max(.003,part.length-1.25*part.radius),2,8);
      geo.translate(0,-part.length/2,0);
    }
    geo.applyMatrix4(rest[part.bone]);
    const offset=position.length/3;
    for(let i=0;i<geo.attributes.position.count;i++){
      position.push(geo.attributes.position.getX(i),geo.attributes.position.getY(i),geo.attributes.position.getZ(i));
      normal.push(geo.attributes.normal.getX(i),geo.attributes.normal.getY(i),geo.attributes.normal.getZ(i));
      uv.push(...UV);skinIndex.push(part.bone,0,0,0);skinWeight.push(1,0,0,0);
    }
    for(let i=0;i<geo.index.count;i++)indices.push(geo.index.getX(i)+offset);
    geo.dispose();
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normal,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(skinIndex,4));geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(skinWeight,4));
  geometry.setIndex(indices);geometry.computeBoundingSphere();geometry.computeBoundingBox();
  return {geometry,desc,chains};
}

export function createFingerHands(THREE,rig,body,templates){
  const original=body.geometry, stripped=handlessGeometry(THREE,original,Object.keys(body.shape));
  if(!stripped||SIDES.some(side=>!rig.bones['hand'+side]?.isBone))return null;
  const outline=rig.mesh.getObjectByName('outline'),hands={};
  function install(side){
    const wrist=rig.bones['hand'+side],template=templates.get(side)??handTemplate(THREE,side);
    templates.set(side,template);
    const bones=template.desc.map(d=>{const b=new THREE.Bone();b.name=d.name;b.position.fromArray(d.position);b.rotation.fromArray([...d.rotation,'XYZ']);return b;});
    for(const [i,d] of template.desc.entries()){
      (d.parent<0?wrist:bones[d.parent]).add(bones[i]);rig.bones[d.name]=bones[i];
    }
    const mesh=new THREE.SkinnedMesh(template.geometry,rig.mesh.material);mesh.name='articulated-hand-'+side;mesh.castShadow=rig.mesh.castShadow;mesh.frustumCulled=false;
    wrist.add(mesh);wrist.updateWorldMatrix(true,true);
    const skeleton=new THREE.Skeleton(bones);mesh.bind(skeleton);
    const rest=bones.map(b=>b.quaternion.clone()),angles=poseAngles('relaxed');
    hands[side]={wrist,bones,mesh,skeleton,template,rest,angles,goal:poseAngles('relaxed'),until:Infinity};
  }
  for(const side of SIDES)install(side);
  rig.mesh.geometry=stripped.geometry;if(outline)outline.geometry=stripped.geometry;
  const axis=new THREE.Vector3(0,0,1),q=new THREE.Quaternion();
  function set(side,pose,options={},time=0){
    if(!SIDES.includes(side)||!options||typeof options!=='object')return false;
    const weight=options.weight??1,seconds=options.seconds??null;
    if(!finite(weight)||seconds!==null&&(!finite(seconds)||seconds<=0||seconds>60))return false;
    const goal=poseAngles(pose??'relaxed');if(!goal)return false;
    const relax=poseAngles('relaxed'),k=clamp(weight,0,1);
    for(const d of DIGITS)for(let i=0;i<3;i++)goal[d][i]=relax[d][i]*(1-k)+goal[d][i]*k;
    hands[side].goal=goal;hands[side].until=seconds===null?Infinity:time+seconds;return true;
  }
  function update(dt,time){
    const k=1-Math.exp(-clamp(finite(dt)?dt:0,0,.25)*20);
    for(const side of SIDES){const h=hands[side],sign=side==='L'?1:-1;
      if(time>=h.until){h.goal=poseAngles('relaxed');h.until=Infinity;}
      for(const d of DIGITS)for(const [i,j] of h.template.chains[d].entries()){
        h.angles[d][i]+=(h.goal[d][i]-h.angles[d][i])*k;
        h.bones[j].quaternion.copy(h.rest[j]).multiply(q.setFromAxisAngle(axis,sign*h.angles[d][i]*RAD)).normalize();
      }
    }
  }
  function restyle(material){for(const h of Object.values(hands))h.mesh.material=material;}
  function drop(){
    for(const h of Object.values(hands)){
      // Keep any game-owned accessories attached to the hand at their current pose.
      const owned=new Set(h.bones);
      for(const bone of h.bones)for(const child of [...bone.children])if(!owned.has(child))h.wrist.attach(child);
      for(const bone of h.bones)delete rig.bones[bone.name];
      h.bones[0].removeFromParent();h.mesh.removeFromParent();h.skeleton.dispose();
    }
    rig.mesh.geometry=original;if(outline)outline.geometry=original;
  }
  update(0,0);
  return {set,update,restyle,drop,status:()=>Object.fromEntries(SIDES.map(s=>[s,Object.fromEntries(DIGITS.map(d=>[d,[...hands[s].angles[d]]]))]))};
}

/** Strict finite custom flex triples in degrees or a preset, clamped to anatomical bounds. */
export function poseAngles(pose){
  if(typeof pose==='string'&&Object.hasOwn(poses,pose))return Object.fromEntries(DIGITS.map((d,j)=>[d,LIMITS.map((v,i)=>v*poses[pose][j]*(d==='thumb'?(i===0?.66:.7):1))]));
  if(!pose||typeof pose!=='object'||Array.isArray(pose)||Object.keys(pose).some(k=>!DIGITS.includes(k)))return null;
  const result={};
  for(const d of DIGITS){if(!Object.hasOwn(pose,d))return null;const angles=pose[d];if(!Array.isArray(angles)||angles.length!==3||!angles.every(finite))return null;result[d]=angles.map((v,i)=>clamp(v,0,LIMITS[i]*(d==='thumb'?(i===0?.66:.7):1)));}
  return result;
}
