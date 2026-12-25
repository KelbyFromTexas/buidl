// Game-authored humanoid actor, never a network player/account identity.
const COLORS=['color','skin','hair','pants'];
const HATS=['none','cap','straw','bow'];
export function createNpcAvatar(world,makeLabel,options={}){
  if(!options||typeof options!=='object')throw new Error('npcAvatar needs options');
  const name=(typeof options.name==='string'?options.name:'Guide').replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,24)||'Guide';
  const label='NPC · '+name,look={};
  for(const key of COLORS){const value=options.look?.[key];if(Number.isInteger(value)&&value>=0&&value<=0xffffff)look[key]=value;}
  if(HATS.includes(options.look?.hat))look.hat=options.look.hat;
  const body=world.kit.avatar({avatar:look}),root=new world.THREE.Group();root.add(body);root.name=label;
  const at=options.at??[0,0,0];
  if(!Array.isArray(at)||at.length!==3||!at.every(Number.isFinite)){body.userData.rig.dispose();throw new Error('npcAvatar at must be a finite [x,y,z]');}
  root.position.fromArray(at);
  if(Number.isFinite(options.yaw))root.rotation.y=options.yaw;
  const title=makeLabel?.(label);if(title?.isObject3D){title.position.y=2.45;root.add(title);}
  const {rig,bones,limbs,setGrip,setAvatarStyle,setAvatarHands}=body.userData;
  let disposed=false;
  Object.assign(root.userData,{npc:true,label,rig,bones,limbs,setGrip,setAvatarStyle,setAvatarHands,dispose(){if(disposed)return;disposed=true;root.removeFromParent();rig.dispose();title?.material?.map?.dispose?.();title?.material?.dispose?.();}});
  if(options.add!==false)world.add(root);
  return root;
}
