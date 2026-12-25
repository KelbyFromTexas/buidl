// A deliberately conservative, bounded static index of saved game source. No imported game code,
// execution, uploads, player state, arbitrary argument text, URLs, or network/provider calls.
import { createHash } from 'node:crypto';
import { tokens as sourceTokens } from '../engine/metadata.js';
import { readLayout } from '../engine/layout.js';
import { isAsset } from '../engine/assets.js';
import { findSecret } from './secrets.ts';
import type { GameReference, ReferenceIndex, ReferenceKind } from '../sdk/game-references.ts';

const MAX_REFERENCES = 160;
const MAX_TOKENS = 40_000;
const MAX_SOURCE_CHARS = 128 * 1024;
const MAX_CODE = 512 * 1024;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const safeLabel = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(value) || findSecret(value) || /(?:secret|password|credential|api[_.-]?key|authorization|bearer|access[_.-]?token|^sk-|^gk_|^gh[pousr]_)/i.test(value)) return;
  // Do not index opaque keys, UUIDs, emails, arbitrary prose or long token-like identifiers.
  if (/^[A-Za-z0-9]{24,}$/.test(value) || /^[A-Fa-f0-9-]{20,}$/.test(value)) return;
  return value;
};
const literal = (token?: string) => token && /^(['"])[A-Za-z0-9_.:-]+\1$/.test(token) ? token.slice(1,-1) : undefined;
type Rule = {kind:ReferenceKind; mode:'symbol'|'asset'|'method'|'object-id'|'object-model'; tags:string[]};
const rules: Record<string,Rule> = Object.create(null);
function rule(paths:string[], kind:ReferenceKind,mode:Rule['mode'],...tags:string[]){for(const p of paths)rules[p]={kind,mode,tags};}
rule(['thing'],'entity','symbol','shared');
rule(['model','texture','picture'],'asset','asset','library');
rule(['forgeEntity'],'asset','object-model','forge');
rule(['curated.model','curated.texture','props.make','props.batch','surfaces.scan'],'asset','symbol','catalog');
rule(['levelcraft.compose'],'structure','symbol','layout');
rule(['destruction.box'],'entity','object-id','destructible');
rule(['mods.install'],'component','symbol','gameplay');
rule(['ai.society'],'component','object-id','npc','society');
rule(['ai.agent'],'entity','method','npc');
rule(['play.fighter','play.weapon','play.abilities','play.inventory','play.loot','play.quests','play.dialogue','play.progress','play.needs','play.builder','play.race','play.cards','play.match3','play.match'],'component','method','gameplay','rules');
rule(['kit.tree','kit.bush','kit.rock','kit.fence','kit.house','kit.barn','kit.windmill','kit.terrain','kit.grass','kit.flowers','kit.road','kit.bridge','kit.animal','kit.water','kit.ball','kit.car','kit.sky'], 'structure','method','kit');
rule(['largeWorld.build','largeWorld.openField','facility.build','building.build','nature.build','addSolid'],'structure','method','world');
rule(['motion.actor','anim.configureLocomotion','anim.twoBoneIK','ai.setNavigationMesh','ui.hud','ui.menu','fx.emitter','fx.light','fx.roomSmoke.build','water.build','audio.music'], 'component','method','gameplay');

// Read only a direct literal property of a bounded object argument. Nested fields,
// spreads, computed keys, dynamically constructed identifiers are not followed.
function property(ts: string[], start: number, key: string): string | undefined {
  if(ts[start]!=='{')return;
  let depth=1;
  for(let j=start+1;j<Math.min(ts.length,start+100);j++){
    const t=ts[j];
    if(depth===1 && (j===start+1||ts[j-1]===',') && (t===key||literal(t)===key) && ts[j+1]===':' && [',','}'].includes(ts[j+3]))return literal(ts[j+2]);
    if(['{','[','('].includes(t))depth++;
    if(['}',']',')'].includes(t)&&--depth===0)return;
  }
}

export function buildReferenceIndex(gameId:string, version:number, code:string):ReferenceIndex {
  const digest=sha(code), refs=new Map<string,GameReference>();
  let truncated=code.length>MAX_SOURCE_CHARS;
  const add=(kind:ReferenceKind,label:string,api:string,tags:string[],line?:number,editor?:{id:string;position:[number,number];related?:string})=>{
    const id=sha(`${gameId}\0${kind}\0${label}\0${editor?.id??''}`).slice(0,24);
    const existing=refs.get(id);
    if(existing){existing.occurrences=Math.min(10000,existing.occurrences+1);if(!existing.apis.includes(api)&&existing.apis.length<6)existing.apis.push(api);if(line&&existing.lines.length<4&&!existing.lines.includes(line))existing.lines.push(line);for(const tag of tags)if(!existing.tags.includes(tag)&&existing.tags.length<8)existing.tags.push(tag);return id;}
    if(refs.size>=MAX_REFERENCES){truncated=true;return;}
    refs.set(id,{id,kind,label,apis:[api],tags:[...tags],occurrences:1,lines:line?[line]:[],related:editor?.related?[editor.related]:[],...(editor?{editorId:editor.id,position:editor.position}:{})});return id;
  };
  if(Buffer.byteLength(code)>MAX_CODE)return {schema:1,version,digest,truncated:true,references:[]};
  // Editor data is authoritative for saved placements, not their runtime visibility.
  const layout=readLayout(code);
  for(const a of (layout.added??[])){
    const asset=a.what.startsWith('asset:')&&isAsset(a.what.slice(6))?a.what.slice(6):undefined;
    const label=asset?'asset placement':safeLabel(a.what.replace(/^prefab:/,''));
    if(!label)continue;
    const related=asset?add('asset',asset,'editor.layout',['library','placed']):undefined;
    add('scene',label,'editor.layout',['placement'],undefined,{id:a.id,position:[a.x,a.z],related});
  }
  for(const zone of (layout.zones??[]))add('scene','zone','editor.layout',['zone'],undefined,{id:zone.id,position:[zone.x,zone.z]});
  if(layout.spawn)add('scene','start point','editor.layout',['start'],undefined,{id:'spawn',position:[layout.spawn.x,layout.spawn.z]});
  const values:string[]=[], lines:number[]=[];
  let line=1, offset=0;
  for(const t of sourceTokens(code)){
    if(t.start>=MAX_SOURCE_CHARS||values.length>=MAX_TOKENS){truncated=true;break;}
    while(offset<t.start){if(code.charCodeAt(offset++)===10)line++;}
    values.push(t.value);lines.push(line);
  }
  const roots=new Set(['world','w']);
  // Common game setup/update parameter names, no dynamic alias resolution.
  for(let i=0;i<values.length-3;i++)if(['setup','update'].includes(values[i])&&values[i+1]==='('&&/^[A-Za-z_$][\w$]{0,39}$/.test(values[i+2])&&[',',')'].includes(values[i+3]))roots.add(values[i+2]);
  for(let i=0;i<values.length;i++){
    if(!roots.has(values[i])||values[i-1]==='.'||values[i+1]!=='.')continue;
    let j=i+1, names:string[]=[];
    while(values[j]==='.'&&/^[A-Za-z][\w]*$/.test(values[j+1]??'')&&names.length<3){names.push(values[j+1]);j+=2;}
    const api=names.join('.'),r=rules[api];if(!r||values[j]!=='(')continue;
    const first=literal(values[j+1]), ends=[',',')'].includes(values[j+2]);
    let label:string|undefined;
    if(r.mode==='method')label=api;
    else if(r.mode==='object-id')label=safeLabel(property(values,j+1,'id'));
    else if(r.mode==='object-model'){const model=property(values,j+1,'model');if(isAsset(model))label=model;}
    else if(ends&&r.mode==='asset'&&isAsset(first))label=first;
    else if(ends&&r.mode==='symbol')label=safeLabel(first);
    if(label)add(r.kind,label,api,r.tags,lines[i]);
  }
  return {schema:1,version,digest,truncated,references:[...refs.values()]};
}

/** Search remains deterministic and local; no embeddings or paid provider. */
export function relevantReferences(index:ReferenceIndex, wish:string):GameReference[]{
  const words=[...new Set(wish.toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>=3))].slice(0,32);
  return index.references.map((ref,order)=>{
    const label=ref.label.toLowerCase(), terms=[label,...ref.tags,...ref.apis].join(' ').toLowerCase().split(/[^a-z0-9]+/);
    const score=words.reduce((n,w)=>n+(label===w?6:terms.includes(w)?2:0),0);
    return {ref,order,score};
  }).sort((a,b)=>b.score-a.score||a.order-b.order).slice(0,12).map(x=>x.ref);
}


/** Bounded process-local cache of derived snapshots. No mutable on-disk index is
 * trusted: compare the authoritative saved code/version on every read. One
 * entry per project, with least-recently-used eviction across data roots. */
export function createReferenceCache(capacity=32, build=buildReferenceIndex) {
  const most=Number.isSafeInteger(capacity)?Math.min(64,Math.max(1,capacity)):32;
  const entries=new Map<string,{version:number;digest:string;index:ReferenceIndex;json:string}>();
  const key=(root:string,game:string)=>JSON.stringify([root,game]);
  return {
    get size(){return entries.size;},
    get(root:string,id:string,version:number,code:string){
      const k=key(root,id),digest=sha(code),old=entries.get(k);
      if(old?.version===version&&old.digest===digest){entries.delete(k);entries.set(k,old);return {index:structuredClone(old.index),json:old.json};}
      const index=build(id,version,code),entry={version,digest,index,json:JSON.stringify(index)};
      entries.delete(k);entries.set(k,entry);
      while(entries.size>most)entries.delete(entries.keys().next().value!);
      return {index:structuredClone(index),json:entry.json};
    },
    discard(root:string,id:string){entries.delete(key(root,id));},
  };
}
