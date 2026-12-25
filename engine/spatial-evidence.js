// Structured, bounded observations crossing the untrusted game-frame boundary.
// Only geometry, collider dimensions and short object references are copied.
export const SPATIAL_LIMIT = 16;
export const SPATIAL_SCAN_LIMIT = 512;
const KINDS = ['thing', 'mesh', 'solid', 'rigid', 'sensor'];
const MEASUREMENTS = ['vertices', 'geometry-envelope', 'stored-solid', 'rapier-shape'];
const finite = n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7;
const vec = (a,n) => Array.isArray(a) && a.length === n && Array.from(a).every(finite);
const obj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const integer = n => Number.isSafeInteger(n) && n >= 0;
export function spatialRef(value, fallback) {
  // No object state, player names, arbitrary prose, URLs, or long credential-like IDs.
  return typeof value === 'string' && /^[a-zA-Z0-9_.: -]{1,40}$/.test(value)
    && value.trim() === value && !/(?:secret|password|token|bearer|authorization|sk-ant|sk-[a-z0-9]{12}|api[_-]?key|credential)/i.test(value)
    && !/[a-zA-Z0-9]{25}/.test(value) ? value : fallback;
}
// Shared server and frame validation; strip arbitrary properties and reject malformed evidence.
// The complete observation must fit the creator-context budget even alongside its explanation.
const ref = s => typeof s === 'string' && s !== '' && spatialRef(s,'') === s;
const int = (v,max=1e7) => integer(v) && v <= max;
const num = (v,max=1e7) => finite(v) && v >= 0 && v <= max;
const EVENT_KEYS=['welcome','join','leave','emote','room-observation','custom','interaction','jump','error'];
function validateIntelligence(v,count) {
  if (!obj(v)) return null;
  const out={};
  if(v.camera!==undefined) {
    const c=v.camera;
    if(!obj(c)||!vec(c.position,3)||!vec(c.direction,3)||!c.direction.every(n=>Math.abs(n)<=1.001)||!Array.isArray(c.inFrame)||c.inFrame.length!==count||!c.inFrame.every(r=>['hidden','intersects-frustum','outside-frustum'].includes(r)))return null;
    out.camera={position:[...c.position],direction:[...c.direction],inFrame:[...c.inFrame]};
  }
  if(v.reachability!==undefined){
    const r=v.reachability;
    if(!obj(r)||r.method!=='ground-solid-grid'||r.cell!==1||!vec(r.origin,2)||!Array.isArray(r.rows)||r.rows.length!==9||!r.rows.every(row=>typeof row==='string'&&/^[R.#?]{9}$/.test(row))||typeof r.partial!=='boolean'||typeof r.grounded!=='boolean'||!['stock-ground','unsupported'].includes(r.controller)) return null;
    out.reachability={method:r.method,cell:1,origin:[...r.origin],rows:[...r.rows],grounded:r.grounded,partial:r.partial,controller:r.controller};
  }
  if(v.navmesh!==undefined){
    const n=v.navmesh;
    if(!obj(n)||!['registered','not-registered','unavailable'].includes(n.status))return null;
    if(n.status==='registered'){
      if(!ref(n.ref)||!int(n.triangleCount)||n.triangleCount<1||!Array.isArray(n.triangles)||n.triangles.length<1||n.triangles.length>12||n.triangleCount<n.triangles.length||!n.triangles.every(a=>vec(a,9))||n.partial!==(n.triangleCount>n.triangles.length))return null;
      out.navmesh={status:n.status,ref:n.ref,triangleCount:n.triangleCount,triangles:n.triangles.map(a=>[...a]),partial:n.partial};
    }else out.navmesh={status:n.status};
  }
  for(const key of ['animations','constraints']){
    const data=v[key];if(data===undefined)continue;
    if(!obj(data)||typeof data.partial!=='boolean'||!Array.isArray(data.items)||data.items.length>8)return null;
    const items=[];
    for(const a of data.items){
      if(!obj(a))return null;
      if(key==='animations'){
        if(!ref(a.ref)||!ref(a.clip)||!num(a.time,86400)||!num(a.duration,86400)||!num(a.weight,1))return null;
        items.push({ref:a.ref,clip:a.clip,time:a.time,duration:a.duration,weight:a.weight});
      }else{
        if(!ref(a.a)||!ref(a.b)||!['ball','hinge','fixed','rope','other'].includes(a.type)||!vec(a.anchorA,3)||!vec(a.anchorB,3))return null;
        items.push({a:a.a,b:a.b,type:a.type,anchorA:[...a.anchorA],anchorB:[...a.anchorB]});
      }
    }
    out[key]={items,partial:data.partial};
  }
  if(v.events!==undefined){
    const e=v.events;if(!obj(e)||!int(e.sinceFrame,Number.MAX_SAFE_INTEGER)||!obj(e.counts))return null;
    const counts={};for(const k of EVENT_KEYS){if(!int(e.counts[k],1e6))return null;counts[k]=e.counts[k];}
    if(e.recent!==undefined&&(!Array.isArray(e.recent)||e.recent.length>16||!e.recent.every(a=>obj(a)&&EVENT_KEYS.includes(a.kind)&&int(a.frame,Number.MAX_SAFE_INTEGER))))return null;
    out.events={sinceFrame:e.sinceFrame,counts,...(e.recent!==undefined?{recent:e.recent.map(a=>({kind:a.kind,frame:a.frame}))}:{})};
  }
  if(v.performance!==undefined){
    const p=v.performance;
    if(!obj(p)||!int(p.frames,1e5)||!num(p.windowMs,60000)||!num(p.averageMs,60000)||!num(p.peakMs,60000)||!num(p.updateMs,60000)||!num(p.drawSubmitMs,60000)||!num(p.uiMs,60000)||!int(p.calls)||!int(p.triangles)||!int(p.textures)||!int(p.geometries))return null;
    out.performance={frames:p.frames,windowMs:p.windowMs,averageMs:p.averageMs,peakMs:p.peakMs,updateMs:p.updateMs,drawSubmitMs:p.drawSubmitMs,uiMs:p.uiMs,calls:p.calls,triangles:p.triangles,textures:p.textures,geometries:p.geometries};
  }
  return out;
}
export const MAX_SPATIAL_CHARS=9600;
export function validateSpatial(value) {
  if (!obj(value) || value.version !== 1 || !integer(value.frame) || !vec(value.center,3)
    || typeof value.truncated !== 'boolean' || !Array.isArray(value.objects) || value.objects.length > SPATIAL_LIMIT) return null;
  const objects = [];
  for (const r of value.objects) {
    if (!obj(r) || !KINDS.includes(r.kind) || !MEASUREMENTS.includes(r.measured)
      || typeof r.ref !== 'string' || spatialRef(r.ref, '') !== r.ref
      || !vec(r.min,3) || !vec(r.max,3) || r.max.some((v,i) => v < r.min[i])
      || typeof r.hidden !== 'boolean' || (r.matrix !== undefined && !vec(r.matrix,16))) return null;
    if ((r.kind === 'mesh' || r.kind === 'thing') !== (r.measured === 'vertices' || r.measured === 'geometry-envelope')) return null;
    if ((r.kind === 'mesh' || r.kind === 'thing') !== (r.matrix !== undefined)) return null;
    if (r.kind === 'solid' && r.measured !== 'stored-solid') return null;
    if ((r.kind === 'rigid' || r.kind === 'sensor') && r.measured !== 'rapier-shape') return null;
    objects.push({kind:r.kind, ref:r.ref, measured:r.measured, min:[...r.min], max:[...r.max], hidden:r.hidden,
      ...(r.matrix !== undefined ? {matrix:[...r.matrix]} : {})});
  }
  const out={version:1,frame:value.frame,center:[...value.center],truncated:value.truncated,objects};
  if(value.intelligence!==undefined){
    const intelligence=validateIntelligence(value.intelligence,objects.length);
    if(!intelligence)return null;
    out.intelligence=intelligence;
  }
  return JSON.stringify(out).length<=MAX_SPATIAL_CHARS?out:null;
}
