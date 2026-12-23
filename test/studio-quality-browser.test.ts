// Real built UI with real loopback APIs. The deterministic test runner is a
// fixture; no model, wallet, hosted room, production publication or external service.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import type { Browser } from 'playwright-core';

test('Studio quality UI exercises gated local publish, revision-pinned test evidence and restore-only checkpoint',{timeout:180000},async t=>{
  const root=path.resolve(import.meta.dirname,'..');
  if(!existsSync(path.join(root,'web/dist/index.html')))return t.skip('Build the web app first.');
  const began=Date.now();
  const phase=(name:string)=>{const line=`Studio quality +${Date.now()-began}ms: ${name}`;t.diagnostic(line);console.log(line);};
  phase('launch browser');
  let browser:Browser;
  try{browser=await launchChrome({timeout:30000,args:['--enable-unsafe-swiftshader','--mute-audio']});}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser could not launch');}
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'quality-ui-'));process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{phase('cleanup browser/server');try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});phase('cleanup complete');}}},{timeout:45000});
  phase('start loopback fixture');
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',gamesRepo:null,chain:{networks:[],sponsor:false},maker:{paidPerUser:0,paidPerDay:0,blender:null},loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No live model allowed')},async playtest(_code,_signal,spec){assert.equal(spec?.seed,17);return {ok:true,errors:[],stats:{seconds:1,fps:60,calls:2,triangles:12},gameplay:{contract:false,samples:5,checks:[{name:'Objective completion',status:'unverified' as const,detail:'No scenario declared.'}]}};}})});
  const req=async(p:string,token?:string,body?:object,method?:string)=>{
    const r=await fetch(s.appOrigin+'/api/'+p,{method:method??(body?'POST':'GET'),headers:token?{authorization:'Bearer '+token}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(20000)});
    assert.ok(r.ok,p+' '+r.status);return r.json();
  };
  phase('seed owner and two revisions');
  const owner=await req('guest',undefined,{name:'Local quality tester'}),g=await req('games',owner.token,{title:'Local quality world',template:'blank'}),base='games/'+g.id;
  const code=(await req(base+'/code',owner.token)).code;
  await req(base+'/code',owner.token,{base:1,code:code+'\n// checkpoint two'},'PUT');
  phase('create isolated browser context');
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:owner.token,user:owner.user}});
  await context.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await context.newPage(),errors:string[]=[];
  page.setDefaultTimeout(20000);page.setDefaultNavigationTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{if(d.message().startsWith('Publish tested revision 2')||d.message().startsWith('Create a new draft checkpoint'))void d.accept();else void d.dismiss();});
  phase('navigate Studio and await exact v2 preview');
  await page.goto(s.appOrigin+'/g/'+g.id,{waitUntil:'domcontentloaded',timeout:30000});
  await page.getByText('Playing v2.',{exact:true}).waitFor({timeout:45000});
  phase('open release desk and verify initial missing-test blocker');
  await page.getByLabel('Project tools').selectOption('release');
  const release=page.locator('.quality-panel').filter({has:page.getByRole('heading',{name:'Release & Share'})});
  await release.getByRole('button',{name:'Publish v2'}).waitFor();
  assert.equal(await release.getByRole('button',{name:'Publish v2'}).isEnabled(),false);
  phase('open playtest tray, run input seed 17 and await actual receipt');
  await page.getByRole('button',{name:'Test it',exact:true}).click();
  const tray=page.locator('.creator-tray');
  await tray.getByLabel('Input seed').fill('17');
  await tray.getByRole('button',{name:'Run v2',exact:true}).click();
  await tray.getByRole('heading',{name:'Passed · v2'}).waitFor();
  const gameplay=tray.getByRole('region',{name:'Gameplay evidence'});
  await gameplay.getByText('Objective completion',{exact:true}).waitFor();
  assert.equal(await gameplay.getByText('Unverified',{exact:true}).count(),1);
  await gameplay.getByText('No game-defined objective checks.',{exact:false}).waitFor();
  await tray.getByRole('button',{name:'Return to game',exact:true}).click();
  // The already open Release desk refreshes on the actual test receipt.
  phase('review exact passing revision and confirm local publication');
  await release.getByLabel('I reviewed this exact playable revision.').waitFor();
  await release.getByLabel('I reviewed this exact playable revision.').check();
  await release.getByRole('button',{name:'Publish v2',exact:true}).click();
  await release.getByRole('heading',{name:'Player link'}).waitFor();
  assert.equal((await req(base,owner.token)).live,2);
  phase('open Revision Explorer, restore v1 as new v3 and await preview');
  await page.getByRole('button',{name:'History',exact:true}).click();
  await tray.getByRole('button',{name:'Restore as new',exact:true}).click();
  await page.getByText('Playing v3.',{exact:true}).waitFor({timeout:45000});
  assert.equal((await req(base,owner.token)).live,2,'restoring affects draft only');
  assert.equal((await req(base+'/quality-version?version=3',owner.token)).code,code);
  assert.deepEqual(errors,[]);
  phase('verified exact source, draft v3 and published v2 unchanged');
});
