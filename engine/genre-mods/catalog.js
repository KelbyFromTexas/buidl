// Verified built-in game-rule primitives. No game code is imported here.
import {mods as platformer} from './platformer.js';
import {mods as shooter} from './shooter.js';
import {mods as fighting} from './fighting.js';
import {mods as racing} from './racing.js';
import {mods as rpg} from './rpg.js';
import {mods as survival} from './survival.js';
import {mods as strategy} from './strategy.js';
import {mods as tycoon} from './tycoon.js';
import {mods as cards} from './cards.js';
import {mods as puzzle} from './puzzle.js';
import {mods as sports} from './sports.js';
import {mods as roguelike} from './roguelike.js';

export const GENRES=Object.freeze({
  platformer:'Platformer / Metroidvania',shooter:'FPS / TPS',fighting:'Fighting / Martial Arts',
  racing:'Racing / Driving',rpg:'RPG / Action RPG / MMO',survival:'Survival / Crafting / Extraction',
  strategy:'RTS / Tower Defense',tycoon:'Tycoon / Management / Simulation',
  cards:'Trading Cards / Deckbuilding',puzzle:'Puzzle / Adventure',sports:'Sports / Competitive Arcade',
  roguelike:'Roguelike / Horde Survival'
});
const groups={platformer,shooter,fighting,racing,rpg,survival,strategy,tycoon,cards,puzzle,sports,roguelike};
const idPattern=/^[a-z][a-z0-9-]{0,31}\.[a-z][a-z0-9-]{0,63}$/;
const badKeys=new Set(['__proto__','constructor','prototype']);
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
export function freezeJson(value) {
  if(value&&typeof value==='object') {for(const child of Object.values(value))freezeJson(child);Object.freeze(value); }
  return value;
}
/** Bounded structured JSON; never invokes getters/toJSON or accepts prototypes. */
export function copyJson(value,maxBytes=16384){
  let nodes=0;
  function visit(v,depth){
    if(++nodes>4096||depth>8)throw new RangeError('Mod data is too complex');
    if(v===null||typeof v==='boolean')return v;
    if(typeof v==='number'){if(!Number.isFinite(v))throw new TypeError('Mod data must be finite');return v;}
    if(typeof v==='string'){if(v.length>4096)throw new RangeError('Mod string too long');return v;}
    if(Array.isArray(v)){
      if(v.length>512)throw new RangeError('Mod array exceeds 512 entries');
      const out=[];for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!Object.hasOwn(d,'value'))throw new TypeError('Mod arrays must contain JSON values');out.push(visit(d.value,depth+1));}return out;
    }
    if(!plain(v))throw new TypeError('Mod data must be plain JSON');
    const out={};const props=Object.keys(v);
    if(props.length>512)throw new RangeError('Mod object too large');
    for(const k of props){if(badKeys.has(k)||k.length>120)throw new TypeError('Unsafe mod key');const d=Object.getOwnPropertyDescriptor(v,k);if(!d||!Object.hasOwn(d,'value'))throw new TypeError('Mod data cannot use accessors');out[k]=visit(d.value,depth+1);}
    return out;
  }
  const result=visit(value,0);
  if(new TextEncoder().encode(JSON.stringify(result)).byteLength>maxBytes)throw new RangeError('Mod data exceeds byte budget');
  return result;
}
const registry=new Map(), publicRows=[];
for(const [genre,items] of Object.entries(groups)){
  if(!Array.isArray(items)||items.length!==20)throw new Error('Expected 20 built-in mods for '+genre);
  for(const raw of items){
    const {id,title,summary,defaults,commands,initial,reduce}=raw;
    if(typeof id!=='string'||!idPattern.test(id)||!id.startsWith(genre+'.')||registry.has(id))throw new Error('Invalid or duplicate genre mod '+id);
    if(typeof title!=='string'||!title.trim()||typeof summary!=='string'||!summary.trim()||typeof initial!=='function'||typeof reduce!=='function'||!plain(defaults)||!plain(commands)||!Object.keys(commands).length)throw new Error('Incomplete mod '+id);
    const requires=raw.requires??[],incompatible=raw.incompatible??[];
    if(!Array.isArray(requires)||!Array.isArray(incompatible)||![...requires,...incompatible].every(x=>typeof x==='string'&&idPattern.test(x)&&x!==id))throw new Error('Invalid dependencies '+id);
    const meta=freezeJson(copyJson({id,title,summary,genre,version:1,defaults,requires,incompatible,commands},20000));
    registry.set(id,Object.freeze({meta,initial,reduce}));publicRows.push(meta);
  }
}
for(const {meta} of registry.values()){
  for(const id of [...meta.requires,...meta.incompatible])if(!registry.has(id))throw new Error('Unknown related mod '+id);
}
export function getMod(id){return registry.get(id);}
export function listMods(genre){return genre===undefined?publicRows.slice():publicRows.filter(m=>m.genre===genre);}
export function resolveMods(ids){
  if(!Array.isArray(ids)||ids.length>48)throw new RangeError('Select at most 48 mods');
  const resolved=new Set(),visiting=new Set();
  const add=id=>{
    const d=getMod(id);if(!d)throw new RangeError('Unknown genre mod '+String(id));
    if(resolved.has(id))return;
    if(visiting.has(id))throw new Error('Cyclic mod dependency '+id);
    visiting.add(id);for(const dep of d.meta.requires)add(dep);visiting.delete(id);
    resolved.add(id);if(resolved.size>48)throw new RangeError('Mod dependency budget exceeded');
  };
  ids.forEach(add);
  for(const id of resolved)if(getMod(id).meta.incompatible.some(x=>resolved.has(x)))throw new Error('Incompatible genre mods: '+id);
  return [...resolved];
}
