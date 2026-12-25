// Staged frame handoff: bounded plain data only, never a live Three/Rapier object.
// A new game has already run setup before restoration. Its code/config wins.
import { isLook, lookOf } from './forming.js';
import { cleanTypedState } from './typed-fields.js';
export const MAX_HANDOFF_BYTES = 60 * 1024;
const DATA_BYTES = 4096, SHARED_BYTES = 6000, THING_BYTES = 1700, CUSTOM_BYTES = 8192, SAVE_BYTES = 16 * 1024;
const MAX_THINGS = 128, LIMIT = 1e6, SPEED = 1000;
const enc = new TextEncoder();
const bytes = v => enc.encode(JSON.stringify(v)).length;
const own = (o,k) => Object.hasOwn(o,k);
const plain = v => v !== null && typeof v === 'object' && [Object.prototype,null].includes(Object.getPrototypeOf(v));
const forbidden = k => ['__proto__','prototype','constructor'].includes(k) ||
  /^(wallets?|walletaddress|credentials?|password|passphrase|mnemonic|seedphrase|privatekey|secret(?:key)?|apikey|auth(?:token)?|accesstoken|refreshtoken|bearer|authorization)$/i.test(k.replace(/[_-]/g,''));
const finite = (v,max=LIMIT) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v)<=max;
const vec = (v,n,max=LIMIT) => Array.isArray(v) && v.length===n && v.every(x=>finite(x,max));
const id = value => typeof value === 'string' && value.length>0 && value.length<=128 && !/[\x00-\x1f]/.test(value);
const mode = value => typeof value === 'string' && value.length>0 && value.length<=32 && /^[a-z-]+$/i.test(value);
const same = (a,b) => JSON.stringify(a)===JSON.stringify(b);
const snapshots = new WeakMap();

/** Strict JSON copy without executing getters or invoking toJSON. Only named
 * state fields are read from the runtime; credential-like keys are not copied. */
function clone(value, { max=MAX_HANDOFF_BYTES, redact=false }={}) {
  let count=0, textBytes=0;
  const seen=new Set();
  function visit(v,depth) {
    if (++count>20_000 || depth>20) throw new Error('Handoff data is too complex');
    if (v===null || typeof v==='boolean') return v;
    if (typeof v==='number' && Number.isFinite(v)) return v===0?0:v;
    if (typeof v==='string') {
      textBytes+=enc.encode(v).length;
      if (textBytes>max) throw new Error('Handoff data is too large');
      return v;
    }
    if (!v || typeof v!=='object' || seen.has(v) || (!Array.isArray(v)&&!plain(v))) throw new Error('Handoff requires plain acyclic JSON');
    seen.add(v);
    let out;
    if (Array.isArray(v)) {
      if (v.length>20_000-count || Reflect.ownKeys(v).length!==v.length+1) throw new Error('Invalid handoff array');
      out=[];
      for(let i=0;i<v.length;i++) {
        const d=Object.getOwnPropertyDescriptor(v,String(i));
        if(!d?.enumerable || !own(d,'value')) throw new Error('Invalid handoff array');
        out.push(visit(d.value,depth+1));
      }
    } else {
      out={}; const keys=Reflect.ownKeys(v);
      if(keys.length>20_000-count || keys.some(k=>typeof k!=='string')) throw new Error('Invalid handoff data keys');
      for(const k of keys.sort()) {
        const d=Object.getOwnPropertyDescriptor(v,k);
        if(!d?.enumerable || !own(d,'value')) throw new Error('Invalid handoff data property');
        if(forbidden(k)) { if(redact) continue; throw new Error('Handoff contains a forbidden key'); }
        textBytes+=enc.encode(k).length;
        if(textBytes>max) throw new Error('Handoff data is too large');
        out[k]=visit(d.value,depth+1);
      }
    }
    seen.delete(v);
    return out;
  }
  const out=visit(value,0);
  if(bytes(out)>max) throw new Error('Handoff data exceeds its size limit');
  return out;
}
function fields(v,required,optional=[]) {
  if(!plain(v) || required.some(k=>!own(v,k)) || Object.keys(v).some(k=>!required.includes(k)&&!optional.includes(k))) throw new Error('Malformed handoff fields');
}
function record(v,max) {
  if(!plain(v)||bytes(v)>max) throw new Error('Invalid handoff record');
}
function pose(v,n,max) { if(!vec(v,n,max)) throw new Error('Invalid handoff pose'); }
function rideTuple(v) {
  if(v!==null && (!Array.isArray(v)||v.length!==2||!id(v[0])||!Number.isInteger(v[1])||v[1]<0||v[1]>0xffffff)) throw new Error('Invalid handoff ride');
}
function engineThingState(v) {
  record(v,THING_BYTES);
  for(const k of ['x','y','z','yaw','vx','vy','vz']) if(own(v,k)&&!finite(v[k],k.startsWith('v')?SPEED:LIMIT)) throw new Error('Invalid thing physics state');
  for(const k of ['by','rider']) if(own(v,k)&&v[k]!==''&&!id(v[k])) throw new Error('Invalid thing holder');
}

/** Shared parent/frame parser. Throws rather than accepting malformed or
 * over-sized state; returns a detached data copy. */
export function validateHandoff(value) {
  const v=clone(value);
  fields(v,['version','me','camera','authority','time','frame','things'],['holding','shared','custom','baselines','clock','warnings','save','look']);
  if(v.version!==1 || !Number.isSafeInteger(v.frame)||v.frame<0||!finite(v.time,LIMIT*10)||v.time<0) throw new Error('Invalid handoff version or clock');
  fields(v.me,['pos','vel','yaw','pitch','onGround','data'],['ride','attached']);
  pose(v.me.pos,3,LIMIT); pose(v.me.vel,3,SPEED);
  if(!finite(v.me.yaw,LIMIT)||!finite(v.me.pitch,Math.PI)||typeof v.me.onGround!=='boolean') throw new Error('Invalid player handoff');
  if(own(v.me,'ride')) rideTuple(v.me.ride);
  if(own(v.me,'attached')&&typeof v.me.attached!=='boolean') throw new Error('Invalid attachment state');
  record(v.me.data,DATA_BYTES);
  fields(v.camera,['position','quaternion','mode']);
  pose(v.camera.position,3,LIMIT); pose(v.camera.quaternion,4,1.001);
  const qlen=Math.hypot(...v.camera.quaternion);
  if(Math.abs(qlen-1)>0.025||!mode(v.camera.mode)) throw new Error('Invalid camera handoff');
  fields(v.authority,['isHost','hostId','playerId']);
  if(typeof v.authority.isHost!=='boolean'||(v.authority.hostId!==null&&!id(v.authority.hostId))||!id(v.authority.playerId)) throw new Error('Invalid handoff authority');
  if(v.authority.isHost&&v.authority.hostId!==v.authority.playerId) throw new Error('Inconsistent handoff host');
  if(own(v,'holding')&&v.holding!==null&&!id(v.holding)) throw new Error('Invalid held thing');
  if(own(v,'shared')) { if(!v.authority.isHost) throw new Error('Non-host cannot supply shared state'); record(v.shared,SHARED_BYTES); }
  if(own(v,'clock')&&typeof v.clock!=='boolean') throw new Error('Invalid clock flag');
  if(own(v,'baselines')) {
    fields(v.baselines,[],['me','shared','mode','ride']);
    if(own(v.baselines,'me')) record(v.baselines.me,DATA_BYTES);
    if(own(v.baselines,'shared')) record(v.baselines.shared,SHARED_BYTES);
    if(own(v.baselines,'mode')&&!mode(v.baselines.mode)) throw new Error('Invalid baseline mode');
    if(own(v.baselines,'ride')) rideTuple(v.baselines.ride);
  }
  if(!Array.isArray(v.things)||v.things.length>MAX_THINGS) throw new Error('Invalid handoff thing count');
  const ids=new Set();
  for(const thing of v.things) {
    fields(thing,['id','signature','state']);
    if(!id(thing.id)||ids.has(thing.id)||typeof thing.signature!=='string'||!/^v1:[a-f0-9]{16}$/.test(thing.signature)) throw new Error('Invalid handoff thing identity');
    ids.add(thing.id); engineThingState(thing.state);
  }
  if(own(v,'custom')) { fields(v.custom,['version','data']); if(v.custom.version!==1||bytes(v.custom.data)>CUSTOM_BYTES) throw new Error('Invalid custom handoff'); }
  if(own(v,'save')&&bytes(v.save)>SAVE_BYTES) throw new Error('Invalid local save handoff');
  if(own(v,'look')&&!isLook(v.look)) throw new Error('Invalid look of the world');
  if(own(v,'warnings')&&(!Array.isArray(v.warnings)||v.warnings.length>12||v.warnings.some(s=>typeof s!=='string'||s.length>160))) throw new Error('Invalid handoff warnings');
  return v;
}

const xyz = v => [v.x,v.y,v.z];
const quat = q => [q.x,q.y,q.z,q.w];
function digest(text) {
  // Compatibility fingerprint, not authentication. Two independent 32-bit
  // accumulators reduce accidental collision while keeping each thing small.
  let a=2166136261,b=0x9e3779b9;
  for(let i=0;i<text.length;i++) { const c=text.charCodeAt(i); a=Math.imul(a^c,16777619); b=Math.imul(b^c,2246822519); }
  return `v1:${(a>>>0).toString(16).padStart(8,'0')}${(b>>>0).toString(16).padStart(8,'0')}`;
}
function signature(thing,initial) {
  try {
    const carry=thing.spec?.carry;
    const handling={};
    if(carry&&typeof carry==='object') for(const k of ['radius','power','bounce','range']) if(own(carry,k)) handling[k]=carry[k];
    const o=thing.object;
    const geometry=o?.geometry;
    const details={
      carry:!!carry,handling,home:thing.home??null,lift:thing.lift??0,radius:thing.radius??0,
      defaults:thing.spec?.state??{}, ...(thing.fields?{fields:thing.fields.schema}:{}), object:o?.type??null, geometry:geometry?.type??null,
      scale:o?.scale?xyz(o.scale):null,
      ...(geometry?.parameters&&plain(geometry.parameters)?{parameters:geometry.parameters}:{}),
      ...(initial===undefined?{}:{initial}),
    };
    return digest(JSON.stringify(clone(details,{max:7000,redact:true})));
  } catch { return null; }
}
function optionalRecord(value,max) {
  try { const out=clone(value,{max,redact:true}); return plain(out)?out:undefined; }
  catch { return undefined; }
}
function freeRide(me) {
  if(me.from||me.inside||!me.ride) return null;
  try { rideTuple(me.ride); return [...me.ride]; } catch { return null; }
}

/** Call after setup/layout and before the first update or welcome. These
 * defaults let a new revision's deliberately changed config survive even if
 * the previous frame/server had the same named state key. */
export function markHandoffBaseline(world) {
  const me=optionalRecord(world.me.data,DATA_BYTES), shared=optionalRecord(world.shared,SHARED_BYTES);
  const things=new Map();
  for(const [key,t] of world.things) {
    const initial=optionalRecord(t.state,THING_BYTES);
    const sig=signature(t,initial);
    if(sig) things.set(key,sig);
  }
  snapshots.set(world,{
    data:{...(me===undefined?{}:{me}),...(shared===undefined?{}:{shared}),mode:world.controller.mode,ride:freeRide(world.me)},
    things,look:lookOf(world),
  });
}

export function captureHandoff(world,game) {
  const warnings=[];
  const warn=message=>{if(warnings.length<12)warnings.push(String(message).slice(0,160));};
  const me=world.me;
  const data=optionalRecord(me.data,DATA_BYTES);
  const shared=world.isHost?optionalRecord(world.shared,SHARED_BYTES):undefined;
  if(data===undefined) warn('Player data was not portable or was too large');
  if(world.isHost&&shared===undefined) warn('Shared state was not portable or was too large');
  const baseline=snapshots.get(world);
  const state={
    version:1,
    me:{pos:xyz(me.pos),vel:xyz(me.vel),yaw:me.yaw,pitch:me.pitch,onGround:!!me.onGround,data:data??{},
      ride:freeRide(me),attached:!!(me.from||me.inside)},
    camera:{position:xyz(world.camera.position),quaternion:quat(world.camera.quaternion),mode:world.controller.mode},
    authority:{isHost:!!world.isHost,hostId:world.hostId,playerId:me.id},
    time:world.time,frame:world.frame,clock:game?.handoffClock===true,holding:id(world.holding)?world.holding:null,
    ...(shared===undefined?{}:{shared}),...(baseline?{baselines:baseline.data}:{}),things:[],
  };
  if(typeof world.save?.get==='function') {
    try { state.save=clone(world.save.get(),{max:SAVE_BYTES}); }
    catch {warn('Local save could not be safely handed over');}
  }
  if(typeof game?.captureHandoff==='function') {
    try {
      if(game.captureHandoff.constructor?.name==='AsyncFunction') throw new Error('Async hooks are not supported');
      const custom=game.captureHandoff(world);
      if(custom&&typeof custom.then==='function') {Promise.resolve(custom).catch(()=>{});throw new Error('Async hooks are not supported');}
      state.custom={version:1,data:clone(custom,{max:CUSTOM_BYTES})};
    } catch { warn('Game custom state was not portable or could not be captured'); }
  }
  const items=[...world.things.values()].sort((a,b)=>
    Number(b.id===world.holding)-Number(a.id===world.holding) ||
    Number(!!b.spec?.carry)-Number(!!a.spec?.carry) || (a.id<b.id?-1:a.id>b.id?1:0));
  let size=bytes(state);
  for(const thing of items) {
    if(state.things.length>=MAX_THINGS) {warn('Some things exceeded handoff capacity');break;}
    const sig=baseline?.things.get(thing.id)??signature(thing);
    const value=optionalRecord(thing.state,THING_BYTES);
    if(!sig||!value||!id(thing.id)) {warn('A thing state was not portable');continue;}
    try { engineThingState(value); } catch {warn('A thing had invalid physics state');continue;}
    const entry={id:thing.id,signature:sig,state:value};
    const add=bytes(entry)+1;
    if(size+add>MAX_HANDOFF_BYTES-2300) {warn('Some things exceeded handoff byte capacity');continue;}
    size+=add; state.things.push(entry);
  }
  // last, in the room that is left: it only decides what is seen being built
  const look=baseline?.look;
  if(look!==undefined&&size+look.length+2500<=MAX_HANDOFF_BYTES) state.look=look;
  if(warnings.length) state.warnings=warnings;
  return validateHandoff(state);
}

function compatibleValue(a,b) {
  return a===null||b===null?a===b:typeof a===typeof b&&Array.isArray(a)===Array.isArray(b)&&plain(a)===plain(b);
}
/** Merge runtime data without restoring a changed setup default. Server shared
 * may already contain old values after welcome, so changed host defaults are
 * re-applied explicitly. Unknown dynamic JSON is retained if both omitted it
 * during setup; game hooks own more semantic compatibility. */
function mergeData(target,old,oldBase,newBase,max,protectDefaults=true) {
  if(!plain(target)) return false;
  try {
    const current=clone(target,{max}); // leave target untouched if its own data is not portable
    const merge=(t,s,before,after)=>{
      const out={...t};
      const known=before!==undefined&&after!==undefined;
      const keys=new Set([...Object.keys(s),...(known&&protectDefaults?[...Object.keys(before),...Object.keys(after)]:[])]);
      for(const k of keys) {
        const had=known&&own(before,k), has=known&&own(after,k);
        if(had!==has) {
          if(protectDefaults) { if(has) out[k]=after[k]; else delete out[k]; }
          continue;
        }
        if(had&&has&&!same(before[k],after[k])) {
          if(protectDefaults) {
            if(plain(before[k])&&plain(after[k])&&plain(s[k])&&plain(t[k])) out[k]=merge(t[k],s[k],before[k],after[k]);
            else out[k]=after[k];
          }
          continue;
        }
        if(!own(s,k)) continue;
        if(!own(t,k)||compatibleValue(t[k],s[k])||(had&&has&&same(t[k],after[k]))) out[k]=s[k];
      }
      return out;
    };
    const next=clone(merge(current,old,oldBase,newBase),{max});
    for(const k of Object.keys(target)) if(!own(next,k)) delete target[k];
    for(const [k,value] of Object.entries(next)) target[k]=value;
    return true;
  } catch { return false; }
}

function safePlayerPosition(world,p) {
  const [x,y,z]=p;
  let support;
  try {support=world.groundAt(x,z);} catch {return null;}
  if(Number.isFinite(support)&&y<support-.05) return null;
  for(const b of world.solids?.values?.()??[]) {
    if(x+.4<=b.min.x||x-.4>=b.max.x||z+.4<=b.min.z||z-.4>=b.max.z) continue;
    if(y<b.max.y-.01&&y+1.8>b.min.y+.01) return null;
    if(b.max.y<=y+.05&&(!Number.isFinite(support)||b.max.y>support)) support=b.max.y;
  }
  return Number.isFinite(support)?support:null;
}
function safeCarryPosition(world,t,s) {
  if(!finite(s.x)||!finite(s.y)||!finite(s.z)) return false;
  if(s.by) return true; // projected from an existing holder, not the old position
  const r=t.radius, lift=t.lift;
  if(!finite(r)||r<0||!finite(lift)) return false;
  const bottom=s.y-lift;
  let ground;
  try {ground=world.groundAt(s.x,s.z);} catch {return false;}
  if(Number.isFinite(ground)&&bottom<ground-.05) return false;
  for(const b of world.solids?.values?.()??[]) {
    if(s.x+r<=b.min.x||s.x-r>=b.max.x||s.z+r<=b.min.z||s.z-r>=b.max.z) continue;
    if(bottom<b.max.y-.05&&bottom+r*2>b.min.y+.05) return false;
  }
  return true;
}
function safeCameraPosition(world,p) {
  const [x,y,z]=p;
  try {
    const g=world.groundAt(x,z);
    if(Number.isFinite(g)&&y<g) return false;
    for(const b of world.solids?.values?.()??[]) {
      if(x>b.min.x&&x<b.max.x&&y>b.min.y&&y<b.max.y&&z>b.min.z&&z<b.max.z) return false;
    }
    return true;
  } catch {return false;}
}

/** Restore a validated snapshot into an already-prepared candidate. Never
 * copies controller settings, authority, remote players, save/wallet queues,
 * or physics handles. Candidate setup/hook failures stay on the candidate. */
export function restoreHandoff(world,game,value) {
  const state=validateHandoff(value);
  const report={player:false,shared:false,things:0,custom:false,warnings:[...(state.warnings??[])]};
  const warn=s=>{if(report.warnings.length<12)report.warnings.push(s);};
  const me=world.me, baseline=snapshots.get(world);
  const ownPlayer=state.authority.playerId===me.id;
  const sameHost=state.authority.hostId!==null&&state.authority.hostId===world.hostId;
  const host=ownPlayer&&sameHost&&state.authority.isHost&&world.isHost;
  const observed=ownPlayer&&sameHost&&!state.authority.isHost&&!world.isHost;
  const base=state.baselines;

  // A new setup may have deliberately chosen a different movement mode or ride.
  // Free rides may transfer through the public ride API, never parked vehicles.
  let restoredRide=false;
  if(ownPlayer&&state.me.ride&&!state.me.attached&&!me.from&&!me.inside&&!world.physics) {
    const oldMode=base?.mode, nextMode=baseline?.data.mode??world.controller.mode;
    const oldRide=base?.ride??null, nextRide=baseline?.data.ride??freeRide(me);
    if((oldMode===undefined?['first','third','vehicle','fly'].includes(nextMode):oldMode===nextMode)&&same(oldRide,nextRide)) {
      try { world.ride(state.me.ride[0],{color:state.me.ride[1]}); restoredRide=true; }
      catch {warn('Previous ride is not available in this revision');}
    }
  }
  const safe=state.me.attached||me.from||me.inside||world.controller.target?.userData?.ride?null:safePlayerPosition(world,state.me.pos);
  if(safe!==null) {
    me.pos.set(...state.me.pos);
    if(!state.me.ride||restoredRide) me.vel.set(...state.me.vel);
    me.yaw=state.me.yaw; me.pitch=Math.max(-1.35,Math.min(1.2,state.me.pitch));
    me.onGround=state.me.onGround&&Math.abs(me.pos.y-safe)<.15;
    report.player=true;
  } else warn('Previous position is unsafe in the new scene; kept its spawn');
  const data={...state.me.data};
  if(state.me.ride&&!restoredRide) delete data.drive;
  if(ownPlayer&&!mergeData(me.data,data,base?.me,baseline?.data.me,DATA_BYTES)) warn('Player data could not be restored');
  if(restoredRide&&finite(state.me.data.drive,SPEED)) me.data.drive=state.me.data.drive;
  if(host&&state.shared) {
    report.shared=mergeData(world.shared,state.shared,base?.shared,baseline?.data.shared,SHARED_BYTES);
    if(!report.shared) warn('Shared data could not be restored');
  }
  if(host||observed) {
    for(const entry of state.things) {
      const t=world.things.get(entry.id), sig=t&&(baseline?.things.get(entry.id)??signature(t));
      if(!t||sig!==entry.signature) continue;
      const old=entry.state;
      if(t.fields&&!cleanTypedState(t.fields,old)) continue;
      if(own(old,'rider')&&old.rider===state.authority.playerId) continue; // parked/physics attachment is intentionally not adopted
      if(t.spec?.carry) {
        if(old.by===state.authority.playerId&&!report.player) continue;
        if(old.by&&old.by!==me.id&&!world.players.has(old.by)) continue;
        if(!safeCarryPosition(world,t,old)) continue;
      }
      // An identical setup fingerprint makes this thing's JSON layout
      // compatible. Keep its state object (game closures may reference it).
      if(!mergeData(t.state,old,undefined,undefined,THING_BYTES)) continue;
      t.seen=false; t.sent=null; report.things++;
    }
    const held=state.holding&&world.things.get(state.holding);
    if(held?.spec?.carry&&held.state.by===me.id) world.holding=held.id;
  }
  if(state.clock===true&&game?.handoffClock===true) {world.time=state.time;world.frame=state.frame;}
  const cameraRestored=report.player&&world.controller.mode===state.camera.mode&&safeCameraPosition(world,state.camera.position);
  if(cameraRestored) {
    world.camera.position.set(...state.camera.position);
    world.camera.quaternion.set(...state.camera.quaternion).normalize();
    world.camera.updateMatrixWorld?.();
  }
  if(ownPlayer&&own(state,'save')&&typeof world.restoreHandoffSave==='function') world.restoreHandoffSave(clone(state.save,{max:SAVE_BYTES}));
  if(state.custom&&typeof game?.restoreHandoff==='function') {
    if(game.restoreHandoff.constructor?.name==='AsyncFunction') throw new Error('Custom handoff restore must be synchronous');
    const result=game.restoreHandoff(world,clone(state.custom.data,{max:CUSTOM_BYTES}));
    if(result&&typeof result.then==='function') {Promise.resolve(result).catch(()=>{});throw new Error('Custom handoff restore must be synchronous');}
    report.custom=true;
  } else if(state.custom) warn('New game has no custom state restore hook');
  world.projectHandoffVisuals?.({preserveCamera:cameraRestored});
  return report;
}
