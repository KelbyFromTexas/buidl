/** Optional, creator-declared discovery classifications. No inference from game code or room size. */
export const genres = {action:'Action',adventure:'Adventure',card:'Card game',platformer:'Platformer',puzzle:'Puzzle',racing:'Racing',rpg:'Role-playing',sandbox:'Sandbox',simulation:'Simulation',sports:'Sports',strategy:'Strategy',other:'Other'} as const;
export const modes = {solo:'Solo',coop:'Co-op',versus:'Competitive'} as const;
export const styles = {'2d':'2D','3d':'3D',mixed:'Mixed 2D/3D',interface:'Interface / text'} as const;
export type Genre=keyof typeof genres;
export type Mode=keyof typeof modes;
export type Style=keyof typeof styles;
export type DiscoveryMetadata={genre?:Genre;modes?:Mode[];style?:Style};
export type DiscoveryFilters={origin:'all'|'original'|'remix';capacity:'all'|'small'|'large'|'unknown';genre:'all'|'unknown'|Genre;mode:'all'|'unknown'|Mode;style:'all'|'unknown'|Style};
export const noDiscoveryFilters:DiscoveryFilters={origin:'all',capacity:'all',genre:'all',mode:'all',style:'all'};
const valid=<T extends string>(values:Record<T,string>,x:unknown):x is T=>typeof x==='string'&&Object.hasOwn(values,x);
export function validateDiscovery(value:unknown):DiscoveryMetadata|undefined {
  if(value===null)return undefined;
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['genre','modes','style'].includes(k)))throw Error('Discovery metadata must contain only genre, modes and style');
  const v=value as Record<string,unknown>, result:DiscoveryMetadata={};
  if(Object.hasOwn(v,'genre')){if(!valid(genres,v.genre))throw Error('Unknown discovery genre');result.genre=v.genre;}
  if(Object.hasOwn(v,'style')){if(!valid(styles,v.style))throw Error('Unknown discovery style');result.style=v.style;}
  if(Object.hasOwn(v,'modes')){if(!Array.isArray(v.modes)||v.modes.length>3||!v.modes.every(m=>valid(modes,m))||new Set(v.modes).size!==v.modes.length)throw Error('Choose up to three distinct supported game modes');if(v.modes.length)result.modes=[...v.modes] as Mode[];}
  return Object.keys(result).length?result:undefined;
}
export function readDiscovery(value:unknown):DiscoveryMetadata {try{return validateDiscovery(value)??{};}catch{return {};}}
export function parseDiscoveryFilters(p:URLSearchParams):DiscoveryFilters {
  const o=p.get('origin'), c=p.get('capacity'), g=p.get('genre'), m=p.get('mode'), s=p.get('style');
  return {origin:o==='original'||o==='remix'?o:'all',capacity:c==='small'||c==='large'||c==='unknown'?c:'all',genre:g==='unknown'||valid(genres,g)?g:'all',mode:m==='unknown'||valid(modes,m)?m:'all',style:s==='unknown'||valid(styles,s)?s:'all'};
}
export function discoveryParams(f:DiscoveryFilters):Record<string,string> {return Object.fromEntries((Object.keys(noDiscoveryFilters) as (keyof DiscoveryFilters)[]).filter(k=>f[k]!=='all').map(k=>[k,f[k]]));}
export function matchesDiscovery(g:{live:number|null;unlisted?:boolean;remixOf?:string;hosting?:{maxPlayers:number};discovery?:DiscoveryMetadata},f:DiscoveryFilters):boolean {
  if(g.live===null||g.unlisted)return false;
  const d=readDiscovery(g.discovery);
  const cap=g.hosting?.maxPlayers;
  return (f.origin==='all'||(f.origin==='remix')===!!g.remixOf)
    && (f.capacity==='all'||(f.capacity==='unknown'?!cap:!!cap&&(f.capacity==='small')===(cap<=4)))
    && (f.genre==='all'||(f.genre==='unknown'?!d.genre:d.genre===f.genre))
    && (f.mode==='all'||(f.mode==='unknown'?!d.modes?.length:!!d.modes?.includes(f.mode)))
    && (f.style==='all'||(f.style==='unknown'?!d.style:d.style===f.style));
}
