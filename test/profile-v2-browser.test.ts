import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser, Page } from 'playwright-core';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { defaultProfileCustomization } from '../sdk/profile-customization.ts';

test('profile V2: real private and public routes, avatar persistence, visibility gates and responsive sections',{timeout:100_000},async t=>{
  if(!existsSync(path.join(import.meta.dirname,'../web/dist/index.html')))return t.skip('Build the production web app first.');
  let browser:Browser;
  try{browser=await launchChrome({args:['--mute-audio']});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser required.');}
  const old=process.env.DATA_DIR;
  const dir=await mkdtemp(path.join(tmpdir(),'pump-profile-v2-browser-'));
  process.env.DATA_DIR=dir;
  let s:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await s?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}}});
  s=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},testCredits:false,loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('Paid calls forbidden in profile browser test');}}),maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null}});
  const origin=s.appOrigin;
  const call=async(route:string,method='GET',body?:unknown,token?:string)=>{
    const r=await fetch(origin+'/api/'+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const j=await r.json();assert.ok(r.ok,JSON.stringify(j));return j;
  };
  const owner=await call('guest','POST',{name:'Local explorer'}),friend=await call('guest','POST',{name:'Local friend'});
  const game=await call('games','POST',{title:'Public browser world',template:'blank'},owner.token);
  await call('games/'+game.id+'/publish','POST',{version:game.draft},owner.token);
  await call('games','POST',{title:'Secret private browser world',template:'blank'},owner.token);
  const publicPrefs={public:true,discoverable:true,achievements:true,allowContact:true};
  await call('social/profiles/me','PUT',publicPrefs,owner.token);
  await call('social/profiles/me/customization','PUT',{...defaultProfileCustomization(),tagline:'Explorer of tiny worlds',showGames:true,showTeams:true},owner.token);
  await call('me','GET',undefined,friend.token);
  const ctx=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  const errors:string[]=[],external:string[]=[],requests:string[]=[];
  await ctx.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin||url.origin===s!.gameOrigin)return route.continue();
    external.push(url.origin+url.pathname);return route.abort();
  });
  const page=await ctx.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))errors.push(m.text());});
  page.on('request',r=>{const url=new URL(r.url());if(url.origin===origin&&url.pathname.startsWith('/api/social/profiles/player'))requests.push(url.pathname+url.search);});
  const fit=async(p:Page,w:number)=>{
    const size=await p.evaluate(()=>{
      const width=document.documentElement.clientWidth,wide=document.documentElement.scrollWidth;
      const overflow=wide>width+2?[...document.querySelectorAll('body *')].map(e=>({tag:e.tagName,className:e.getAttribute('class'),right:Math.round(e.getBoundingClientRect().right),width:Math.round(e.getBoundingClientRect().width)})).filter(e=>e.right>width+2).slice(-20):[];
      return {width,wide,overflow};
    });
    assert.equal(size.width,w);assert.ok(size.wide<=size.width+2,JSON.stringify(size));
  };
  const artifacts=process.env.PUMP_PROFILE_ARTIFACT_DIR;
  if(artifacts)await mkdir(artifacts,{recursive:true});
  const screenshot=async(name:string)=>{if(artifacts)await page.screenshot({path:path.join(artifacts,name+'.png'),fullPage:true,animations:'disabled'});};
  await page.goto(origin+'/me');
  await page.locator('main').getByRole('button',{name:'Sign in',exact:true}).waitFor();
  await page.evaluate(data=>localStorage.setItem('genie.session',JSON.stringify(data)),{mode:'guest',user:owner.user,token:owner.token});
  await page.reload();
  await page.getByRole('heading',{name:owner.user.name,level:1}).waitFor();
  const sections=page.getByRole('navigation',{name:'Profile sections',exact:true});
  for(const [name,id] of [['Identity','identity'],['Character','character'],['Games','worlds'],['Awards','awards'],['Teams','teams'],['Friends','friends'],['Account','access']]){
    assert.equal(await sections.getByRole('link',{name,exact:true}).getAttribute('href'),'#profile-'+id);
    await page.locator('#profile-'+id).waitFor();
  }
  const character=page.locator('#profile-character');
  await character.getByRole('button',{name:'Explorer',exact:true}).click();
  await character.getByLabel('Custom shirt color').fill('#26749b');
  assert.deepEqual((await call('me','GET',undefined,owner.token)).avatar,{},'preview must not write until saved');
  await character.getByRole('button',{name:'Save character'}).click();
  await page.getByRole('status').filter({hasText:'Character saved.'}).waitFor();
  assert.equal((await call('me','GET',undefined,owner.token)).avatar.color,0x26749b);
  await page.reload();
  await character.getByLabel('Custom shirt color').waitFor();
  assert.equal(await character.getByLabel('Custom shirt color').inputValue(),'#26749b');
  await character.getByRole('button',{name:'Reset to default'}).click();
  await character.getByRole('button',{name:'Discard changes'}).click();
  assert.equal(await character.getByLabel('Custom shirt color').inputValue(),'#26749b');
  await character.getByRole('button',{name:'Reset to default'}).click();
  await character.getByRole('button',{name:'Save character'}).click();
  await page.getByRole('status').filter({hasText:'Character saved.'}).waitFor();
  assert.deepEqual((await call('me','GET',undefined,owner.token)).avatar,{});
  await page.getByRole('heading',{name:'Creator teams',exact:true}).waitFor();
  await page.locator('#profile-teams').getByText('Secret private browser world',{exact:true}).waitFor();
  await page.locator('#profile-friends').getByRole('heading',{name:'Friends',exact:true}).waitFor();
  await fit(page,1280);await screenshot('private-desktop');
  for(const width of [390,320]){await page.setViewportSize({width,height:844});await fit(page,width);if(width===390)await screenshot('private-phone');}
  // Switch to a different signed-in account before viewing the verified public profile.
  await page.evaluate(data=>localStorage.setItem('genie.session',JSON.stringify(data)),{mode:'guest',user:friend.user,token:friend.token});
  await page.setViewportSize({width:1280,height:800});
  await page.goto(origin+'/players?code='+encodeURIComponent(owner.user.id));
  await page.locator('.sp-player-feature').getByRole('heading',{name:owner.user.name}).waitFor();
  await page.locator('#sp-public-identity').getByText('Explorer of tiny worlds',{exact:true}).waitFor();
  await page.locator('#sp-public-teams').getByText('Public browser world',{exact:true}).waitFor();
  await page.locator('#sp-public-games').getByText('Public browser world',{exact:true}).first().waitFor();
  assert.ok(await page.locator('#sp-public-awards').isVisible());
  assert.equal(await page.locator('.sp-public-modules').getByText('Secret private browser world',{exact:true}).count(),0);
  assert.equal(await page.locator('.sp-public-modules').getByRole('button',{name:'Save showcase'}).count(),0);
  await fit(page,1280);await screenshot('public-desktop');
  for(const width of [390,320]){await page.setViewportSize({width,height:844});await fit(page,width);if(width===390)await screenshot('public-phone');}
  // Public profile remains opt-in independently from per-panel choices.
  await call('social/profiles/me/customization','PUT',{...defaultProfileCustomization(),tagline:'Only identity',showGames:false,showTeams:false},owner.token);
  await call('social/profiles/me','PUT',{...publicPrefs,achievements:false},owner.token);
  requests.length=0;await page.reload();
  await page.locator('#sp-public-identity').getByText('Only identity',{exact:true}).waitFor();
  assert.equal(await page.locator('#sp-public-games,#sp-public-teams,#sp-public-awards').count(),0);
  assert.equal(requests.some(r=>/\/(showcase|teams|achievements)\?/.test(r)),false);
  // Invalid/withdrawn detail cannot mount any subpanel.
  requests.length=0;
  await page.getByLabel('Exact player code').fill(friend.user.id);
  await page.getByRole('button',{name:'Open',exact:true}).click();
  await page.locator('.sp-profile-feature').getByRole('alert').waitFor();
  assert.equal(await page.locator('.sp-public-modules').count(),0);
  assert.ok(requests.some(r=>r.includes('code='+encodeURIComponent(friend.user.id))));
  assert.equal(requests.some(r=>/\/(customization|showcase|teams|achievements)\?/.test(r)),false);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  t.diagnostic('Private account 1280/390/320, draft/reset/discard/persist, switched-auth public profile 1280/390/320, privacy and no child requests on denied profile.');
});
