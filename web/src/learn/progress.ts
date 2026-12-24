const KEY='pump-engine-academy-progress-v1';
type StorageLike=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
export type Progress={version:1;complete:string[]};
const empty=():Progress=>({version:1,complete:[]});
const checked=(raw:unknown,valid:Set<string>)=>{
  if(!raw||typeof raw!=='object')return empty();
  const obj=raw as Partial<Progress>;
  if(obj.version!==1||!Array.isArray(obj.complete))return empty();
  return {version:1 as const,complete:[...new Set(obj.complete.filter(id=>typeof id==='string'&&valid.has(id)))]};
};
export function readProgress(valid:Set<string>,storage?:StorageLike):Progress{
  try{const s=storage??localStorage;return checked(JSON.parse(s.getItem(KEY)??'null'),valid);}catch{return empty();}
}
export function writeProgress(progress:Progress,valid:Set<string>,storage?:StorageLike):boolean{
  try{const s=storage??localStorage;s.setItem(KEY,JSON.stringify(checked(progress,valid)));return true;}catch{return false;}
}
export function resetProgress(storage?:StorageLike):boolean{
  try{(storage??localStorage).removeItem(KEY);return true;}catch{return false;}
}
