// Game-wide art direction changes rendering only. The standard player's texture,
// shared palette/hat, body skeleton, movement and collision identity are unchanged.
export const AVATAR_STYLES=Object.freeze(['classic','natural','matte','metal','unlit']);
export function avatarStyleName(name){return AVATAR_STYLES.includes(name)?name:null;}
export function avatarMaterial(THREE,style,name,options={}){
  const base={color:0xffffff,side:THREE.DoubleSide,...options};
  switch(name){
    case 'natural':return new THREE.MeshStandardMaterial({...base,roughness:.72,metalness:0});
    case 'matte':return new THREE.MeshStandardMaterial({...base,roughness:1,metalness:0,flatShading:true});
    case 'metal':return new THREE.MeshStandardMaterial({...base,roughness:.36,metalness:.65});
    case 'unlit':return new THREE.MeshBasicMaterial({...base,toneMapped:false});
    default:return style.toon(0xffffff,base);
  }
}
