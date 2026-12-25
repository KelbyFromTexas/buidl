// Opt-in typed shared fields. This dependency-free codec also runs on the room
// server, so malformed or non-host deltas never enter the relay. It is not a
// server simulation: the current host still owns gameplay values.
export const MAX_TYPED_FIELDS = 16;
export const MAX_TYPED_THINGS = 256;
export const MAX_TYPED_ID = 96;
const LIMIT = 1e9;
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const ID = /^[A-Za-z0-9_.:/-]{1,96}$/;
const RESERVED = new Set(['__proto__','constructor','prototype','toString','valueOf','hasOwnProperty','isPrototypeOf','propertyIsEnumerable','toLocaleString']);
const BUILTINS = Object.freeze({
  x:'number', y:'number', z:'number', yaw:'number', vx:'number', vy:'number', vz:'number', hidden:'boolean', by:'string',
});
const record = o => o !== null && typeof o === 'object' && (Object.getPrototypeOf(o) === Object.prototype || Object.getPrototypeOf(o) === null);
const keys = o => Object.keys(o);
const finite = n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= LIMIT;
const revision = n => Number.isSafeInteger(n) && n >= 0;
const validEpoch = e => typeof e==='string' && e.length>0 && e.length<=48 && !/[^a-z0-9-]/.test(e);
let generation=0;
// Protocol nonce only: never use this for gameplay randomization or auth.
export function newTypedEpoch() { return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${(++generation).toString(36)}-${Math.random().toString(36).slice(2)}`; }
const typedId = id => typeof id === 'string' && id.length <= MAX_TYPED_ID && ID.test(id) && !/[^A-Za-z0-9_.:/-]/.test(id) && !RESERVED.has(id);
export const validTypedId = typedId;
const exact = (o, names) => record(o) && keys(o).length === names.length && names.every(n=>Object.hasOwn(o,n));
const valueEqual = (a,b) => Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v,i)=>v===b[i]) : a === b;

function field(raw) {
  if (typeof raw === 'string') raw = { type: raw };
  if (!record(raw)) return null;
  if (raw.type === 'number' || raw.type === 'integer' || raw.type === 'vec3') {
    if (keys(raw).some(k=>!['type','min','max'].includes(k))) return null;
    const min=Object.hasOwn(raw,'min')?raw.min:-LIMIT, max=Object.hasOwn(raw,'max')?raw.max:LIMIT;
    if (!finite(min) || !finite(max) || min>max || (raw.type==='integer' && (!Number.isSafeInteger(min)||!Number.isSafeInteger(max)))) return null;
    return {type:raw.type,...(min!==-LIMIT?{min}:{}),...(max!==LIMIT?{max}:{})};
  }
  if (raw.type === 'boolean' && exact(raw,['type'])) return {type:'boolean'};
  if (raw.type === 'string' && keys(raw).every(k=>['type','maxLength'].includes(k))) {
    const maxLength=Object.hasOwn(raw,'maxLength')?raw.maxLength:128;
    if (!Number.isSafeInteger(maxLength)||maxLength<0||maxLength>128) return null;
    return {type:'string',...(maxLength!==128?{maxLength}:{})};
  }
  return null;
}

/** Compact, deterministic custom declarations; the engine fields are implicit. */
export function compileFields(raw) {
  if (!record(raw)||keys(raw).length>MAX_TYPED_FIELDS) return null;
  const schema=Object.create(null), fields=Object.create(null);
  for (const [key,type] of Object.entries(BUILTINS)) fields[key]=Object.freeze({type});
  for (const key of keys(raw).sort()) {
    if (!FIELD.test(key)||/[^A-Za-z0-9_]/.test(key)||RESERVED.has(key)||Object.hasOwn(BUILTINS,key)) return null;
    const f=field(raw[key]);
    if (!f) return null;
    schema[key]=fields[key]=Object.freeze(f);
  }
  return Object.freeze({schema:Object.freeze(schema),fields:Object.freeze(fields),key:JSON.stringify(schema)});
}

function cleanValue(f,v) {
  const number = n=>finite(n)&&n>=(f.min??-LIMIT)&&n<=(f.max??LIMIT);
  if (f.type==='number' && number(v)) return v;
  if (f.type==='integer' && number(v)&&Number.isSafeInteger(v)) return v;
  if (f.type==='boolean' && typeof v==='boolean') return v;
  if (f.type==='string' && typeof v==='string' && v.length<=(f.maxLength??128)) return v;
  if (f.type==='vec3' && Array.isArray(v) && v.length===3 && Object.keys(v).length===3 && [0,1,2].every(i=>Object.hasOwn(v,i)&&number(v[i]))) return Object.freeze([...v]);
  return undefined;
}

/** Unknown and malformed values reject the entire snapshot/patch. Missing fields
 * are allowed, including optional height/velocity. No nested arbitrary JSON. */
export function cleanTypedState(compiled,raw) {
  if (!compiled||!record(raw)||keys(raw).length>keys(compiled.fields).length) return null;
  const out={};
  for (const key of keys(raw).sort()) {
    const f=compiled.fields[key]; if (!f) return null;
    const v=cleanValue(f,raw[key]); if (v===undefined) return null;
    out[key]=v;
  }
  return out;
}

/** Use normal property assignment; vectors are immutable and must be replaced. */
export function typedState(compiled, initial) {
  const data=cleanTypedState(compiled,initial);
  if (!data) throw new TypeError('world.thing: initial state does not match fields');
  return new Proxy(data,{
    set(target,key,value) {
      if (typeof key!=='string'||!Object.hasOwn(compiled.fields,key)) throw new TypeError(`world.thing: undeclared field ${String(key)}`);
      const v=cleanValue(compiled.fields[key],value);
      if (v===undefined) throw new TypeError(`world.thing: invalid value for field ${key}`);
      target[key]=v; return true;
    },
    defineProperty(target,key,desc) {
      if (typeof key!=='string'||!Object.hasOwn(compiled.fields,key)||!Object.hasOwn(desc,'value')||desc.enumerable!==true||desc.configurable!==true||desc.writable!==true)
        throw new TypeError('world.thing: typed fields are plain writable values');
      const v=cleanValue(compiled.fields[key],desc.value);
      if (v===undefined) throw new TypeError(`world.thing: invalid value for field ${key}`);
      return Reflect.defineProperty(target,key,{...desc,value:v});
    },
    setPrototypeOf(){return false;}, preventExtensions(){return false;},
  });
}

export function typedSnapshot(id, compiled, state, rev, epoch) {
  return [id,state,{v:1,rev,epoch,schema:compiled.schema}];
}
export function typedDelta(id, previous, current, rev, epoch) {
  const set={}, unset=[];
  for (const k of keys(current)) if (!Object.hasOwn(previous,k)||!valueEqual(previous[k],current[k])) set[k]=current[k];
  for (const k of keys(previous)) if (!Object.hasOwn(current,k)) unset.push(k);
  return [id,null,{v:1,rev,epoch,set,unset}];
}

/** Stateless parsing plus revision-aware materialization. Snapshot can bridge a
 * missed patch; gaps and stale messages are discarded without touching state. */
export function applyTypedEntry(item, previous, expected) {
  if (!Array.isArray(item)||item.length!==3||!typedId(item[0])||!record(item[2])) return null;
  const meta=item[2];
  if (meta.v!==1||!revision(meta.rev)||!validEpoch(meta.epoch)) return null;
  const same = previous?.epoch === meta.epoch;
  if (Object.hasOwn(meta,'schema')) {
    if (!exact(meta,['v','rev','epoch','schema'])) return null;
    const compiled=compileFields(meta.schema);
    if (!compiled||expected&&expected.key!==compiled.key||same&&previous.compiled.key!==compiled.key||same&&meta.rev<previous.rev) return null;
    const state=cleanTypedState(compiled,item[1]);
    if (!state) return null;
    // A same-revision re-send cannot rewrite history. This handles a targeted
    // snapshot racing its identical broadcast counterpart.
    if (same&&meta.rev===previous.rev&&JSON.stringify(state)!==JSON.stringify(previous.state)) return null;
    return {compiled,state,rev:meta.rev,epoch:meta.epoch};
  }
  if (item[1]!==null||!exact(meta,['v','rev','epoch','set','unset'])||!same||meta.rev!==previous.rev+1) return null;
  if (expected&&expected.key!==previous.compiled.key) return null;
  const set=cleanTypedState(previous.compiled,meta.set), unset=meta.unset;
  if (!set||!Array.isArray(unset)||unset.length>keys(previous.compiled.fields).length||new Set(unset).size!==unset.length||
      unset.some(k=>typeof k!=='string'||!Object.hasOwn(previous.compiled.fields,k)||Object.hasOwn(set,k))) return null;
  const state={...previous.state,...set};
  for (const key of unset) delete state[key];
  return {compiled:previous.compiled,state:cleanTypedState(previous.compiled,state),rev:meta.rev,epoch:meta.epoch};
}

/** Room cache: bounded by count and wire size per entity. Targeted repair
 * snapshots are checked but never advance the broadcast sequence. */
export function createTypedRelay() {
  const entries=new Map();
  return {
    reset(){entries.clear();},
    get size(){return entries.size;},
    filter(list,{targeted=false}={}) {
      if (!Array.isArray(list)) return [];
      const out=[];
      for (const item of list) {
        if (!Array.isArray(item)||typeof item[0]!=='string') continue;
        const previous=entries.get(item[0]);
        if (item.length===2) {
          // Do not allow a host to downgrade a declared typed entity mid-epoch.
          if (!previous&&record(item[1])) out.push(item);
          continue;
        }
        if (item.length!==3) continue;
        if (new TextEncoder().encode(JSON.stringify(item)).length>2000) continue;
        if (targeted && (!Object.hasOwn(item[2]??{},'schema') || previous && previous.epoch!==item[2].epoch)) continue;
        const next=applyTypedEntry(item,previous);
        if (!next) continue;
        // Bound materialized states as well as each small delta.
        if (new TextEncoder().encode(JSON.stringify(typedSnapshot(item[0],next.compiled,next.state,next.rev,next.epoch))).length>2000) continue;
        if (!targeted) {
          // At most 256 recent entities, even if a game creates and destroys
          // many ids during a session. Evicted baselines recover on full refresh.
          entries.delete(item[0]);
          if (entries.size>=MAX_TYPED_THINGS) entries.delete(entries.keys().next().value);
          entries.set(item[0],next);
        }
        out.push(item);
      }
      return out;
    },
  };
}
