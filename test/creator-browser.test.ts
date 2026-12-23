import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import type { Browser } from 'playwright-core';

test('creator flows on actual web entrypoint: shared dashboard, scoped palette, deep links, and offline project creation', {timeout:90_000},async t=>{
  const root=path.resolve(import.meta.dirname,'..');
  if(!existsSync(path.join(root,'web','dist','index.html'))){t.skip('web app not built (npm run build)');return;}
  let browser:Browser;
  try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});}catch{t.skip('Chrome-compatible browser unavailable');return;}
  let dir:string|undefined, server:Awaited<ReturnType<typeof startServers>>|undefined;
  const old=process.env.DATA_DIR, templates=process.env.TEMPLATES_DIR;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;if(templates===undefined)delete process.env.TEMPLATES_DIR;else process.env.TEMPLATES_DIR=templates;if(dir)await rm(dir,{recursive:true,force:true});}}});
  dir=await mkdtemp(path.join(tmpdir(),'creator-ui-'));process.env.DATA_DIR=dir;delete process.env.TEMPLATES_DIR;
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('live provider must never be called');}})});
  async function call(route:string, method='GET',body?:unknown,token?:string){const res=await fetch(s.appOrigin+'/api/'+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const json=await res.json();assert.ok(res.ok,JSON.stringify(json));return json;}
  const owner=await call('guest','POST',{name:'Creator Owner'}), friend=await call('guest','POST',{name:'Creator Friend'});
  const own=await call('games','POST',{title:'Owned fixture',template:'blank'},owner.token);
  const shared=await call('games','POST',{title:'Shared fixture',template:'blank'},friend.token);
  const invitation=await call(`games/${shared.id}/builders/invite`,'POST',{},friend.token);
  await call(`games/${shared.id}/builders`,'POST',{invite:invitation.invite},owner.token);
  const hidden=await call('games','POST',{title:'Hidden fixture',template:'blank'},friend.token);
  await call(`games/${hidden.id}`,'PATCH',{unlisted:true},friend.token);await call(`games/${hidden.id}/publish`,'POST',{},friend.token);
  await call(`games/${own.id}`,'PATCH',{discovery:{genre:'racing',modes:['coop'],style:'3d'}},owner.token);
  await call(`games/${hidden.id}`,'PATCH',{discovery:{genre:'racing',modes:['coop'],style:'3d'}},friend.token);
  const forbidden=await fetch(s.appOrigin+`/api/games/${shared.id}`,{method:'PATCH',headers:{Authorization:`Bearer ${owner.token}`,'content-type':'application/json'},body:JSON.stringify({discovery:{genre:'racing'}})});assert.equal(forbidden.status,403);
  const invalid=await fetch(s.appOrigin+`/api/games/${own.id}`,{method:'PATCH',headers:{Authorization:`Bearer ${owner.token}`,'content-type':'application/json'},body:JSON.stringify({discovery:{modes:['fake']}})});assert.equal(invalid.status,400);
  await call(`games/${own.id}/publish`,'POST',{},owner.token);
  const context=await browser.newContext({viewport:{width:1200,height:820}});await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({origin,session})=>{if(location.origin===origin) localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:owner.token,user:owner.user}});
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const page=await context.newPage();const wishes:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&/\/wish$/.test(new URL(r.url()).pathname))wishes.push(r.url());});
  await page.goto(s.appOrigin+'/games');await page.getByRole('heading',{name:'Projects',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Owned fixture',exact:true}).waitFor();await page.getByRole('heading',{name:'Shared fixture',exact:true}).waitFor();
  await page.getByLabel('Project access').selectOption('shared');await page.getByRole('heading',{name:'Owned fixture',exact:true}).waitFor({state:'hidden'});
  await page.reload();await page.getByRole('heading',{name:'Shared fixture',exact:true}).waitFor();assert.equal(await page.getByLabel('Project access').inputValue(),'shared');
  await page.getByRole('button',{name:'Open command palette'}).click();await page.getByRole('dialog',{name:'Command palette'}).waitFor();await page.getByRole('combobox',{name:'Find a game or go to a page'}).fill('Shared fixture');await page.getByRole('option',{name:/Shared fixture.*Shared project/}).waitFor();await page.keyboard.press('Escape');
  await page.goto(s.appOrigin+'/?q=fixture&origin=original');await page.getByRole('link',{name:/Owned fixture/}).first().waitFor();assert.equal(await page.getByRole('link',{name:/Hidden fixture/}).count(),0);assert.equal(await page.getByLabel('Game origin').inputValue(),'original');
  await page.getByLabel('Genre').selectOption('racing');await page.getByLabel('Game mode').selectOption('coop');await page.getByLabel('Presentation style').selectOption('3d');await page.waitForURL(/genre=racing/);await page.locator('#worlds').getByRole('link',{name:/Owned fixture/}).waitFor();assert.equal(await page.locator('#worlds').getByRole('link',{name:/Hidden fixture/}).count(),0);
  const selected=await call('games?genre=racing&mode=coop&style=3d');assert.deepEqual(selected.map((g:{id:string})=>g.id),[own.id]);
  await page.goto(s.appOrigin+'/create');await page.getByText('AI generation is unavailable. Choose a playable starter or blank world to create without AI.').waitFor();
  await page.getByLabel('Describe your game').fill('Keep this unsent idea');await page.reload();assert.equal(await page.getByLabel('Describe your game').inputValue(),'Keep this unsent idea');
  await page.getByRole('radio',{name:/Blank world/}).check();await page.getByLabel('Game name').fill('Offline launch fixture');await page.getByRole('button',{name:'Create world',exact:true}).click();await page.waitForURL(/\/g\/[a-z0-9]{10}$/);await page.getByText('Offline launch fixture',{exact:true}).first().waitFor();assert.deepEqual(wishes,[]);
  const guide=page.getByRole('region',{name:'Studio quick start'});await guide.getByRole('button',{name:'Show guide'}).click();await guide.getByText('1. Open the playable preview',{exact:false}).waitFor();await guide.getByRole('button',{name:'Hide guide'}).click();
  await page.goto(s.appOrigin+'/games');await page.getByRole('link',{name:'Resume project'}).waitFor();assert.match(await page.locator('.project-continue').innerText(),/Offline launch fixture/);
  await page.goto(s.appOrigin+'/create');assert.equal(await page.getByLabel('Describe your game').inputValue(),'Keep this unsent idea');
});
