// Bounded, opt-in scene graph observations for the browser playtest's craft
// review. No per-frame work, no asset loads, no user-authored labels or values.
// Counts are advisory: object visibility flags do not establish camera coverage,
// shadows may be unsupported by the active renderer, and good art is not a count.
const MAX_NODES=2500;
const MAX_INSTANCES=1_000_000;
const ready=t=>!!t?.isTexture&&!!(t.image||t.source?.data);
const countSafe=(v)=>Number.isFinite(v)?Math.min(MAX_INSTANCES,Math.max(0,Math.floor(v))):0;
export const CRAFT_KEYS=Object.freeze(['visited','meshes','skinned','instanced','instances','materials','pbr','mapped','normalMapped','roughnessMapped','lightmapped','scanned','blended','shader','shadowLights','lights','probes','environment','fog','truncated']);
export function observeSceneCraft(world){
  if(!world?.scene?.isScene)return null;
  const out=Object.fromEntries(CRAFT_KEYS.map(key=>[key,0]));
  const seen=new Set(),materials=new Set(),pending=[world.scene];
  while(pending.length&&out.visited<MAX_NODES){
    const node=pending.pop();
    if(!node||seen.has(node)||node.visible===false)continue;
    seen.add(node);out.visited++;
    if(node.isLight){out.lights++;if(node.castShadow)out.shadowLights++;}
    if(node.isLightProbe||node.isLightProbeGrid)out.probes++;
    if(node.isMesh){
      out.meshes++;if(node.isSkinnedMesh)out.skinned++;
      if(node.isInstancedMesh){out.instanced++;out.instances=Math.min(MAX_INSTANCES,out.instances+countSafe(node.count));}
      const mats=Array.isArray(node.material)?node.material:[node.material];
      // Malformed or excessively large material arrays never consume the probe's entire budget.
      if(mats.length>64)out.truncated=1;
      for(let i=0;i<Math.min(mats.length,64);i++){
        const m=mats[i];if(!m?.isMaterial||materials.has(m))continue;
        if(materials.size>=MAX_NODES){out.truncated=1;break;}
        materials.add(m);
        if(m.isMeshStandardMaterial||m.isMeshPhysicalMaterial)out.pbr++;
        if(ready(m.map))out.mapped++;
        if(ready(m.normalMap)||ready(m.bumpMap))out.normalMapped++;
        if(ready(m.roughnessMap))out.roughnessMapped++;
        if(ready(m.lightMap))out.lightmapped++;
        if(m.userData?.scanStatus==='ready'||m.userData?.curatedMaterialStatus==='ready')out.scanned++;
        if(m.userData?.terrainBlendStatus==='ready')out.blended++;
        if(m.isShaderMaterial||m.isRawShaderMaterial)out.shader++;
      }
    }
    const children=node.children??[];
    const free=MAX_NODES-out.visited-pending.length;
    const take=Math.max(0,Math.min(free,children.length));
    if(take<children.length)out.truncated=1;
    for(let i=take-1;i>=0;i--)pending.push(children[i]);
  }
  if(pending.length)out.truncated=1;
  out.materials=materials.size;
  out.environment=ready(world.scene.environment)?1:0;
  out.fog=world.scene.fog?1:0;
  return out;
}
