import type { Asset, Make, Offer } from './api.ts';

export const FILE_LIMIT = 20 * 1024 * 1024;
export const LIBRARY_LIMIT = 300;
export const LIBRARY_BYTES = 300 * 1024 * 1024;
export const ASSET_ID = /^[a-f0-9]{32}\.(glb|png|jpg|webp|mp3|ogg|wav)$/;
export type AssetEntry = { project?: boolean; favorite?: boolean; tags?: string[]; collection?: string; derivedFrom?: string; listedIn?: string };
export type ContentMeta = Record<string, AssetEntry>;
export type ContentSort = 'recent' | 'name' | 'size' | 'triangles';
export type ContentFilter = { project?: boolean; favorite?: boolean; kind?: string; query?: string; collection?: string; references?: 'all' | 'found' | 'not-found'; sort?: ContentSort };
const string = (v:unknown, max:number) => typeof v === 'string' ? v.trim().slice(0,max) : '';
export function cleanTags(v:unknown): string[] {
  const values = typeof v==='string' ? v.split(',') : Array.isArray(v) ? v : [];
  return [...new Set(values.map(x=>string(x,32).toLowerCase()).filter(Boolean))].slice(0,10);
}
export function cleanMeta(value:unknown): ContentMeta {
  const result:ContentMeta=Object.create(null);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for(const [id,x] of Object.entries(value).slice(-LIBRARY_LIMIT*2)) {
    if(!ASSET_ID.test(id)||!x||typeof x!=='object'||Array.isArray(x))continue;
    const entry=x as Record<string,unknown>;
    result[id]={project:entry.project===true,favorite:entry.favorite===true,tags:cleanTags(entry.tags),collection:string(entry.collection,40),...(typeof entry.derivedFrom==='string'&&ASSET_ID.test(entry.derivedFrom)?{derivedFrom:entry.derivedFrom}:{}),...(string(entry.listedIn,100)?{listedIn:string(entry.listedIn,100)}:{})};
  }
  return result;
}
export type SavedContentSearch = { name:string;view:'project'|'library';query:string;kind:string;collection:string;favorite:boolean;references:'all'|'found'|'not-found';sort:ContentSort };
export function cleanSearches(value:unknown):SavedContentSearch[] {
  if(!Array.isArray(value))return [];
  const byName=new Map<string,SavedContentSearch>();
  for(const entry of value.slice(0,30)){
    if(!entry||typeof entry!=='object'||Array.isArray(entry))continue;
    const name=string(entry.name,40);if(!name||!['project','library'].includes(entry.view))continue;
    byName.set(name,{name,view:entry.view,query:string(entry.query,100),kind:['model','picture','sound'].includes(entry.kind)?entry.kind:'',collection:string(entry.collection,40),favorite:entry.favorite===true,references:['all','found','not-found'].includes(entry.references)?entry.references:'all',sort:['recent','name','size','triangles'].includes(entry.sort)?entry.sort:'recent'});
  }
  return [...byName.values()].slice(-20);
}
export function metadataKey(account:string, gameId:string): string { return `buidl.content.v1:${encodeURIComponent(account)}:${encodeURIComponent(gameId)}`; }
export function scopeAssets(assets: readonly Asset[], meta:ContentMeta, refs:ReadonlySet<string>|null, filter:ContentFilter={}): Asset[] {
  const terms=filter.query?.trim().toLowerCase().split(/\s+/).filter(Boolean)??[];
  const list=assets.filter(a=>{
    const m=meta[a.id];
    if(filter.project&&!m?.project&&!refs?.has(a.id))return false;
    if(filter.favorite&&!m?.favorite)return false;
    if(filter.kind&&a.kind!==filter.kind)return false;
    if(filter.collection&&m?.collection!==filter.collection)return false;
    if(filter.references==='found'&&!refs?.has(a.id))return false;
    if(filter.references==='not-found'&&(!refs||refs.has(a.id)))return false;
    const text=[a.name,a.id,a.kind,a.made??'',m?.collection??'',...(m?.tags??[])].join(' ').toLowerCase();
    return terms.every(t=>text.includes(t));
  });
  const byName=(a:Asset,b:Asset)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id);
  return list.sort((a,b)=>filter.sort==='name'?byName(a,b):filter.sort==='size'?b.size-a.size||byName(a,b):filter.sort==='triangles'?(b.triangles??-1)-(a.triangles??-1)||byName(a,b):b.at-a.at||byName(a,b));
}
// Static source evidence only. An ID in source may be dead code; dynamic references can be absent.
export function draftAssetIds(code:string): Set<string> {
  return new Set(Array.from(code.matchAll(/(?<![0-9a-f])([a-f0-9]{32}\.(?:glb|png|jpg|webp|mp3|ogg|wav))(?![A-Za-z0-9_.])/g),m=>m[1]!));
}
export function assetMetrics(assets:readonly Asset[]) {
  const unique=new Map(assets.map(a=>[a.id,a]));
  let bytes=0,triangles=0,rgbaBytes=0,unknownTriangles=0,unknownImage=0,modelTexturesUnknown=0;
  for(const a of unique.values()){
    bytes+=a.size;
    if(a.kind==='model'){ if(a.triangles===undefined)unknownTriangles++;else triangles+=a.triangles; modelTexturesUnknown++; }
    if(a.kind==='picture'){ if(a.width&&a.height)rgbaBytes+=a.width*a.height*4;else unknownImage++; }
  }
  return {count:unique.size,bytes,triangles,rgbaBytes,unknownTriangles,unknownImage,modelTexturesUnknown};
}
export function byteLabel(n:number):string {
  return n>=1024*1024?`${(n/(1024*1024)).toFixed(1)} MiB`:n>=1024?`${(n/1024).toFixed(1)} KiB`:`${n} B`;
}
export function preflightFile(file:{name:string;size:number}):string|null {
  if(!Number.isSafeInteger(file.size)||file.size<=0)return 'The file is empty.';
  if(file.size>FILE_LIMIT)return 'The file exceeds the 20 MiB limit.';
  if(!/\.(glb|png|jpe?g|webp|mp3|ogg|wav)$/i.test(file.name))return 'Choose GLB, PNG, JPEG, WebP, MP3, OGG or WAV.';
  return null;
}
export function quotedOffer(offers:readonly Offer[],kind:Make,service:string|undefined,from:boolean):{offer:Offer;ceiling:number}|null {
  const candidates=offers.filter(o=>o.kind===kind&&(!service||o.service===service)).filter(o=>Number.isFinite(from?o.fromPicture:o.price)&&(from?o.fromPicture:o.price)>=0);
  candidates.sort((a,b)=>(from?a.fromPicture:a.price)-(from?b.fromPicture:b.price));
  const offer=candidates[0];return offer?{offer,ceiling:from?offer.fromPicture:offer.price}:null;
}
export function assetSourceLabel(a:Asset):string{return a.made?`Created via ${a.made} workflow`:'Source not recorded (uploaded or acquired)';}
export function validatePreviewGlb(data:ArrayBuffer):void {
  if(data.byteLength<20||data.byteLength>FILE_LIMIT)throw new Error('Model is not a bounded GLB.');
  const d=new DataView(data);
  if(d.getUint32(0,true)!==0x46546c67||d.getUint32(4,true)!==2||d.getUint32(8,true)!==data.byteLength||d.getUint32(16,true)!==0x4e4f534a)throw new Error('Model is not a GLB 2.0 file.');
  const n=d.getUint32(12,true);if(n<2||n>data.byteLength-20)throw new Error('Invalid GLB JSON size.');
  let j: any;try{j=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(data,20,n)));}catch{throw new Error('Invalid GLB metadata.');}
  if(!j||typeof j!=='object'||Array.isArray(j))throw new Error('Invalid GLB metadata.');
  const array=(v:unknown):any[]=>Array.isArray(v)?v:[];
  if([...array(j.buffers),...array(j.images)].some(x=>x?.uri!==undefined))throw new Error('Preview only supports self-contained GLB files.');
  if(array(j.extensionsRequired).some(e=>/draco|meshopt|basisu/i.test(String(e))))throw new Error('Compressed model preview is unavailable.');
  if(array(j.nodes).length>4000||array(j.meshes).length>2000||array(j.images).length>128||array(j.animations).length>100)throw new Error('The model exceeds safe interactive preview limits.');
  // Prevent large decoded allocations, pathological nesting and cyclic scene graphs in the UI.
  const pending:[unknown,number][]=[[j,0]];let nodes=0;
  while(pending.length){const [value,depth]=pending.pop()!;if(++nodes>150000||depth>64)throw new Error('Model metadata is too complex for preview.');if(value&&typeof value==='object'){for(const [key,v] of Object.entries(value)){if(key==='__proto__'||key==='constructor'||key==='prototype')throw new Error('Unsupported model metadata key.');pending.push([v,depth+1]);}}}
  const nodeList=array(j.nodes),parents=new Set<number>();
  const visit=(index:number,depth:number,seen:Set<number>):void=>{
    if(!Number.isSafeInteger(index)||index<0||index>=nodeList.length||depth>128||seen.has(index))throw new Error('Invalid model scene graph.');
    const next=new Set(seen);next.add(index);
    for(const child of array(nodeList[index]?.children)){if(parents.has(child))throw new Error('Invalid repeated model node.');parents.add(child);visit(child,depth+1,next);}
  };
  const childIds=new Set(nodeList.flatMap(node=>array(node?.children)));
  for(let i=0;i<nodeList.length;i++)if(!childIds.has(i))visit(i,0,new Set());
  if(parents.size!==childIds.size)throw new Error('Invalid cyclic model scene graph.');
  let accessorBytes=0;
  const components:Record<string,number>={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT2:4,MAT3:9,MAT4:16};
  const unit:Record<number,number>={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
  for(const accessor of array(j.accessors)){
    const count=accessor?.count, width=components[accessor?.type], bytes=unit[accessor?.componentType];
    if(!Number.isSafeInteger(count)||count<0||count>2000000||!width||!bytes)throw new Error('Invalid model accessor.');
    accessorBytes+=count*width*bytes;if(accessorBytes>64*1024*1024)throw new Error('Decoded model geometry exceeds preview memory budget.');
  }
  const binHeader=20+n;const binLength=binHeader+8<=data.byteLength&&d.getUint32(binHeader+4,true)===0x004e4942?d.getUint32(binHeader,true):0;
  if(binHeader+8+binLength>data.byteLength&&binLength)throw new Error('Invalid model binary chunk.');
  const views=array(j.bufferViews);
  for(const view of views){const offset=view?.byteOffset??0,length=view?.byteLength;if(view?.buffer!==0||!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<0||offset+length>binLength)throw new Error('Invalid model buffer view.');}
  let pixelTotal=0;
  for(const image of array(j.images)){
    const view=views[image?.bufferView];if(!view)throw new Error('Invalid embedded model texture.');
    const pixels=texturePixels(new DataView(data,binHeader+8+(view.byteOffset??0),view.byteLength));
    if(!pixels)throw new Error('Unsupported embedded model texture.');pixelTotal+=pixels;
    if(pixelTotal>32*1024*1024)throw new Error('Decoded model textures exceed preview memory budget.');
  }
  let triangles=0;
  for(const mesh of array(j.meshes))for(const p of array(mesh?.primitives)){
    const count=j.accessors?.[p?.indices??p?.attributes?.POSITION]?.count;
    if(!Number.isSafeInteger(count)||count<0)throw new Error('Invalid geometry.');
    triangles+=Math.ceil(count/3);
    if(triangles>500000)throw new Error('Model exceeds interactive preview geometry budget.');
  }
}
function texturePixels(v:DataView):number {
  const text=(start:number,n:number)=>Array.from({length:n},(_,i)=>String.fromCharCode(v.getUint8(start+i))).join('');
  const valid=(w:number,h:number)=>w>0&&h>0&&w<=4096&&h<=4096?w*h:0;
  const n=v.byteLength;
  if(n>=24&&v.getUint32(0)===0x89504e47&&text(12,4)==='IHDR')return valid(v.getUint32(16),v.getUint32(20));
  if(n>=30&&text(0,4)==='RIFF'&&text(8,4)==='WEBP'){
    const type=text(12,4);if(type==='VP8X')return valid(1+(v.getUint16(24,true)|(v.getUint8(26)<<16)),1+(v.getUint16(27,true)|(v.getUint8(29)<<16)));
    if(type==='VP8L'){const bits=v.getUint32(21,true);return valid(1+(bits&0x3fff),1+((bits>>>14)&0x3fff));}
    if(type==='VP8 ')return valid(v.getUint16(26,true)&0x3fff,v.getUint16(28,true)&0x3fff);
  }
  if(n>10&&v.getUint16(0)===0xffd8){for(let i=2;i+9<n;){if(v.getUint8(i)!==0xff)return 0;const marker=v.getUint8(i+1);if(marker===0xff){i++;continue;}if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker))return valid(v.getUint16(i+7),v.getUint16(i+5));const length=v.getUint16(i+2);if(length<2)return 0;i+=2+length;}}
  return 0;
}
