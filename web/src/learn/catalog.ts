import {designTrack} from './design.ts';
import {engineeringTrack} from './engineering.ts';
import {artTrack} from './art.ts';
import {worldTrack} from './world.ts';
import {playerTrack} from './player.ts';
import {productionTrack} from './production.ts';
import type {CollegeModule,Lesson,Level,Track} from './types.ts';
import {designCollege} from './design-college.ts';
import {engineeringCollege} from './engineering-college.ts';
import {artCollege} from './art-college.ts';
import {worldCollege} from './world-college.ts';
import {playerCollege} from './player-college.ts';
import {productionCollege} from './production-college.ts';
export const collegeModules:Record<string,CollegeModule>={...designCollege,...engineeringCollege,...artCollege,...worldCollege,...playerCollege,...productionCollege};
export const tracks:Track[]=[designTrack,engineeringTrack,artTrack,worldTrack,playerTrack,productionTrack].map(t=>({...t,lessons:t.lessons.map(l=>({...l,minutes:collegeModules[l.id]?60:l.minutes,college:collegeModules[l.id]}))}));
export const lessons=tracks.flatMap(track=>track.lessons.map(lesson=>({lesson,track})));
export const lessonIds=new Set(lessons.map(({lesson})=>lesson.id));
export const lookupLesson=(id:string|null)=>id?lessons.find(({lesson})=>lesson.id===id):undefined;
export const findLessons=(query:string,track:string,level:string)=>{
  const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0,8);
  return lessons.filter(({lesson,track:group})=>
    (track==='all'||track===group.id)&&(level==='all'||level===lesson.level)&&
    words.every(word=>[lesson.title,lesson.summary,group.title,...lesson.tags,...lesson.objectives,...lesson.sections.map(s=>s.title+' '+s.body),...(lesson.college?.units.map(u=>u.title+' '+u.body)??[]),lesson.college?.caseStudy.title??'',lesson.college?.lab.title??''].join(' ').toLowerCase().includes(word)));
};
export const levelLabel:Record<Level,string>={beginner:'Foundations',intermediate:'Applied craft',advanced:'Advanced practice'};
export const firstGamePath=tracks.map(track=>({track,lesson:track.lessons.find(l=>l.level==='beginner')??track.lessons[0]!}));
export function nextLesson(track:Track,lesson:Lesson){
  const i=track.lessons.findIndex(l=>l.id===lesson.id);return track.lessons[i+1];
}

// Deduplicated, searchable reading index, preserving each resource's lesson context.
export const resourceIndex=[...new Map(lessons.flatMap(({lesson})=>lesson.resources.map(r=>[r.url,{...r,trackIds:new Set<string>(),lessonIds:new Set<string>()}] as const))).values()];
const resourcesByUrl=new Map(resourceIndex.map(r=>[r.url,r]));
for(const {lesson,track} of lessons)for(const resource of lesson.resources){
  const r=resourcesByUrl.get(resource.url)!;r.trackIds.add(track.id);r.lessonIds.add(lesson.id);
}
export const totalMinutes=lessons.reduce((sum,{lesson})=>sum+lesson.minutes,0);
export function searchResources(query:string,track:string){
  const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0,8);
  return resourceIndex.filter(r=>(track==='all'||r.trackIds.has(track))&&words.every(word=>[r.title,r.why,r.url,...[...r.lessonIds].map(id=>lookupLesson(id)?.lesson.title??'')].join(' ').toLowerCase().includes(word)));
}
