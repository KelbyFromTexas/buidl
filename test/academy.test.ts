import assert from 'node:assert/strict';
import {test} from 'node:test';
import {tracks,lessons,lessonIds,lookupLesson,findLessons,firstGamePath,nextLesson,resourceIndex,searchResources,totalMinutes} from '../web/src/learn/catalog.ts';
import {readProgress,writeProgress,resetProgress} from '../web/src/learn/progress.ts';

test('academy offers six distinct disciplines and 48 substantive, original lessons with verified-shaped resources',()=>{
 assert.equal(tracks.length,6);assert.equal(lessons.length,48);assert.equal(lessonIds.size,48);
 const tracksSeen=new Set<string>();
 for(const track of tracks){
   assert(!tracksSeen.has(track.id));tracksSeen.add(track.id);
   assert.equal(track.lessons.length,8);
   assert.equal(new Set(track.lessons.map(l=>l.level)).size,3);
   assert(track.description.length>50);assert(track.takeaway.length>50);
   for(const lesson of track.lessons){
     assert.match(lesson.id,new RegExp('^'+track.id+'-[a-z0-9-]+$'));
     assert.equal(lookupLesson(lesson.id)?.track,track);
     assert.ok(lesson.title.length>5&&lesson.summary.length>45);
     assert.ok(lesson.minutes>=10&&lesson.minutes<=100);
     assert.ok(lesson.objectives.length>=2);
     assert.ok(lesson.sections.length>=3);
     assert(lesson.sections.every(s=>s.title.length>4&&s.body.length>100));
     assert.ok(lesson.practice.steps.length>=3&&lesson.practice.doneWhen.length>=30);
     assert.equal(lesson.check.options.length,4);assert.equal(new Set(lesson.check.options).size,4);
     assert.ok(Number.isInteger(lesson.check.answer)&&lesson.check.answer>=0&&lesson.check.answer<4);
     assert.ok(lesson.check.explanation.length>=40);
     assert.ok(lesson.resources.length>=1&&lesson.resources.length<=3);
     for(const resource of lesson.resources){const url=new URL(resource.url);assert.equal(url.protocol,'https:');assert(!url.username&&!url.password);assert(resource.why.length>=15);}
     for(const p of lesson.prerequisites??[]){assert(lessonIds.has(p),lesson.id+' missing prerequisite '+p);assert.notEqual(p,lesson.id);}
   }
 }
 assert.ok(resourceIndex.length>=80);assert.equal(new Set(resourceIndex.map(r=>r.url)).size,resourceIndex.length);assert(totalMinutes>1200);assert.equal(firstGamePath.length,6);assert(firstGamePath.every(item=>item.lesson.level==='beginner'));
 assert.equal(nextLesson(tracks[0]!,tracks[0]!.lessons[0]!),tracks[0]!.lessons[1]);
});
test('search and filters operate over lessons, concepts and tracks; progress only restores valid IDs',()=>{
 assert.equal(findLessons('','all','all').length,48);
 for(const track of tracks)assert.equal(findLessons('',track.id,'all').length,8);
 const result=findLessons('collision','all','all');assert(result.length>0&&result.length<48);
 const beginner=findLessons('','all','beginner');assert(beginner.length>0&&beginner.every(x=>x.lesson.level==='beginner'));
 assert.equal(findLessons('nonexistentqueryxyz','all','all').length,0);
 assert.equal(searchResources('nonexistentqueryxyz','all').length,0);assert.ok(searchResources('',tracks[0]!.id).length>=8);
 const mem=new Map<string,string>();const storage={getItem:(k:string)=>mem.get(k)??null,setItem:(k:string,v:string)=>{mem.set(k,v)},removeItem:(k:string)=>{mem.delete(k)}};
 const id=lessons[0]!.lesson.id;
 assert.deepEqual(readProgress(lessonIds,storage),{version:1,complete:[]});
 assert(writeProgress({version:1,complete:[id,id,'invalid']},lessonIds,storage));
 assert.deepEqual(readProgress(lessonIds,storage),{version:1,complete:[id]});
 assert(resetProgress(storage));assert.equal(readProgress(lessonIds,storage).complete.length,0);
});
