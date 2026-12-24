// Composable data-first gameplay primitives. Mods do not touch Three.js, input,
// storage, timers, wallet or network. Game authors bind them explicitly.
import {copyJson,freezeJson,getMod,listMods,resolveMods} from './catalog.js';
const PREFIX='genreMod:';
const MAX_INSTALLED=32, MAX_SHARED=4, MAX_SHARED_BYTES=4096, MAX_STATE_BYTES=16384;
const own=(o,k)=>Object.hasOwn(o,k);
const validInstance=/^[a-zA-Z0-9_.-]{1,64}$/;
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
const sameShape=(base,value)=>base===null?value===null:Array.isArray(base)?Array.isArray(value):plain(base)?plain(value):typeof base===typeof value;
const byteLength=v=>new TextEncoder().encode(JSON.stringify(v)).byteLength;

export function createGenreMods(world,report=()=>{}){
  const active=new Map(), keys=new Set();
  const keyFor=key=>PREFIX+key;
  function sharedBudget(target,value){
    const all={};
    for(const key of keys)if(key!==target&&own(world.shared,keyFor(key)))all[keyFor(key)]=world.shared[keyFor(key)];
    all[keyFor(target)]=value;
    if(byteLength(all)>MAX_SHARED_BYTES)throw new RangeError('Shared genre mod state exceeds 4 KiB budget; use local state or smaller data');
  }
  function read(entry){
    if(entry.scope==='local')return entry.state;
    const v=world.shared[keyFor(entry.key)];
    // Host-owned room projection may not yet have arrived. No guest writes.
    if(v?.id!==entry.id||v?.version!==1||!plain(v.state))return undefined;
    return v.state;
  }
  function write(entry,state){
    if(entry.scope==='local'){entry.state=state;return;}
    if(!world.isHost)throw new Error('Only the room host may write shared genre mods');
    const envelope={id:entry.id,version:1,state};
    sharedBudget(entry.key,envelope);world.shared[keyFor(entry.key)]=envelope;
  }
  function start(entry){
    const initial=copyJson(entry.def.initial(entry.config),MAX_STATE_BYTES);
    if(!plain(initial))throw new TypeError('Mod initial state must be an object');
    write(entry,initial);
  }
  function ready(entry){
    let current=read(entry);
    if(current===undefined && (entry.scope==='local'||world.isHost)){start(entry);current=read(entry);}
    return current;
  }
  function command(entry,event){
    if(!active.has(entry.key))throw new Error('Mod is no longer installed');
    if(entry.scope==='shared'&&!world.isHost)return {ok:false,reason:'host-only',state:entry.handle.state()};
    const data=copyJson(event,4096);
    if(!plain(data)||typeof data.type!=='string'||!own(entry.def.meta.commands,data.type))return {ok:false,reason:'unknown-command',state:entry.handle.state()};
    if(data.type==='tick'&&(!Number.isFinite(data.dt)||data.dt<0||data.dt>1))return {ok:false,reason:'invalid-dt',state:entry.handle.state()};
    const before=ready(entry), next=copyJson(entry.def.reduce(copyJson(before,MAX_STATE_BYTES),data,entry.config),MAX_STATE_BYTES);
    if(!plain(next))throw new TypeError('Mod reducer must return a JSON object');
    if(JSON.stringify(before)!==JSON.stringify(next))write(entry,next);
    return {ok:true,state:copyJson(next,MAX_STATE_BYTES)};
  }
  function install(id,options={}){
    if(!plain(options))throw new TypeError('Expected mod options');
    const def=getMod(id);if(!def)throw new RangeError('Unknown genre mod '+String(id));
    const key=options.key??id;if(typeof key!=='string'||!validInstance.test(key))throw new TypeError('Invalid mod instance key');
    if(active.has(key)){const old=active.get(key);if(old.id!==id)throw new Error('Mod instance key already used');return old.handle;}
    if(active.size>=MAX_INSTALLED)throw new RangeError('At most 32 mod instances');
    const scope=options.scope??'local';if(scope!=='local'&&scope!=='shared')throw new TypeError('Mod scope must be local or shared');
    // Deck/hand, private inventory or any other sensitive state must never be
    // put into world.shared. Authors own projection for non-public state.
    if(scope==='shared'&&def.meta.genre==='cards')throw new Error('Card mods are local-only: private hands/decks must not enter room shared state');
    if(scope==='shared'&&keys.size>=MAX_SHARED)throw new RangeError('At most four shared mod instances');
    const required=def.meta.requires;
    const installed=[...active.values()].map(e=>e.id);
    if(required.some(dep=>!installed.includes(dep)))throw new Error('Missing prerequisite: '+required.filter(dep=>!installed.includes(dep)).join(', '));
    resolveMods([...new Set([...installed,id])]);
    const supplied=copyJson(options.config??{},4096);if(!plain(supplied))throw new TypeError('Mod config must be an object');
    for(const name of Object.keys(supplied)){if(!own(def.meta.defaults,name))throw new TypeError('Unknown config option '+name);if(!sameShape(def.meta.defaults[name],supplied[name]))throw new TypeError('Wrong config type for '+name);}
    const config=freezeJson(copyJson({...def.meta.defaults,...supplied},8192));
    const entry={id,key,scope,config,def,autoTick:options.autoTick===true,state:undefined,failed:false};
    if(entry.autoTick&&!own(def.meta.commands,'tick'))throw new Error('Mod does not declare tick');
    if(scope==='shared')keys.add(key);
    active.set(key,entry);
    try{ready(entry);}catch(e){active.delete(key);keys.delete(key);throw e;}
    const handle=Object.freeze({
      id,key,scope,config,
      state(){if(!active.has(key))return undefined;const v=ready(entry);return v===undefined?undefined:copyJson(v,MAX_STATE_BYTES);},
      command(event){return command(entry,event);},
      reset(){if(!active.has(key)||(scope==='shared'&&!world.isHost))return false;start(entry);return true;},
      remove(){if(!active.has(key))return false;if(scope==='shared'&&!world.isHost)return false;for(const other of active.values())if(other!==entry&&other.def.meta.requires.includes(id)&&![...active.values()].some(e=>e!==entry&&e.id===id))throw new Error('Other installed mods depend on '+id);active.delete(key);keys.delete(key);if(scope==='shared')delete world.shared[keyFor(key)];return true;}
    });
    entry.handle=handle;return handle;
  }
  return Object.freeze({
    catalog:listMods,
    plan:resolveMods,
    install,
    get:key=>active.get(key)?.handle,
    installed:()=>[...active.values()].map(({id,key,scope})=>({id,key,scope})),
    /** Reusable save/handoff data. An author must opt in and validate/version their own save. */
    snapshot(){return copyJson({version:1,mods:[...active.values()].filter(e=>e.scope==='local').map(e=>({id:e.id,key:e.key,state:ready(e)}))},65536);},
    restore(snap){
      const data=copyJson(snap,65536);if(data?.version!==1||!Array.isArray(data.mods)||data.mods.length>MAX_INSTALLED)throw new TypeError('Invalid mod snapshot');
      const prepared=[];
      const seen=new Set();
      for(const row of data.mods){
        const entry=active.get(row?.key);
        if(!entry||entry.scope!=='local'||row.id!==entry.id||!plain(row.state)||seen.has(row.key))throw new Error('Snapshot does not match installed local mod instances');
        const state=copyJson(row.state,MAX_STATE_BYTES), initial=entry.def.initial(entry.config);
        // Reject missing required initial fields and obvious type mismatches.
        // Nullable fields may later contain a value; game-specific semantic
        // validation remains the author's responsibility.
        if(!Object.keys(initial).every(k=>own(state,k)&&(initial[k]===null||state[k]===null||sameShape(initial[k],state[k]))))throw new Error('Snapshot state does not match mod structure');
        seen.add(row.key);prepared.push([entry,state]);
      }
      for(const [entry,state] of prepared)entry.state=state;
      return prepared.length;
    },
    step(dt){
      if(!Number.isFinite(dt)||dt<=0)return;
      for(const entry of active.values())if(entry.autoTick&&!entry.failed&&(entry.scope==='local'||world.isHost)){
        try{command(entry,{type:'tick',dt:Math.min(dt,1)});}catch(e){entry.failed=true;report(e);}
      }
    },
  });
}
