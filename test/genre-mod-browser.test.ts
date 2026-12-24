import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {launchChrome} from '../genie/browser.ts';
import {testGame} from '../genie/test-game.ts';
import {startServers} from '../server/app.ts';

test('real game frame: compiled mod starter changes live score and HUD through actual input', {timeout:150_000},async t=>{
  const source=await readFile(new URL('../games-templates/mod-trail/game.js',import.meta.url),'utf8');
  let result;
  try{result=await testGame(source,{gameplay:true,viewport:{width:520,height:340},timeoutMs:75_000});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  assert.equal(result.ok,true,result.errors.join('\n'));
  assert.equal(result.gameplay?.contract,true);assert.ok(result.gameplay?.checks.some(c=>c.name==='Collect the first crystal'&&c.status==='passed'));
  assert.ok(result.screenshot?.length);
  const shots=process.env.PUMP_GENRE_SHOTS;if(shots){await mkdir(shots,{recursive:true});await writeFile(path.join(shots,'Crystal-Relay-live.png'),result.screenshot!);}
});
test('actual creator Docs lists all 240 mods, 12 genres, starter wishes and exact commands at desktop and phone sizes',{timeout:100_000},async t=>{
  if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build the web app first');
  let browser;
  try{browser=await launchChrome();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  const old=Object.fromEntries(['DATA_DIR','APP_ORIGIN','GAME_ORIGIN','TEMPLATES_DIR'].map(k=>[k,process.env[k]]));
  const dir=await mkdtemp(path.join(tmpdir(),'pump-mod-ui-'));
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{for(const[k,v]of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await rm(dir,{recursive:true,force:true});}}});
  process.env.DATA_DIR=dir;delete process.env.APP_ORIGIN;delete process.env.GAME_ORIGIN;delete process.env.TEMPLATES_DIR;
  server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,
    chain:{networks:[],sponsor:false},maker:{meshyKey:undefined,tripoKey:undefined,elevenKey:undefined,blender:null,paidPerDay:0,paidPerUser:0},wishers:[],
    loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No paid generation in tests');}})});
  const catalog=await fetch(server.appOrigin+'/api/genre-mods').then(r=>r.json());assert.equal(catalog.mods.length,240);assert.equal(Object.keys(catalog.recipes).length,12);
  const templates=await fetch(server.appOrigin+'/api/templates').then(r=>r.json());assert.ok(templates.some((g:any)=>g.name==='mod-trail'));
  for(const phone of [false,true]){
    const ctx=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1280,height:800},isMobile:phone,hasTouch:phone,reducedMotion:'reduce'});
    await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
    const page=await ctx.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(server.appOrigin+'/docs#genre-mods');
    const catalogUI=page.getByRole('region',{name:'Built-in genre mods'});
    await catalogUI.getByText('20 displayed · 240 available').waitFor();
    await catalogUI.getByLabel('Genre',{exact:true}).selectOption('cards');
    await catalogUI.getByRole('button',{name:'Select recommended genre starter'}).click();
    assert.match(await catalogUI.getByLabel('Starter wish').inputValue(),/cards.deck-builder/);
    await catalogUI.getByLabel('Search',{exact:true}).fill('deck-builder');
    await catalogUI.getByText('1 displayed · 240 available').waitFor();
    await catalogUI.getByText('Configuration & commands',{exact:true}).click();
    assert.match(await catalogUI.innerText(),/world\.mods\.install\("cards\.deck-builder"\)/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'no horizontal overflow');
    assert.deepEqual(errors,[]);
    const shots=process.env.PUMP_GENRE_SHOTS;if(shots){await mkdir(shots,{recursive:true});await page.locator('#genre-mods').evaluate(el=>el.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(shots,phone?'Genre-Library-phone.png':'Genre-Library-desktop.png')});}
    await ctx.close();
  }
});
