import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { note } from '../genie/metrics.ts';

const built = existsSync(path.join(import.meta.dirname, '../web/dist/index.html'));
test('sitewide brand: real application routes, account/invite/keys, docs and reflow', { timeout: 180_000 }, async t => {
  if (!built) return t.skip('Build the production web app first.');
  let browser: Browser;
  try { browser = await launchChrome({args:['--mute-audio']}); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('A Chrome-compatible browser is required.'); }
  let dir: string | undefined;
  let server: Awaited<ReturnType<typeof startServers>> | undefined;
  const old = Object.fromEntries(['DATA_DIR','APP_ORIGIN','GAME_ORIGIN','TEMPLATES_DIR','GENIE_METRICS','COLLECT_FEES_MINUTES'].map(k => [k,process.env[k]]));
  t.after(async()=>{
    try { await browser.close(); } finally { try { await server?.close(); } finally {
      for(const [k,v] of Object.entries(old)) { if(v===undefined) delete process.env[k]; else process.env[k]=v; }
      if(dir) await rm(dir,{recursive:true,force:true});
    }}
  });
  dir = await mkdtemp(path.join(tmpdir(),'buidl-sitewide-'));
  process.env.DATA_DIR=dir; process.env.GENIE_METRICS='1'; process.env.COLLECT_FEES_MINUTES='10';
  delete process.env.APP_ORIGIN; delete process.env.GAME_ORIGIN; delete process.env.TEMPLATES_DIR;
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:undefined,tripoKey:undefined,elevenKey:undefined,blender:null,paidPerDay:0,paidPerUser:0},wishers:[],loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No paid provider calls in sitewide test');}})});
  const call=async(route:string,method='GET',body?:unknown,token?:string)=>{
    const r=await fetch(s.appOrigin+'/api/'+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const j=await r.json();assert.ok(r.ok,JSON.stringify(j));return j;
  };
  const guest=await call('guest','POST',{name:'Local BUIDL creator'});
  const project=await call('games','POST',{title:'Visual QA world',template:'blank'},guest.token);
  // Use only disposable data. Never click Make a key or consume an invite in this visual check.
  await call(`games/${project.id}/publish`,'POST',{version:project.draft},guest.token);
  const assets=process.env.BUIDL_SITEWIDE_ARTIFACT_DIR;
  if(assets)await mkdir(assets,{recursive:true});
  const errors:string[]=[],external:string[]=[],writes:string[]=[];
  const context=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,reducedMotion:'reduce'});
  await context.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin===s.appOrigin||u.origin===s.gameOrigin)return r.continue();
    external.push(u.origin+u.pathname);return r.abort();
  });
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text()+' @ '+m.location().url+' (route '+page.url()+')')});
  page.on('response',r=>{if(r.status()>=400)console.info('[sitewide HTTP]',r.status(),new URL(r.url()).pathname,'route',new URL(page.url()).pathname)});
  page.on('request',r=>{const u=new URL(r.url());if(u.origin===s.appOrigin&&u.pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method()+' '+u.pathname)});
  async function fits(p:Page,label:string,width:number) {
    const d=await p.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
    assert.ok(Math.abs(d.client-width)<=2,`${label}: wrong viewport ${JSON.stringify(d)}`);
    assert.ok(d.scroll<=d.client+2,`${label}: horizontal overflow ${JSON.stringify(d)}`);
    assert.equal(await p.locator('header.shell.landing-shell').isVisible(),true,`${label}: brand header missing`);
    assert.equal(await p.locator('#root > main:visible').count(),1);
    assert.equal(await p.locator('header.shell nav[aria-label="Main"] a').count(),6);
  }
  const ready=async(p:Page,href:string,heading:string)=>{
    await p.goto(s.appOrigin+href);
    await p.getByRole('heading',{name:heading,exact:true,level:1}).waitFor();
    await p.evaluate(()=>document.fonts.ready);
  };
  const shot=async(p:Page,name:string)=>{if(assets)await p.screenshot({path:path.join(assets,name+'.png'),animations:'disabled'});};
  try{
    // Guest entry remains navigable and a sign-in form does not open itself.
    await page.goto(s.appOrigin+'/me');
    await page.locator('main').getByRole('button',{name:'Sign in',exact:true}).waitFor();
    await fits(page,'signed out profile',1280);
    await shot(page,'desktop-profile-signed-out');
    await page.goto(s.appOrigin+'/tools');
    await page.getByRole('heading',{name:'Outside tools',exact:true,level:1}).waitFor();
    await fits(page,'signed out tools',1280);
    assert.equal(await page.getByRole('dialog').count(),0);
    await page.evaluate(session=>localStorage.setItem('genie.session',JSON.stringify(session)),{mode:'guest',token:guest.token,user:guest.user});
    const routes=[
      {href:'/',heading:null,name:'discover'},
      {href:'/create',heading:null,name:'create'},
      {href:'/games',heading:'Projects',name:'projects'},
      {href:'/packs',heading:'Packs',name:'marketplace'},
      {href:'/docs',heading:'Learn to make games.',name:'academy'},
      {href:'/docs?view=reference',heading:'How BUIDL works',name:'docs'},
      {href:'/tools',heading:'Outside tools',name:'tools'},
      {href:'/dev',heading:'Genie numbers',name:'dev'},
      {href:'/me',heading:guest.user.name,name:'profile'},
      {href:`/join/${project.id}#test-invite-not-used`,heading:'Build this game together',name:'join'},
      {href:'/no-such-world',heading:'Uncharted territory.',name:'not-found'}
    ];
    for(const [width,height,label] of [[1280,800,'desktop'],[390,844,'phone'],[320,640,'compact']] as const){
      await page.setViewportSize({width,height});
      for(const route of routes){
        if(route.heading===null){await page.goto(s.appOrigin+route.href);await page.locator(route.href==='/'?'main.discover h1':'main.create h1').waitFor();}
        else await ready(page,route.href,route.heading);
        await fits(page,`${label} ${route.name}`,width);
        if(route.name==='dev')await page.getByRole('heading',{name:'No measured routes yet'}).waitFor();
        if(route.name==='projects')await page.getByRole('heading',{name:project.title,exact:true}).first().waitFor();
        if(route.name==='marketplace')await page.getByRole('heading',{name:'Community packs',exact:true}).waitFor();
        if(label!=='compact')await shot(page,`${label}-${route.name}`);
        if(route.name==='tools')assert.ok(await page.getByLabel('What the key is for').isVisible(),'key setup control missing');
        if(route.name==='join')assert.ok(await page.getByRole('button',{name:`Join as ${guest.user.name}`}).isVisible(),'invite action missing');
        if(route.name==='profile')assert.equal(await page.locator('header .who').getAttribute('aria-current'),'page');
        if(route.name==='docs'){
          const link=page.locator('main.docs a[href="#studio"]').first();
          if(await link.count()){
            if(!await link.isVisible()) await page.locator('main.docs details summary').first().click();
            await link.click();await page.waitForURL(/#studio$/);assert.ok(await page.locator('#studio').isVisible());
          }
        }
        if(route.name==='not-found')assert.equal(await page.getByRole('link',{name:'Back home',exact:true}).getAttribute('href'),'/');
      }
    }
    // Small laptops and tablets: one row, no higher than on the desktop, with a search button that works.
    const long=await call('guest','POST',{name:'Bartholomew Longname'});
    const header=page.locator('header.shell.landing-shell');
    for(const session of [null,{mode:'guest',token:long.token,user:long.user}]){
      const who=session?'signed in':'signed out';
      await page.setViewportSize({width:1280,height:800});
      await page.evaluate(v=>v?localStorage.setItem('genie.session',JSON.stringify(v)):localStorage.removeItem('genie.session'),session);
      await ready(page,'/docs?view=reference','How BUIDL works');
      const desktop=(await header.boundingBox())!.height;
      for(const width of [768,820,900,1024,1100,1240]){
        await page.setViewportSize({width,height:800});
        for(const [href,heading] of [['/docs?view=reference','How BUIDL works'],['/packs','Packs']] as const){
          await ready(page,href,heading);
          const label=`${who} ${href} at ${width}`;
          await fits(page,label,width);
          const row=await header.evaluate(el=>({height:el.getBoundingClientRect().height,middles:[...el.querySelectorAll(':scope > :not(.spacer), nav a')].map(c=>{const r=c.getBoundingClientRect();return r.y+r.height/2;})}));
          assert.ok(Math.max(...row.middles)-Math.min(...row.middles)<=4,`${label}: more than one row ${JSON.stringify(row)}`);
          assert.ok(row.height<=desktop,`${label}: header ${row.height}px, desktop ${desktop}px`);
          assert.ok(await page.locator('header nav a[aria-current]').evaluate(a=>{const l=a.getBoundingClientRect(),n=a.parentElement!.getBoundingClientRect();return l.left>=n.left-1&&l.right<=n.right+1;}),`${label}: the current link is out of view`);
        }
        const finder=header.getByRole('button',{name:'Find anything'});
        const box=(await finder.boundingBox())!;
        assert.ok(box.width>=40&&box.height>=40&&box.width<=48,`${who} at ${width}: not a square button ${JSON.stringify(box)}`);
        assert.ok(await finder.locator('svg').isVisible(),`${who} at ${width}: no magnifier`);
        await finder.click();await page.getByRole('dialog',{name:'Command palette'}).waitFor();
        await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});
        await page.keyboard.press('Control+k');await page.getByRole('dialog',{name:'Command palette'}).waitFor();
        await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});
      }
      // a phone keeps its two rows and the word
      await page.setViewportSize({width:390,height:844});
      assert.equal(await header.locator('.finder-icon').isVisible(),false);
    }
    await page.evaluate(session=>localStorage.setItem('genie.session',JSON.stringify(session)),{mode:'guest',token:guest.token,user:guest.user});
    await note({at:Date.now(),route:'fixture',ok:true,total:1250,classify:100,context:100,model:850,test:200,usage:{input:100,output:20,cacheRead:0},cost:0});
    await page.setViewportSize({width:390,height:844});
    await ready(page,'/dev','Genie numbers');
    await page.getByRole('table',{name:'fixture timing percentiles'}).waitFor();
    await fits(page,'phone measured route',390);
    assert.equal(await page.getByRole('table',{name:'fixture timing percentiles'}).locator('tbody tr').count(),5);
    await shot(page,'phone-dev-with-fixture');
    assert.deepEqual(writes,[],'visiting routes must not write account/game data or start wishes');
    assert.deepEqual(external,[],'unexpected external requests');
    assert.deepEqual(errors,[],'console or browser errors');
    t.diagnostic('Verified home, create, projects, marketplace, docs, outside tools, enabled metrics, profile, builder join and not-found across 1280, 390 and 320 CSS pixel widths.');
  }finally{await context.close();}
});
