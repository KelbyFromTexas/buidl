import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';
import {NO_POINTER_LOCK} from '../genie/test-game.ts';
import {pick} from './studio-menu.ts';
import {TEST_REFINING} from '../web/src/run-status.ts';

test('Studio keeps active repairs professional while preserving work log and terminal failure',{timeout:120_000},async t=>{
 if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web app first');
 let browser;try{browser=await launchChrome();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
 const old=process.env.DATA_DIR, dir=await mkdtemp(path.join(tmpdir(),'pump-genie-retry-'));process.env.DATA_DIR=dir;
 let resume:()=>void=()=>{};const hold=new Promise<void>(r=>resume=r);
 let s:Awaited<ReturnType<typeof startServers>>|undefined;
 t.after(async()=>{resume();try{await browser.close();}finally{try{await s?.close()}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}}});
 const terminal='Could not validate this update. Previous version unchanged.';
 s=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},wishers:[],testCredits:true,
   loadGenie:async()=>({genieMode:()=> 'api',async grantWish(o){o.onEvent({type:'status',text:'Trying the game out...'});o.onEvent({type:'test',ok:false,errors:['fixture diagnostic: missing objective']});await hold;throw new Error(terminal);}})});
 async function api(route:string,body:unknown,token?:string){
   const r=await fetch(s!.appOrigin+'/api/'+route,{method:'POST',headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
   assert.equal(r.ok,true,await r.clone().text());return r.json();
 }
 const owner=await api('guest',{name:'QA Creator'}),game=await api('games',{title:'Repair fixture',template:'blank'},owner.token);
 const ctx=await browser.newContext({viewport:{width:1000,height:700},reducedMotion:'reduce'});await ctx.addInitScript(NO_POINTER_LOCK);
 await ctx.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:owner.token,user:owner.user}});
 await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 const page=await ctx.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(s.appOrigin+'/g/'+game.id);
 await page.getByLabel('Your wish').fill('Change the background color');
 await page.getByRole('button',{name:'Wish',exact:true}).click();
 const speech=page.frameLocator('iframe[data-game-frame="active"]').locator('#genie');
 const stage=page.locator('.wish-stage'); // the stage is told beside the wish box, not in her bubble
 await stage.filter({hasText:TEST_REFINING}).waitFor({timeout:20000});
 assert.doesNotMatch(await stage.innerText(),/broke|trying again|fixture diagnostic/i);
 assert.doesNotMatch(await speech.innerText(),/broke|trying again|fixture diagnostic/i);
 await pick(page,'Wishes');
 const log=page.getByRole('region',{name:'Your wishes'});
 const technical=log.locator('details.creator-technical'); // the raw log is one press away, never in the story itself
 assert.equal(await technical.evaluate(e=>(e as HTMLDetailsElement).open),false);
 await technical.locator('summary').first().click();await technical.locator('details summary').first().click();
 await technical.getByText(/fixture diagnostic: missing objective/).first().waitFor({timeout:15000});
 resume();await page.locator('.wish-trouble').filter({hasText:terminal}).waitFor({timeout:20000}); // the reason, whole, on the page
 const current=await fetch(s.appOrigin+'/api/games/'+game.id,{headers:{Authorization:'Bearer '+owner.token}}).then(r=>r.json());
 assert.equal(current.draft,1);assert.deepEqual(errors,[]);
 await ctx.close();
});
