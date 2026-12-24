import assert from 'node:assert/strict';
import {test} from 'node:test';
import {collegeModules,lessons,lessonIds,totalMinutes} from '../web/src/learn/catalog.ts';
import {readProgress,writeProgress,readCollegeProgress,writeCollegeProgress,readResume,writeResume,resetCollegeProgress,resetProgress} from '../web/src/learn/progress.ts';
import {collegeDraftKey,readCollegeDraft,clearCollegeDrafts} from '../web/src/learn/college-progress.ts';

const words=(s:string)=>s.trim().split(/\s+/).filter(Boolean).length;
test('every original lesson has a complete, substantial 60-minute college module',()=>{
 assert.equal(Object.keys(collegeModules).length,48);assert.equal(totalMinutes,2880);
 assert.deepEqual(new Set(Object.keys(collegeModules)),lessonIds);
 const units=new Set<string>(), questions=new Set<string>(), labs=new Set<string>();
 let wordsTotal=0;
 for(const {lesson} of lessons){
  const m=lesson.college;assert(m,lesson.id);assert.equal(lesson.minutes,60);
  assert.ok(words(m.opening)>=20,lesson.id+' opening');
  assert.equal(m.units.length,3);assert.equal(m.units.reduce((s,u)=>s+u.minutes,0),25);
  for(const u of m.units){
   assert.ok(u.minutes>0);assert.ok(words(u.body)>=160,lesson.id+' '+u.title+' words='+words(u.body));
   assert.ok(words(u.checkpoint)>=6&&words(u.answer)>=12,lesson.id+' retrieval');
   assert.ok(!units.has(u.body),'duplicate lecture unit');units.add(u.body);wordsTotal+=words(u.body);
  }
  assert.ok(words(m.caseStudy.scenario)>=18&&words(m.caseStudy.analysis)>=45&&words(m.caseStudy.takeaway)>=12,lesson.id+' case');
  assert.equal(m.lab.steps.length,5);assert.equal(m.lab.steps.reduce((s,x)=>s+x.minutes,0),15);
  assert.ok(m.lab.steps.every(x=>x.minutes>0&&words(x.task)>=7));assert.ok(words(m.lab.deliverable)>=8);
  assert.equal(m.lab.rubric.length,4);assert.ok(m.lab.rubric.every(r=>words(r.meets)>=6));
  assert.ok(!labs.has(m.lab.title+' '+m.lab.brief));labs.add(m.lab.title+' '+m.lab.brief);
  assert.equal(m.assessment.length,3);
  for(const q of m.assessment){
   assert.ok(!questions.has(q.question),'duplicate assessment');questions.add(q.question);
   assert.equal(new Set(q.options).size,4);assert.ok(q.options.every(x=>x.trim().length>0));
   assert.ok(Number.isInteger(q.answer)&&q.answer>=0&&q.answer<4);assert.ok(words(q.explanation)>=9);
  }
  assert.ok(words(m.reflection)>=10);
 }
 assert.ok(wordsTotal>=24_000,'genuine lecture depth '+wordsTotal);
});
test('college draft persistence rejects malformed values, isolates lessons and clears only selected drafts',()=>{
 const mem=new Map<string,string>();const storage={getItem:(k:string)=>mem.get(k)??null,removeItem:(k:string)=>{mem.delete(k)}};
 const a=lessons[0]!.lesson,b=lessons[1]!.lesson;
 mem.set(collegeDraftKey(a.id),JSON.stringify({version:1,steps:[0,1,1,99,-1,'2'],answers:[0,1,99],checked:[0,2,3],reflection:'x'.repeat(5000)}));
 mem.set(collegeDraftKey(b.id),JSON.stringify({version:1,steps:[2],answers:[],checked:[]}));
 const draft=readCollegeDraft(a.id,a.college!,storage);
 assert.deepEqual(draft.steps,[0,1]);assert.deepEqual(draft.answers,[0,1,null]);assert.deepEqual(draft.checked,[0,null,null]);assert.equal(draft.reflection.length,4000);
 assert(clearCollegeDrafts([a.id],storage));assert.deepEqual(readCollegeDraft(a.id,a.college!,storage).steps,[]);assert.deepEqual(readCollegeDraft(b.id,b.college!,storage).steps,[2]);
 mem.set(collegeDraftKey(a.id),'{invalid');assert.deepEqual(readCollegeDraft(a.id,a.college!,storage).answers,[null,null,null]);
});

test('legacy completion and college progress are independent, with a validated resume pointer',()=>{
 const mem=new Map<string,string>();const storage={getItem:(k:string)=>mem.get(k)??null,setItem:(k:string,v:string)=>{mem.set(k,v)},removeItem:(k:string)=>{mem.delete(k)}};
 const a=lessons[0]!.lesson.id,b=lessons[1]!.lesson.id;
 assert(writeProgress({version:1,complete:[a]},lessonIds,storage));assert.deepEqual(readCollegeProgress(lessonIds,storage).complete,[]);
 assert(writeCollegeProgress({version:1,complete:[b,'invalid',b]},lessonIds,storage));assert.deepEqual(readCollegeProgress(lessonIds,storage).complete,[b]);assert.deepEqual(readProgress(lessonIds,storage).complete,[a]);
 assert(!writeResume('invalid',lessonIds,storage));assert(writeResume(b,lessonIds,storage));assert.equal(readResume(lessonIds,storage),b);
 assert(resetCollegeProgress(storage));assert.deepEqual(readCollegeProgress(lessonIds,storage).complete,[]);assert.equal(readResume(lessonIds,storage),null);
 assert.deepEqual(readProgress(lessonIds,storage).complete,[a]);assert(resetProgress(storage));
});
