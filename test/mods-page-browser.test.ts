import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';

test('production /packs: 240 built-ins in 12 official genre packs, community shelf and safe Create handoff desktop and mobile',{timeout:150000},async t=>{
 if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web app first');
 let browser;try{browser=await launchChrome();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
 const env=Object.fromEntries(['DATA_DIR','APP_ORIGIN','GAME_ORIGIN','TEMPLATES_DIR'].map(k=>[k,process.env[k]]));
 const dir=await mkdtemp(path.join(tmpdir(),'pump-mods-page-'));let server:Awaited<ReturnType<typeof startServers>>|undefined;
 t.after(async()=>{try{await browser.close()}finally{try{await server?.close()}finally{for(const[k,v]of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await rm(dir,{recursive:true,force:true});}}});
 process.env.DATA_DIR=dir;delete process.env.APP_ORIGIN;delete process.env.GAME_ORIGIN;delete process.env.TEMPLATES_DIR;
 server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:undefined,tripoKey:undefined,elevenKey:undefined,blender:null,paidPerDay:0,paidPerUser:0},wishers:[],loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No AI calls permitted');}})});
 const shots=process.env.PUMP_MODS_SHOTS;if(shots)await mkdir(shots,{recursive:true});
 for(const size of [{w:1280,h:800},{w:390,h:844},{w:320,h:740}]){
   const ctx=await browser.newContext({viewport:{width:size.w,height:size.h},isMobile:size.w<500,hasTouch:size.w<500,reducedMotion:'reduce'});
   await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
   const page=await ctx.newPage(),errors:string[]=[],writes:string[]=[];
   page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/api\/(games|.*wish)/.test(new URL(r.url()).pathname))writes.push(r.url());});
   await page.goto(server.appOrigin+'/create');await page.getByRole('button',{name:'Save an idea for later'}).click();
   await page.getByLabel('Describe your game').fill('Keep my private idea.');
   await page.getByRole('navigation',{name:'Main'}).getByRole('link',{name:'Packs',exact:true}).click();
   await page.waitForURL('**/packs');
   await page.getByRole('heading',{name:'Packs',exact:true}).waitFor();
   const catalog=page.getByRole('region',{name:'Built-in genre mods'});
   await catalog.getByText('1–24 of 240 · 240 available').waitFor();
   await page.getByRole('heading',{name:'Community packs',exact:true}).waitFor();
   await page.getByLabel('Search packs',{exact:true}).waitFor();
   const shelf=catalog.getByLabel('Official genre packs');
   assert.equal(await shelf.getByRole('button').count(),12);
   if(size.w===1280){
     for(const button of await shelf.getByRole('button').all()){
       assert.match(await button.innerText(),/20 mods · Built-in/);
       await button.click();
       await catalog.getByText('20 displayed · 240 available').waitFor();
       assert.equal(await catalog.locator('.genre-mods-card').count(),20);
     }
     await catalog.getByLabel('Genre',{exact:true}).selectOption('all');
     await catalog.getByText('1–24 of 240 · 240 available').waitFor();
   }
   assert.equal(await catalog.locator('.genre-mods-card').count(),24);
   if(shots)await page.screenshot({path:path.join(shots,'mods-'+size.w+'.png')});
   await catalog.getByRole('button',{name:'Next',exact:true}).click();await catalog.getByText('25–48 of 240 · 240 available').waitFor();
   await catalog.getByLabel('Genre',{exact:true}).selectOption('cards');await catalog.getByText('20 displayed · 240 available').waitFor();
   await catalog.getByRole('button',{name:'Select recommended genre starter'}).click();assert.match(await catalog.getByLabel('Starter wish').inputValue(),/cards.deck-builder/);
   await catalog.getByLabel('Search built-in mods',{exact:true}).fill('deck-builder');await catalog.getByText('1 displayed · 240 available').waitFor();
   await catalog.getByText('Configuration & commands',{exact:true}).click();assert.match(await catalog.innerText(),/world\.mods\.install\("cards\.deck-builder"\)/);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'Packs overflows '+size.w);
   await catalog.getByRole('link',{name:'Use in new game'}).click();
   await page.waitForURL('**/create?mods=*');
   await page.getByRole('button',{name:'Add selected mods to my idea'}).waitFor();
   assert.equal(await page.getByLabel('Describe your game').inputValue(),'Keep my private idea.');
   await page.getByRole('button',{name:'Add selected mods to my idea'}).click();
   assert.match(await page.getByLabel('Describe your game').inputValue(),/^Keep my private idea\.\n\nUse these built-in gameplay mods/);
   assert.match(await page.getByLabel('Describe your game').inputValue(),/cards.deck-builder/);
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
   await ctx.close();
 }
});
