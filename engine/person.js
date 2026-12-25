// The player's body: a rigged model in the colours they picked, moved by rig.js.
import data from './bodies/player.js';
import { createRig, readBody } from './rig.js';
import { avatarStyleName, avatarMaterial } from './avatar-style.js';
import { createFingerHands } from './avatar-fingers.js';

const HEAD = 0.15; // the middle of the head above its joint
const hex = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

/** Repaints the texture: it is a sheet of 4 x 2 tiles, one per piece of clothing. */
function paint(px, width, look) {
  const skin = look.skin !== undefined && hex(look.skin), shirt = look.color !== undefined && hex(look.color);
  const hair = look.hair !== undefined && hex(look.hair), pants = look.pants !== undefined && hex(look.pants);
  for (let i = 0; i < px.length; i += 4) {
    const x = (i / 4) % width, y = Math.floor(i / 4 / width), tile = Math.floor(x / 256) + 4 * Math.floor(y / 256);
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const light = (r * 2 + g * 5 + b) / 8;
    let to = null, k = 1;
    if (tile === 3) { to = hair; k = 0.72 + (light - 10) / 110; }
    else if (tile === 4 && light < 110 && !(x > 128 && x < 188 && y > 328 && y < 370)) { to = hair; k = 0.72 + (light - 34) / 110; }
    else if (r > 120 && r - b > 32) { to = skin; k = light / 208; }
    else if (tile === 1 || tile === 5) { to = shirt; k = light / 252; }
    else if ((tile === 2 || tile > 5) && b > r + 8 && light < 90) { to = pants; k = 0.35 + light / 52; }
    if (to) for (let c = 0; c < 3; c++) px[i + c] = Math.min(255, to[c] * k);
  }
}

export function createPeople(world, style, hatOn) {
  const { THREE } = world;
  let body = null, sheet = null;
  const materials = new Map(); // colours -> material
  const textures = new Map(); // colours -> its painted texture, on the way
  const hatMaterials = new Map();
  const fingerTemplates = new Map(); // at most two shared hand geometries per world

  function material(look, name) {
    const key = ['color', 'skin', 'hair', 'pants'].map((k) => look[k] ?? '').join();
    const materialKey = name + ":" + key;
    let m = materials.get(materialKey);
    if (m) return m;
    m = avatarMaterial(THREE, style, name);
    materials.set(materialKey, m);
    if (typeof document === 'undefined') return m;
    lazy(m, key, { ...look });
    return m;
  }

  /** Paints `m` when it is first drawn, so a player nobody sees costs no texture. A game's copy of it too.
   * The WebGPU renderer never tells a material that it is drawn, so there it is painted at once. */
  function lazy(m, key, look) {
    if (THREE.WebGPURenderer) dress(m, key, look);
    else m.onBeforeRender = () => { delete m.onBeforeRender; dress(m, key, look); };
    m.clone = () => { const copy = THREE.Material.prototype.clone.call(m); if (!copy.map) lazy(copy, key, look); return copy; };
  }

  function dress(m, key, look) {
    if (!textures.has(key)) textures.set(key, texture(key, look));
    textures.get(key).then((map) => { m.map = map; m.needsUpdate = true; }).catch((e) => console.warn(`the player's texture: ${e?.message ?? e}`));
  }

  function texture(key, look) {
    sheet ??= new Promise((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = fail; i.src = data.picture; });
    return sheet.then((image) => {
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const pen = canvas.getContext('2d', { willReadFrequently: true });
      pen.drawImage(image, 0, 0);
      if (key !== ',,,') {
        const all = pen.getImageData(0, 0, image.width, image.height);
        paint(all.data, image.width, look);
        pen.putImageData(all, 0, 0);
      }
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.flipY = false;
      map.anisotropy = 4;
      return map;
    });
  }

  /** look: { color, skin, hair, pants, hat } */
  return function person(look = {}) {
    body ??= readBody(THREE, data, style.hull);
    // Palette is copied so a game cannot accidentally mutate the profile via a style change.
    look = { ...look };
    let currentStyle = avatarStyleName(world.avatarStyle) ?? "classic";
    const rig = createRig(THREE, style, body, { material: material(look,currentStyle), outline: 0.009 });
    const outline=rig.mesh.getObjectByName('outline');
    if(outline)outline.visible=currentStyle==='classic';
    let fingers=null;
    const update = rig.update;
    rig.update = (dt, wanted, options = {}) => {
      const locomotion=world.anim?.locomotion;
      update(dt,wanted,locomotion?.enabled?{...options,locomotion,terrain:(x,z)=>world.groundAt(x,z)}:options);
      fingers?.update(dt,world.time);
    };
    const g = new THREE.Group();
    g.add(rig.root);
    const hat = look.hat && look.hat !== 'none' ? hatOn(look.hat, look.color ?? 0xf2505f) : null;
    const hatOutline=hat?.getObjectByName('outline'), originalHatMaterial=hat?.material;
    function styleHat(name){
      if(!hat)return;
      if(name==='classic')hat.material=originalHatMaterial;
      else {if(!hatMaterials.has(name))hatMaterials.set(name,avatarMaterial(THREE,style,name,{vertexColors:true}));hat.material=hatMaterials.get(name);}
      if(hatOutline)hatOutline.visible=name==='classic';
    }
    if (hat) {
      styleHat(currentStyle);
      hat.position.set(0, HEAD, 0.005);
      hat.scale.setScalar(0.42);
      rig.bones.head.add(hat);
    }
    function setAvatarStyle(name){
      name=avatarStyleName(name)??'classic';
      if(name===currentStyle)return;
      currentStyle=name;rig.mesh.material=material(look,name);if(outline)outline.visible=name==='classic';styleHat(name);fingers?.restyle(rig.mesh.material);
    }
    function setAvatarHands(mode){
      if(mode==='articulated'){fingers??=createFingerHands(THREE,rig,body,fingerTemplates);return !!fingers;}
      if(mode==='classic'){fingers?.drop();fingers=null;return true;}
      return false;
    }
    const originalDispose=rig.dispose;
    rig.dispose=()=>{fingers?.drop();fingers=null;originalDispose();};
    rig.gripStatus=()=>fingers?.status()??null;
    const setGrip=(side,pose,options)=>fingers?.set(side,pose,options,world.time)??false;
    if(world.avatarHands==='articulated')setAvatarHands('articulated');
    Object.assign(g.userData, { rig, limbs: rig.limbs, head: rig.bones.head, bones: rig.bones, setAvatarStyle, setAvatarHands, setGrip });
    return g;
  };
}
