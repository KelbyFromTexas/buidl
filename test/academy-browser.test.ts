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
  await page.locator('.academy-lesson-card').filter({hasText:chosen.title}).click();
  await page.waitForURL('**/docs?lesson=*');await page.getByRole('heading',{name:chosen.title,exact:true}).waitFor();
  await page.getByRole('heading',{name:'What you will learn',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Mark lesson complete'}).isEnabled(),false);
  const choices=page.locator('.academy-quiz input');await choices.nth((chosen.check.answer+1)%4).check();await page.getByRole('button',{name:'Check answer'}).click();
  await page.getByText('Not quite. Try again.',{exact:true}).waitFor();
  await choices.nth(chosen.check.answer).check();await page.getByRole('button',{name:'Check answer'}).click();await page.getByText('Correct.',{exact:true}).waitFor();
  for(const step of await page.locator('.academy-checklist input').all())await step.check();
  await page.getByRole('button',{name:'Mark lesson complete'}).click();
  await page.getByRole('button',{name:'Completed ✓',exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'lesson overflow '+w);
  if(shots)await page.screenshot({path:path.join(shots,'Lesson-'+w+'.png'),fullPage:false});
  await page.reload();await page.getByRole('button',{name:'Completed ✓',exact:true}).waitFor();
  await page.getByRole('navigation',{name:'Learning and documentation'}).getByRole('link',{name:'Learning library'}).click();
  assert.match(await page.getByLabel('Lessons completed').getAttribute('value')??'',/^1$/);
  await page.getByLabel('Search lessons').fill('nonexistentqueryxyz');await page.getByRole('heading',{name:'No lessons match'}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'catalog overflow '+w);
  await page.getByRole('navigation',{name:'Learning and documentation'}).getByRole('link',{name:'Engine reference'}).click();
  await page.getByRole('heading',{name:'How BUIDL works',exact:true}).waitFor();
  await page.goto(server.appOrigin+'/docs#genre-mods');await page.getByRole('region',{name:'Built-in genre mods'}).waitFor();
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  await context.close();
 }
});
