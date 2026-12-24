import type {CollegeModule} from './types.ts';
export type Draft={version:1;steps:number[];answers:(number|null)[];checked:(number|null)[];reflection:string};
export const collegeDraftKey=(id:string)=>'pump.academy.college.v1.'+id;
const safeIndex=(value:unknown,max:number)=>Number.isInteger(value)&&typeof value==='number'&&value>=0&&value<max;
export function emptyCollegeDraft(module:CollegeModule):Draft{return {version:1,steps:[],answers:module.assessment.map(()=>null),checked:module.assessment.map(()=>null),reflection:''}}
export function readCollegeDraft(id:string,module:CollegeModule,storage?:Pick<Storage,'getItem'>):Draft{
  const base=emptyCollegeDraft(module);
  try{
    const raw=JSON.parse((storage??localStorage).getItem(collegeDraftKey(id))??'null');
    if(raw?.version!==1)return base;
    const steps=Array.isArray(raw.steps)?[...new Set<number>(raw.steps.filter((i:unknown)=>safeIndex(i,module.lab.steps.length)))]:[];
    const rawAnswers=Array.isArray(raw.answers)?raw.answers:[],rawChecked=Array.isArray(raw.checked)?raw.checked:[];
    const answers=base.answers.map((_,i)=>safeIndex(rawAnswers[i],4)?rawAnswers[i] as number:null);
    const checked=base.checked.map((_,i)=>safeIndex(rawChecked[i],4)&&rawChecked[i]===answers[i]?rawChecked[i] as number:null);
    const reflection=typeof raw.reflection==='string'?raw.reflection.slice(0,4000):'';
    return {version:1,steps,answers,checked,reflection};
  }catch{return base}
}
export function clearCollegeDrafts(ids:Iterable<string>,storage?:Pick<Storage,'removeItem'>){
  try{for(const id of ids)(storage??localStorage).removeItem(collegeDraftKey(id));return true}catch{return false}
}
