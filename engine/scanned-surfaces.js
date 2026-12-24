// Verified human-authored CC0 scans; all visual resources are loaded lazily from
// the fixed engine catalog. A set is applied atomically, never partly textured.
import { CURATED_ASSETS } from './curated-assets-catalog.js';
const FALLBACKS = Object.freeze({
  'meadow-grass':0x80945c,'forest-floor':0x80745d,'rock-surface':0x807e77,
  'road-asphalt':0x55585a,'masonry-brick':0x966d58,'timber-planks':0xa28668,
  'desert-sand':0xc2a879,'winter-snow':0xe6e6df,'concrete-damaged':0x90918a,
});
const roles = Object.freeze({map:'color',normalMap:'normal',roughnessMap:'roughness',aoMap:'ao'});
const byId = new Map(CURATED_ASSETS.map(e=>[e.id,e]));
export const scanKinds=Object.freeze(Object.keys(FALLBACKS));
export const isScanKind=k=>Object.hasOwn(FALLBACKS,k);
export function createScannedSurfaces(world){
  const T=world.THREE;let generation=0;
  function scan(kind,options={}){
    if(!isScanKind(kind))throw new RangeError('Unknown scan set: '+String(kind).slice(0,64));
    if(!options||typeof options!=='object'||Array.isArray(options))throw new TypeError('Scan options must be an object');
    const tile=byId.get(kind+'-color').tileMeters,meters=options.meters??tile;
    if(!Number.isFinite(meters)||meters<tile*.02||meters>tile*64)throw new RangeError('Scan meters must request 0.02–64 repeats');
    const tint=options.color??0xffffff, fallback=options.fallbackColor??FALLBACKS[kind];
    if(![tint,fallback].every(c=>Number.isInteger(c)&&c>=0&&c<=0xffffff))throw new RangeError('Scan colors must be RGB integers');
    const strength=options.normalStrength??.9;
    if(!Number.isFinite(strength)||strength<0||strength>2)throw new RangeError('Scan normalStrength must be 0–2');
    const keepColors=options.vertexColors===true;
    const mat=new T.MeshStandardMaterial({color:fallback,roughness:.92,metalness:0,vertexColors:keepColors});
    mat.name='scanned surface: '+kind;
    mat.userData.scanStatus=world.headless?'headless':'fallback';
    mat.userData.scanSet=kind;
    if(world.headless||!world.curated)return mat;
    let disposed=false;const epoch=generation, release=()=>{disposed=true;};
    mat.addEventListener('dispose',release);
    try{
      const maps=Object.fromEntries(Object.entries(roles).map(([prop,role])=>[prop,world.curated.texture(kind+'-'+role,{repeat:meters/tile})]));
      mat.userData.scanStatus='loading';
      world.curated.ready().then(()=>{
        if(disposed||generation!==epoch)return;
        if(Object.values(maps).every(t=>t.userData.curatedStatus==='ready')){
          for(const t of Object.values(maps)){if(t.anisotropy<4){t.anisotropy=4;t.needsUpdate=true;}}
          Object.assign(mat,maps);mat.color.setHex(tint);
          if(options.vertexColors===true)mat.vertexColors=false; // use palette only as unloaded fallback
          mat.roughness=1;mat.normalScale.setScalar(strength);mat.needsUpdate=true;mat.userData.scanStatus='ready';
        }else mat.userData.scanStatus='fallback';
      }).catch(()=>{if(!disposed&&generation===epoch)mat.userData.scanStatus='fallback';}).finally(()=>mat.removeEventListener('dispose',release));
    }catch{mat.removeEventListener('dispose',release);mat.userData.scanStatus='fallback';}
    return mat;
  }
  return {scan,dispose(){generation++;}};
}
