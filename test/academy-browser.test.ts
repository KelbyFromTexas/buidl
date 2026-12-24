import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';
import {lessons,tracks,resourceIndex} from '../web/src/learn/catalog.ts';

test('production learning library teaches, checks knowledge, persists completion and retains reference links on desktop and phone',{timeout:120_000},async t=>{
 if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web app first');
 let browser;try{browser=await launchChrome()}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
 const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-academy-'));process.env.DATA_DIR=dir;
 let server:Awaited<ReturnType<typeof startServers>>|undefined;
 t.after(async()=>{try{await browser.close()}finally{try{await server?.close()}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}}});
 server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},wishers:[],loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No model calls permitted')}})});
 const shots=process.env.PUMP_ACADEMY_SHOTS;if(shots)await mkdir(shots,{recursive:true});
 for(const w of [1280,390,320]){
  const context=await browser.newContext({viewport:{width:w,height:w<500?850:850},isMobile:w<500,hasTouch:w<500,reducedMotion:'reduce'});
  await context.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await context.newPage(),errors:string[]=[],writes:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST')writes.push(r.url())});
  await page.goto(server.appOrigin+'/docs');await page.getByRole('heading',{name:'Learn to make games.',exact:true}).waitFor();
  assert.equal(await page.locator('.academy-track').count(),6);
  await page.getByText('48 lessons found · page 1 of 4',{exact:true}).waitFor();
  await page.getByText(resourceIndex.length+' resources found',{exact:true}).waitFor();
  await page.getByLabel('Search resources',{exact:true}).fill('nonexistentqueryxyz');await page.getByRole('heading',{name:'No matching resources'}).waitFor();await page.getByLabel('Search resources',{exact:true}).fill('');
  if(shots)await page.screenshot({path:path.join(shots,'Academy-'+w+'.png'),fullPage:false});
  await page.getByLabel('Discipline',{exact:true}).selectOption(tracks[0]!.id);await page.getByText('8 lessons found',{exact:true}).waitFor();
  await page.getByLabel('Level',{exact:true}).selectOption('beginner');
  assert.equal(await page.locator('.academy-lesson-card').count(),tracks[0]!.lessons.filter(l=>l.level==='beginner').length);
  const chosen=lessons[0]!.lesson;
  if(w===1280){
    await page.evaluate(id=>localStorage.setItem('pump-engine-academy-progress-v1',JSON.stringify({version:1,complete:[id]})),chosen.id);
    await page.reload();
    await page.getByText('1 earlier foundations lesson retained.',{exact:false}).waitFor();
    assert.equal(await page.getByLabel('Lessons completed').getAttribute('value'),'0');
    await page.getByLabel('Discipline',{exact:true}).selectOption(tracks[0]!.id);
  }
  await page.locator('.academy-lesson-card').filter({hasText:chosen.title}).click();
  await page.waitForURL('**/docs?lesson=*');await page.getByRole('heading',{name:chosen.title,exact:true}).waitFor();
  await page.getByRole('heading',{name:'What you will learn',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Mark lesson complete'}).isEnabled(),false);
  await page.getByRole('heading',{name:'Your study plan',exact:true}).waitFor();
  assert.equal(await page.locator('.college-agenda li').count(),7);
  await page.locator('.college-agenda a').filter({hasText:'Applied lab'}).click();
  assert.match(page.url(),/#college-lab$/);
  assert.equal(await page.locator('#college-lab').count(),1);
  assert.ok(chosen.college);
  await page.locator('.college-recap > summary').click();
  const choices=page.locator('.college-recap .academy-quiz input');await choices.nth((chosen.check.answer+1)%4).check();await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByText('Not quite. Try again.',{exact:true}).waitFor();
  await choices.nth(chosen.check.answer).check();await page.getByRole('button',{name:'Check answer'}).click();await page.getByText('Correct.',{exact:true}).waitFor();
  for(const step of await page.locator('.college-recap .academy-checklist input').all())await step.check();
  assert.equal(await page.getByRole('button',{name:'Mark lesson complete'}).isEnabled(),false,'optional foundation work does not complete college module');
  const lab=page.locator('.college-lab-checklist input');
  await lab.nth(0).check();
  await page.locator('.college-reflection textarea').fill('A local-only reflection.');
  if(w===1280){const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download lab worksheet (.md)'}).click()]);assert.equal(download.suggestedFilename(),chosen.id+'-lab.md');}
  await page.reload();
  await page.getByRole('heading',{name:'Your study plan'}).waitFor();
  assert.equal(await lab.nth(0).isChecked(),true);
  assert.equal(await page.locator('.college-reflection textarea').inputValue(),'A local-only reflection.');
  for(const step of await lab.all())await step.check();
  const quizzes=page.locator('.college-quiz');
  await quizzes.nth(0).locator('input').nth((chosen.college.assessment[0]!.answer+1)%4).check();
  await page.getByRole('button',{name:'Check assessment 1',exact:true}).click();
  await page.getByText('Reconsider',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Mark lesson complete'}).isEnabled(),false);
  for(const [i,q] of chosen.college.assessment.entries()){
    await quizzes.nth(i).locator('input').nth(q.answer).check();
    await page.getByRole('button',{name:'Check assessment '+(i+1),exact:true}).click();
  }
  await page.getByText('Assessment: 3/3',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Mark lesson complete'}).click();
  await page.getByRole('button',{name:'Completed ✓',exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'lesson overflow '+w);
  if(shots)await page.screenshot({path:path.join(shots,'Lesson-'+w+'.png'),fullPage:false});
  await page.reload();await page.getByRole('button',{name:'Completed ✓',exact:true}).waitFor();
  await page.getByRole('navigation',{name:'Learning and documentation'}).getByRole('link',{name:'Learning library'}).click();
  assert.match(await page.getByLabel('Lessons completed').getAttribute('value')??'',/^1$/);
  if(w===1280){
    page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Reset progress and study drafts'}).click();
    await page.getByText('Academy progress and study drafts reset.',{exact:true}).waitFor();assert.equal(await page.getByLabel('Lessons completed').getAttribute('value'),'0');
    await page.goto(server.appOrigin+'/docs?lesson='+chosen.id);await page.getByRole('heading',{name:'Your study plan'}).waitFor();assert.equal(await page.locator('.college-lab-checklist input').first().isChecked(),false);assert.equal(await page.locator('.college-reflection textarea').inputValue(),'');assert.equal(await page.getByRole('button',{name:'Mark lesson complete'}).isEnabled(),false);
    await page.getByRole('navigation',{name:'Learning and documentation'}).getByRole('link',{name:'Learning library'}).click();
    for(const track of tracks){const sample=track.lessons.at(-1)!;await page.goto(server.appOrigin+'/docs?lesson='+sample.id);await page.getByRole('heading',{name:sample.title,exact:true}).waitFor();assert.equal(await page.locator('.college-quiz').count(),3);assert.equal(await page.locator('.college-lab-checklist input').count(),5);}
    await page.getByRole('navigation',{name:'Learning and documentation'}).getByRole('link',{name:'Learning library'}).click();
    await page.getByRole('link',{name:'Continue learning',exact:false}).click();
    assert.match(page.url(),new RegExp(encodeURIComponent(tracks.at(-1)!.lessons.at(-1)!.id)));
    await page.getByRole('navigation',{name:'Learning and documentation'}).getByRole('link',{name:'Learning library'}).click();
  }
  await page.getByLabel('Search lessons').fill('nonexistentqueryxyz');await page.getByRole('heading',{name:'No lessons match'}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'catalog overflow '+w);
  await page.getByRole('navigation',{name:'Learning and documentation'}).getByRole('link',{name:'Engine reference'}).click();
  await page.getByRole('heading',{name:'How BUIDL works',exact:true}).waitFor();
  await page.goto(server.appOrigin+'/docs#genre-mods');await page.getByRole('region',{name:'Built-in genre mods'}).waitFor();
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  await context.close();
 }
});
