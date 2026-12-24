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
// College study is a new accomplishment. Preserve original lesson completions
// under their existing key; don't silently award the new 60-minute modules.
const COLLEGE_KEY='pump-engine-academy-college-progress-v1';
const RESUME_KEY='pump-engine-academy-resume-v1';
export const collegeProgressKey=COLLEGE_KEY;
export function readCollegeProgress(valid:Set<string>,storage?:StorageLike):Progress{
 try{const s=storage??localStorage;return checked(JSON.parse(s.getItem(COLLEGE_KEY)??'null'),valid)}catch{return empty()}
}
export function writeCollegeProgress(progress:Progress,valid:Set<string>,storage?:StorageLike):boolean{
 try{const s=storage??localStorage;s.setItem(COLLEGE_KEY,JSON.stringify(checked(progress,valid)));return true}catch{return false}
}
export function readResume(valid:Set<string>,storage?:StorageLike):string|null{
 try{const id=(storage??localStorage).getItem(RESUME_KEY);return id&&valid.has(id)?id:null}catch{return null}
}
export function writeResume(id:string,valid:Set<string>,storage?:StorageLike):boolean{
 if(!valid.has(id))return false;try{(storage??localStorage).setItem(RESUME_KEY,id);return true}catch{return false}
}
export function resetCollegeProgress(storage?:StorageLike):boolean{
 try{const s=storage??localStorage;s.removeItem(COLLEGE_KEY);s.removeItem(RESUME_KEY);return true}catch{return false}
}
