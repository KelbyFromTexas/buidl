import { captureWorldObservation } from "./world-observation.js";
import { SPATIAL_LIMIT, SPATIAL_SCAN_LIMIT, spatialRef, validateSpatial } from './spatial-evidence.js';

// A diagnostic sample, not part of the simulation. Never called in normal play.
const VERTEX_BUDGET = 50_000, NODE_BUDGET = 256, PER_OBJECT_NODES = 64;
const round = v => Math.round(v * 1000) / 1000;
const arr = v => [round(v.x),round(v.y),round(v.z)];
const matrix = m => m.elements.map(round);
const isHidden = object => {
  for (let node = object, n = 0; node && n < 64; node = node.parent,n++) {
    if (!node.visible) return true;
    if (node.isMesh && (Array.isArray(node.material) ? node.material.every(m=>m?.visible===false||m?.opacity===0&&m?.transparent) : node.material?.visible===false||node.material?.opacity===0&&node.material?.transparent)) return true;
  }
  return false;
};
function distanceToBounds(p, b) {
  let d = 0;
  for (const k of ['x','y','z']) d += Math.max(0, b.min[k]-p[k], p[k]-b.max[k])**2;
  return d;
}
function distanceToApproximateOrigin(p, object) {
  // World matrices have been updated by normal rendering. This ranking only selects candidates;
  // the returned transforms and bounds are refreshed before measurement.
  const m = object?.matrixWorld?.elements;
  return m ? (m[12]-p.x)**2 + (m[13]-p.y)**2 + (m[14]-p.z)**2 : Infinity;
}
function measure(THREE, root, budget) {
  const box = new THREE.Box3(), piece = new THREE.Box3(), v = new THREE.Vector3();
  const queue = [root];
  let exact=true, complete=true, nodes=0;
  root.updateWorldMatrix(true,false);
  while(queue.length) {
    if(++nodes>PER_OBJECT_NODES || --budget.nodes<0) { budget.truncated=true; exact=false;break; }
    const o=queue.pop();
    o.updateWorldMatrix(false,false);
    if(o.isMesh && o.geometry) {
      const g=o.geometry, pos=g.getAttribute('position');
      if (!o.isInstancedMesh && !o.isSkinnedMesh && pos && pos.count <= budget.vertices) {
        budget.vertices -= pos.count;
        for(let i=0;i<pos.count;i++) {
          if(o.getVertexPosition) o.getVertexPosition(i,v); else v.fromBufferAttribute(pos,i);
          v.applyMatrix4(o.matrixWorld);
          if([v.x,v.y,v.z].every(Number.isFinite))box.expandByPoint(v); else complete=false;
        }
      } else {
        exact=false;
        // Do not compute a potentially huge bounding box in a diagnostics tick.
        // Reuse one prepared by the engine, otherwise report the omission.
        const cached=o.boundingBox ?? (!o.isInstancedMesh && !o.isSkinnedMesh ? g.boundingBox : null);
        if(cached && !cached.isEmpty()) box.union(piece.copy(cached).applyMatrix4(o.matrixWorld));
        else { budget.truncated=true;complete=false; }
      }
    }
    for(let i=0;i<o.children.length && i<PER_OBJECT_NODES;i++) queue.push(o.children[i]);
    if(o.children.length>PER_OBJECT_NODES) { budget.truncated=true;complete=false; }
  }
  // A partial group cannot be called an envelope of its whole object.
  if(!complete || queue.length || nodes>PER_OBJECT_NODES || budget.nodes<0) return null;
  return box.isEmpty() ? null : {box,measured:exact?'vertices':'geometry-envelope'};
}
export function captureSpatial(world, performance) {
  if(!world?.THREE||!world.scene||!world.me?.pos)return null;
  const {THREE}=world,p=world.me.pos;
  const objects=[], colliders=[], candidates=[], claimed=new Set();
  let truncated=false, serial=0;
  const ref=(value,prefix)=>spatialRef(value,prefix+'-'+(++serial));
  let scanned=0;
  for(const [object,box] of world.solids??[]) {
    if(++scanned>SPATIAL_SCAN_LIMIT){truncated=true;break;}
    if(box?.isEmpty?.()!==false)continue;
    colliders.push({kind:'solid',ref:ref(object.name,'solid'),min:arr(box.min),max:arr(box.max),hidden:isHidden(object),measured:'stored-solid',distance:distanceToBounds(p,box)});
  }
  const physics=world.physics?.spatialColliders?.(SPATIAL_SCAN_LIMIT);
  if(physics){
    truncated ||= physics.truncated===true;
    for(const r of physics.objects) {
      const box={min:{x:r.min[0],y:r.min[1],z:r.min[2]},max:{x:r.max[0],y:r.max[1],z:r.max[2]}};
      const {object,id,...record}=r;
      colliders.push({...record,ref:ref(id??object?.name,record.kind),hidden:!object||isHidden(object),distance:distanceToBounds(p,box)});
    }
  }
  scanned=0;
  for(const [id,thing] of world.things??[]) {
    if(++scanned>SPATIAL_SCAN_LIMIT){truncated=true;break;}
    const object=thing.object;
    if(!object||world.isAvatarRoot?.(object)||!object.parent)continue;
    claimed.add(object);
    candidates.push({kind:'thing',ref:ref(id,'thing'),object});
  }
  for(const object of world.scene.children) {
    if(++scanned>SPATIAL_SCAN_LIMIT){truncated=true;break;}
    if(claimed.has(object)||world.isAvatarRoot?.(object)||object===world.skyMesh)continue;
    if(object.isMesh||object.isGroup) candidates.push({kind:'mesh',ref:ref(object.name,'mesh'),object});
  }
  // Closest geometry and collision samples separately so a wall-only or visibly empty scene is useful.
  // Sort ties by traversal order. Hidden walls receive no visibility-based penalty.
  colliders.sort((a,b)=>a.distance-b.distance);
  const collisionLimit=Math.min(colliders.length,Math.max(SPATIAL_LIMIT/2,SPATIAL_LIMIT-candidates.length));
  for(const {distance,...r} of colliders.slice(0,collisionLimit)) objects.push(r);
  if(colliders.length>collisionLimit)truncated=true;
  candidates.sort((a,b)=>distanceToApproximateOrigin(p,a.object)-distanceToApproximateOrigin(p,b.object));
  const budget={vertices:VERTEX_BUDGET,nodes:NODE_BUDGET,truncated:false};
  for (const {kind,ref,object} of candidates) {
    if(objects.length>=SPATIAL_LIMIT || budget.nodes<=0) {truncated=true;break;}
    const measured=measure(THREE,object,budget);
    if(!measured)continue;
    objects.push({kind,ref,min:arr(measured.box.min),max:arr(measured.box.max),hidden:isHidden(object),
      measured:measured.measured,matrix:matrix(object.matrixWorld)});
  }
  const base={version:1,frame:Math.max(0,Math.floor(world.frame??0)),center:arr(p),truncated:truncated||budget.truncated,objects};
  // Validate optional diagnostic categories individually so one invalid field never loses useful geometry.
  const intelligence={};
  const raw=captureWorldObservation(world,objects,physics,performance);
  for(const [key,value] of Object.entries(raw)){
    if(value===undefined)continue;
    const next={...intelligence,[key]:value};
    if(validateSpatial({...base,intelligence:next}))intelligence[key]=value;
    else base.truncated=true;
  }
  return validateSpatial({...base,intelligence});
}
