import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';
import type { GenieModule } from '../server/wish.ts';

for(const automatic of [false,true]) test(automatic?'Automatic creator roadmap explicitly approves then pauses active work and hot updates':'Guided creator can plan without spending, interview, approve and hot update one stage',{timeout:270_000},async t=>{
  if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web first');
  let browser;
  try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  const previous=process.env.DATA_DIR, dir=await mkdtemp(path.join(tmpdir(),'pump-adaptive-ui-'));process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined,release=()=>{};
  const held=new Promise<void>(r=>release=r); let calls=0;
  t.after(async()=>{release();try{await browser.close();}finally{try{await server?.close();}finally{if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}}});
  const provider:GenieModule={genieMode:()=> 'api',async grantWish(o){
    const n=++calls;
    o.purse?.spend(.02);o.onEvent({type:'status',text:'Testing a fixture stage'});
    if(automatic&&n===1)await held; // give creator a real opportunity to pause an active automatic stage
    o.onEvent({type:'test',ok:true,errors:[]});
    return{code:o.code+'\n// harmless adaptive fixture stage '+n,summary:'Fixture stage validated by mock provider'};
  }};
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,
    proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},
    maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},loadGenie:async()=>provider,
    testCredits:true,requireLoginToWish:false,markup:1,wishers:[],writesPerMinute:5000,readsPerMinute:5000,dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100});
  async function call(p:string,body?:unknown,token?:string,method?:string){
    const response=await fetch(s.appOrigin+'/api/'+p,{method:method??(body===undefined?'GET':'POST'),
      headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},
      body:body===undefined?undefined:JSON.stringify(body)});
    const value=await response.json();assert.ok(response.ok,p+' '+JSON.stringify(value));return value;
  }
  const owner=await call('guest',{name:'Adaptive QA creator'});
  const ctx=await browser.newContext({viewport:{width:900,height:560},reducedMotion:'reduce'});
  await ctx.addInitScript(NO_POINTER_LOCK);
  await ctx.addInitScript(({origin,session})=>{if(location.origin===origin){localStorage.setItem('genie.session',JSON.stringify(session));localStorage.setItem('pump-engine.graphics-quality','low');}},{origin:s.appOrigin,session:{mode:'guest',token:owner.token,user:owner.user}});
  await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await ctx.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(25_000);
  let id:string;
  const token=owner.token;
  if(automatic){
    const project=await call('games',{title:'Automatic fixture',template:'blank'},token);
    id=project.id;
    await call('games/'+id+'/budget',{on:true,dayLimit:'2',jobLimit:'0.2'},token,'PUT');
    await call('games/'+id+'/budget/credits',{amount:'2',ref:'adaptive-test-credit'},token);
    await call('games/'+id+'/studio/brief',{version:1,vision:'A small exploration and collection game with a clear objective.',genre:'Adventure',coreLoop:'Collect items',controls:'Keyboard',artDirection:'Minimal',scope:'Two stages',constraints:'Keep progress'},token,'PUT');
    await page.goto(s.appOrigin+'/g/'+id+'?studio=adaptive');
  }else{
  await page.goto(s.appOrigin+'/create');
  await page.getByRole('heading',{name:'Creation method'}).waitFor();
  await page.locator('input[value=manual]').check();
  const revealIdea=page.getByRole('button',{name:'Save an idea for later'});if(await revealIdea.isVisible())await revealIdea.click();
  await page.getByLabel('Describe your game').fill('A small exploration and collection game with a clear objective.');
  await page.getByRole('button',{name:'Plan a build (no AI)'}).click();
  await page.waitForURL('**/g/*?studio=adaptive');
    id=new URL(page.url()).pathname.split('/').at(-1)!;
    assert.equal(calls,0,'creating a plan-first starter never calls Genie');
    console.info('[adaptive browser] plan-first creation');
    await call('games/'+id+'/budget',{on:true,dayLimit:'2',jobLimit:'0.2'},token,'PUT');
    await call('games/'+id+'/budget/credits',{amount:'2',ref:'adaptive-test-credit'},token);
  }
  const base='games/'+id;
  async function waitForRevision(n:number){try{await page.locator('iframe[data-game-frame="active"][data-revision="'+n+'"]').waitFor({state:'visible',timeout:60_000});}catch(e){console.info('[adaptive browser] frames',await page.locator('iframe[data-game-frame]').evaluateAll(fs=>fs.map(f=>({frame:f.getAttribute('data-game-frame'),rev:f.getAttribute('data-revision')}))));console.info('[adaptive browser] status',await page.locator('.studio-preview-status').innerText());console.info('[adaptive browser] stored', (await call('games/'+id,undefined,owner.token)).draft, 'errors',errors);throw e;}}
  const panel=page.getByRole('region',{name:'Adaptive Genie Studio'});
  const budget=panel.getByRole('region',{name:'Project budget'});
  await budget.getByRole('button',{name:'Refresh budget'}).click();
  await budget.getByText('$2',{exact:true}).first().waitFor();
  if(!automatic){
  const brief=panel.getByRole('region',{name:'Editable game brief'});
  await brief.getByRole('button',{name:'Grill Me',exact:true}).click();
  const question=brief.locator('.adaptive-question h4');await question.waitFor();const beforeQuestion=await question.innerText();
  await brief.locator('.adaptive-choices button').first().click();
  await page.waitForFunction(old=>document.querySelector('.adaptive-question h4')?.textContent!==old,beforeQuestion);
  await brief.getByRole('button',{name:'Save brief',exact:true}).click();
  await panel.getByText('Brief saved. No AI request was made.',{exact:true}).waitFor();
  const stored=await call(base+'/studio/brief',undefined,token);
  assert.match(stored.vision,/exploration and collection/);assert.ok(stored.genre);assert.equal(calls,0);console.info('[adaptive browser] saved brief');
  await panel.getByRole('checkbox',{name:/Suggest relevant Academy lessons/}).check();
  await panel.locator('.adaptive-mentor a').first().waitFor();
  assert.match(await panel.locator('.adaptive-mentor a').first().getAttribute('href')??'',/^\/docs\?lesson=/);
  }
  const roadmap=panel.getByRole('region',{name:'Build roadmap'});
  await roadmap.getByRole('button',{name:'Propose stages (free)',exact:true}).click();
  for(let i=0;i<3;i++)await roadmap.getByRole('button',{name:'Remove',exact:true}).last().click(); // two planned stages
  await roadmap.getByLabel('Stage 1 title').fill('Playable fixture first stage');
  if(!automatic){
  await roadmap.getByRole('button',{name:'Save unapproved roadmap',exact:true}).click();
  await roadmap.getByText('Unapproved proposal',{exact:true}).waitFor();
  assert.equal(calls,0);
  const approve=roadmap.getByRole('button',{name:'Approve guided roadmap',exact:true});
  assert.equal(await approve.isEnabled(),false,'explicit approval checkbox is mandatory');
  await roadmap.getByRole('checkbox',{name:/I approve this exact/}).check();
  await approve.click();
  await roadmap.getByRole('button',{name:'Approve & build stage 1',exact:true}).waitFor();
  assert.equal(calls,0,'guided approval alone spends nothing');console.info('[adaptive browser] approved guided, no spend');
  await roadmap.getByRole('button',{name:'Approve & build stage 1',exact:true}).click();
  await roadmap.getByText('Verified · v2',{exact:true}).waitFor({timeout:30_000});
  assert.equal(calls,1);
  await waitForRevision(2);console.info('[adaptive browser] guided stage applied hot');
  await roadmap.getByRole('button',{name:'Pause roadmap',exact:true}).click();
  await roadmap.getByText('Paused',{exact:true}).waitFor();
  await roadmap.getByRole('button',{name:'Resume guided roadmap',exact:true}).click();
  await roadmap.getByRole('button',{name:'Approve & build stage 2',exact:true}).waitFor();
  assert.equal(calls,1,'guided resume never starts stage 2');
  await roadmap.getByRole('button',{name:'Cancel roadmap',exact:true}).click();
  await roadmap.getByText('Cancelled',{exact:true}).waitFor();
  const current=await call(base,undefined,token);assert.equal(current.draft,2);assert.equal(current.live,null);assert.deepEqual(errors,[]);await ctx.close();return;
  }
  await roadmap.getByRole('radio',{name:/Automatic/}).check();
  const resume=roadmap.getByRole('checkbox',{name:/Opt in to resume approved work/});
  assert.equal(await resume.isChecked(),false,'next-day resumption defaults off');
  // Save the editable two-stage automatic proposal.
  await roadmap.getByRole('button',{name:'Save unapproved roadmap',exact:true}).click();
  await roadmap.getByRole('checkbox',{name:/I approve this exact/}).check();
  await roadmap.getByRole('button',{name:'Approve & start automatic build',exact:true}).click();
  try {await roadmap.getByRole('button',{name:'Pause after current stage',exact:true}).waitFor({timeout:45_000});}
  catch(e){console.info('[adaptive browser] automatic statuses',JSON.stringify((await call(base+'/studio/roadmap',undefined,token)).map((r:any)=>({state:r.status,reason:r.reason,base:r.base,autonomy:r.autonomy,next:r.next,stages:r.stages.map((s:any)=>({status:s.status,summary:s.summary}))}))),'calls',calls,'panel',await panel.innerText());throw e;}
  assert.equal(calls,1);console.info('[adaptive browser] automatic stage held');
  await roadmap.getByRole('button',{name:'Pause after current stage',exact:true}).click();
  release();
  await roadmap.getByText('Verified · v2',{exact:true}).waitFor({timeout:30_000});
  await roadmap.getByText('Paused',{exact:true}).waitFor();
  await waitForRevision(2);console.info('[adaptive browser] automatic stage paused hot');
  await page.waitForTimeout(650);
  assert.equal(calls,1,'pausing prevents subsequent automatic stage');
  const current=await call(base,undefined,token);assert.equal(current.draft,2);assert.equal(current.live,null);
  assert.deepEqual(errors,[]);
  await ctx.close();
});
