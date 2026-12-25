// Opt-in static decoration only. Original mesh and material identities remain
// as authored. Generated LODs/batches are owned by this registry, not game code.
import { SphereGeometry, CylinderGeometry, ConeGeometry, TorusGeometry, BoxGeometry, PlaneGeometry,
  Mesh, InstancedMesh, Object3D, Material, Vector3 } from 'three';

const cap=(n,min,max)=>Math.max(min,Math.min(max,n));
const tris=g=>Math.floor((g.index?.count??g.attributes?.position?.count??0)/3);
const segment=(n,f,min)=>Math.max(min,Math.floor(n*f));
const constructors=new Map([
  [SphereGeometry,p=>[p.radius,p.widthSegments,p.heightSegments,p.phiStart,p.phiLength,p.thetaStart,p.thetaLength]],
  [CylinderGeometry,p=>[p.radiusTop,p.radiusBottom,p.height,p.radialSegments,p.heightSegments,p.openEnded,p.thetaStart,p.thetaLength]],
  [ConeGeometry,p=>[p.radius,p.height,p.radialSegments,p.heightSegments,p.openEnded,p.thetaStart,p.thetaLength]],
  [TorusGeometry,p=>[p.radius,p.tube,p.radialSegments,p.tubularSegments,p.arc]],
  [BoxGeometry,p=>[p.width,p.height,p.depth,p.widthSegments,p.heightSegments,p.depthSegments]],
  [PlaneGeometry,p=>[p.width,p.height,p.widthSegments,p.heightSegments]],
]);
const commonMesh=m=>m?.isMesh && !m.isInstancedMesh && !m.isSkinnedMesh &&
  !m.morphTargetInfluences?.length && !(m.geometry?.morphAttributes?.position?.length) &&
  m.geometry?.isBufferGeometry && m.material?.isMaterial && !m.material.transparent &&
  !m.material.alphaTest && !m.material.wireframe && !m.material.displacementMap && !m.material.isShaderMaterial &&
  !m.customDepthMaterial && !m.customDistanceMaterial &&
  m.onBeforeRender===Object3D.prototype.onBeforeRender && m.onAfterRender===Object3D.prototype.onAfterRender &&
  m.material.onBeforeCompile===Material.prototype.onBeforeCompile;
const finiteMatrix=m=>m.elements.every(Number.isFinite) && m.determinant()>1e-12;

function pristinePrimitive(g){
  const args=constructors.get(g.constructor);
  if(!args||!g.parameters||tris(g)>100_000||
    Object.entries(g.parameters).some(([k,v])=>typeof v==='number'&&(!Number.isFinite(v)||(k.endsWith('Segments')&&v>512))))return false;
  const sample=new g.constructor(...args(g.parameters));
  try{
    const keys=Object.keys(g.attributes);
    if(keys.length!==Object.keys(sample.attributes).length)return false;
    const exact=(a,b)=>!!a===!!b&&(!a||(a.array.length===b.array.length&&a.itemSize===b.itemSize&&a.array.every((v,i)=>v===b.array[i])));
    return exact(g.index,sample.index)&&keys.every(k=>exact(g.attributes[k],sample.attributes[k]))&&
      g.drawRange.start===sample.drawRange.start&&g.drawRange.count===sample.drawRange.count&&
      JSON.stringify(g.groups)===JSON.stringify(sample.groups);
  }finally{sample.dispose();}
}
function geometryAt(original,f){
  const C=original.constructor,p={...original.parameters};
  const args=constructors.get(C);
  if(!args || !p || !original.attributes.position || tris(original)<48 || tris(original)>100_000)return null;
  for(const k of ['widthSegments','heightSegments','depthSegments','radialSegments','tubularSegments']){
    if(!Number.isFinite(p[k]))continue;
    const min=k==='radialSegments'?6:k==='tubularSegments'?8:C===SphereGeometry&&k==='widthSegments'?8:C===SphereGeometry&&k==='heightSegments'?4:1;
    p[k]=segment(p[k],f,min);
  }
  const g=new C(...args(p));
  if(tris(g)>=tris(original)*.92){g.dispose();return null;}
  // Exact original local AABB: no generated geometry enlarges a collider
  // that references the visual group's bounds, even near axis seam angles.
  original.computeBoundingBox();g.computeBoundingBox();
  const a=original.boundingBox,b=g.boundingBox;
  const ac=a.getCenter(new Vector3()),bc=b.getCenter(new Vector3()),as=a.getSize(new Vector3()),bs=b.getSize(new Vector3());
  if(![...ac.toArray(),...bc.toArray(),...as.toArray(),...bs.toArray()].every(Number.isFinite)){g.dispose();return null;}
  g.translate(-bc.x,-bc.y,-bc.z);
  g.scale(bs.x>1e-9?as.x/bs.x:1,bs.y>1e-9?as.y/bs.y:1,bs.z>1e-9?as.z/bs.z:1);
  g.translate(ac.x,ac.y,ac.z);g.computeBoundingBox();g.computeBoundingSphere();
  return g;
}

export function decorOptimizations(lod){
  const generated=new Map(),batches=new Map(),owners=new Map();let updateTick=0;
  const clearPrimitive=root=>{
    const entry=generated.get(root);
    if(!entry)return;
    lod.untrack(root);
    for(const m of entry.meshes){m.removeFromParent();m.geometry.dispose();}
    generated.delete(root);owners.delete(entry.original);
  };
  const releaseBatch=root=>{
    const entry=batches.get(root);
    if(!entry)return;
    for(const m of entry.originals){m.visible=true;owners.delete(m);}
    entry.mesh.removeFromParent();entry.mesh.dispose();
    batches.delete(root);
  };
  function primitive(root,original,options={}){
    if(!root?.isObject3D||!commonMesh(original)||original.parent!==root||!original.visible||
      original.children.length||owners.has(original)||generated.has(root)||batches.has(root)||lod.has(root)||
      generated.size>=64||options.static!==true||!pristinePrimitive(original.geometry))return false;
    const diameters=options.screenPixels??[90,42];
    if(!Array.isArray(diameters)||diameters.length!==2||!diameters.every(n=>Number.isFinite(n)&&n>=12&&n<=512)||diameters[0]<=diameters[1])return false;
    if(original.matrixAutoUpdate)original.updateMatrix();
    if(!finiteMatrix(original.matrix))return false;
    original.geometry.computeBoundingSphere();
    const radius=original.geometry.boundingSphere?.radius*Math.max(...new Vector3().setFromMatrixScale(original.matrix).toArray());
    const center=original.geometry.boundingSphere?.center.clone().applyMatrix4(original.matrix);
    if(!(radius>0&&radius<=500&&Number.isFinite(radius)))return false;
    const levels=[{object:original,pixels:Infinity}];
    const created=[];
    try{
      for(const [i,f] of [.55,.25].entries()){
        const g=geometryAt(original.geometry,f);
        if(!g)continue;
        if(created.length&&tris(g)>=tris(created.at(-1).geometry)*.92){g.dispose();continue;}
        const m=new Mesh(g,original.material);
        m.name=original.name+':visual-lod-'+(i+1);m.position.copy(original.position);m.quaternion.copy(original.quaternion);
        m.scale.copy(original.scale);m.castShadow=original.castShadow;m.receiveShadow=original.receiveShadow;
        m.layers.mask=original.layers.mask;m.renderOrder=original.renderOrder;m.frustumCulled=original.frustumCulled;
        m.matrixAutoUpdate=original.matrixAutoUpdate;m.matrix.copy(original.matrix);
        root.add(m);created.push(m);levels.push({object:m,pixels:diameters[i]});
      }
      if(levels.length<2||!lod.track(root,{levels,radius,center,hysteresis:options.hysteresis}))throw new Error('No usable primitive LOD');
      generated.set(root,{original,meshes:created});owners.set(original,root);
      return true;
    }catch{
      for(const m of created){m.removeFromParent();m.geometry.dispose();}
      return false;
    }
  }
  function batch(root,meshes,options={}){
    if(!root?.isObject3D||!Array.isArray(meshes)||meshes.length<2||meshes.length>256||
      new Set(meshes).size!==meshes.length||batches.size>=64||batches.has(root)||generated.has(root)||lod.has(root)||options.static!==true)return null;
    const first=meshes[0];
    if(!commonMesh(first))return null;
    for(const m of meshes){
      if(!commonMesh(m)||!m.visible||m.parent!==root||m.children.length||owners.has(m)||m.geometry!==first.geometry||
         m.material!==first.material||m.castShadow!==first.castShadow||m.receiveShadow!==first.receiveShadow||
         m.layers.mask!==first.layers.mask||m.renderOrder!==first.renderOrder||m.frustumCulled!==first.frustumCulled)return null;
      if(m.matrixAutoUpdate)m.updateMatrix();
      if(!finiteMatrix(m.matrix))return null;
    }
    const b=new InstancedMesh(first.geometry,first.material,meshes.length);
    b.name='graphics:static-decor-batch';b.castShadow=first.castShadow;b.receiveShadow=first.receiveShadow;
    b.layers.mask=first.layers.mask;b.renderOrder=first.renderOrder;b.frustumCulled=first.frustumCulled;
    // Matrices are in the same parent space. Do not modify original meshes.
    for(let i=0;i<meshes.length;i++)b.setMatrixAt(i,meshes[i].matrix);
    b.instanceMatrix.needsUpdate=true;b.computeBoundingBox();b.computeBoundingSphere();
    root.add(b);
    for(const m of meshes){m.visible=false;owners.set(m,root);}
    batches.set(root,{mesh:b,originals:[...meshes]});
    return b;
  }
  return {
    primitive,batch,clearPrimitive,releaseBatch,
    has:root=>generated.has(root)||batches.has(root),
    update(){if(++updateTick%15!==0)return;for(const [root,e] of generated)if(e.original.parent!==root||e.meshes.some(m=>m.parent!==root))clearPrimitive(root);
      for(const [root,e] of batches)if(e.mesh.parent!==root||e.originals.some(m=>m.parent!==root))releaseBatch(root);},
    metrics(){let saved=0;for(const e of batches.values())saved+=e.originals.length-1;
      return {generatedLODGroups:generated.size,staticBatches:batches.size,batchedMeshDrawsAvoided:saved};},
    dispose(){for(const root of [...generated.keys()])clearPrimitive(root);for(const root of [...batches.keys()])releaseBatch(root);},
  };
}
