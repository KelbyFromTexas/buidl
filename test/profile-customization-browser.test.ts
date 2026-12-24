import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';

test('profile appearance edits, validation, privacy, public preview and persisted reset in a real mobile browser',{timeout:120_000},async t=>{
  if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web first');
  let browser;try{browser=await launchChrome({args:['--mute-audio']});}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-profile-appearance-browser-'));process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,
    proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No model calls');}}),testCredits:true,requireLoginToWish:false,markup:1,wishers:[]});
  async function call(route:string,token?:string,body?:unknown,method=body===undefined?'GET':'POST',status?:number){
    const res=await fetch(s.appOrigin+'/api/'+route,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await res.json();if(status!==undefined)assert.equal(res.status,status,route+' '+JSON.stringify(value));else assert.ok(res.ok,route+' '+JSON.stringify(value));return value;
  }
  const player=await call('guest',undefined,{name:'Appearance QA creator'});
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  await ctx.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:player.token,user:player.user}});
  await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await ctx.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20_000);
  await page.goto(s.appOrigin+'/me');
  const editor=page.getByRole('region',{name:'Profile appearance',exact:true});
  await editor.getByLabel('Tagline (optional)',{exact:true}).waitFor();
  assert.equal(await editor.getByLabel('Show my published games').isChecked(),false);
  assert.equal(await editor.getByLabel('Show my public teams').isChecked(),false);
  await editor.getByLabel('Tagline (optional)',{exact:true}).fill('Exploring hidden worlds');
  await editor.getByLabel('Pronouns (optional)',{exact:true}).fill('they/them');
  await editor.getByLabel('Bio (optional)',{exact:true}).fill('<b>Literal text</b>');
  await editor.getByRole('radio',{name:'Sunset',exact:true}).check();
  await editor.getByLabel('Banner pattern',{exact:true}).selectOption('diagonal');
  await editor.getByRole('radio',{name:'Violet',exact:true}).check();
  await editor.getByLabel('Accent hex',{exact:true}).fill('red');
  assert.equal(await editor.getByRole('button',{name:'Save appearance',exact:true}).isEnabled(),false);
  await editor.getByLabel('Accent hex',{exact:true}).fill('#123abc');
  await editor.getByLabel('Show my published games').check();
  const preview=editor.getByRole('region',{name:'Appearance preview'});
  await preview.getByText('Exploring hidden worlds',{exact:true}).waitFor();
  assert.equal(await preview.getAttribute('data-theme'),'violet');
  assert.equal(await preview.locator('.pc-banner').getAttribute('data-pattern'),'diagonal');
  assert.equal(await preview.locator('.pc-banner').getAttribute('data-banner'),'sunset');
  assert.equal(await preview.locator('b').count(),0);
  assert.equal(await preview.locator('.pc-bio p').textContent(),'<b>Literal text</b>');
  await editor.getByRole('button',{name:'Save appearance',exact:true}).click();
  await editor.getByText('Profile appearance saved.',{exact:true}).waitFor();
  const own='social/profiles/me/customization';
  const pub='social/profiles/player/customization?code='+encodeURIComponent(player.user.id);
  const value=await call(own,player.token);assert.equal(value.accent,'#123abc');assert.equal(value.showGames,true);assert.equal(value.showTeams,false);
  assert.equal((await call('social/profiles/me',player.token)).privacy.public,false);
  await call(pub,undefined,undefined,'GET',404);
  await page.reload();await editor.getByLabel('Accent hex',{exact:true}).waitFor();
  assert.equal(await editor.getByLabel('Accent hex',{exact:true}).inputValue(),'#123abc');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await call('social/profiles/me',player.token,{public:true,discoverable:true,achievements:false,allowContact:false},'PUT');
  const visitor=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  await visitor.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const visitorPage=await visitor.newPage();visitorPage.on('pageerror',e=>errors.push(e.message));visitorPage.setDefaultTimeout(20_000);
  await visitorPage.goto(s.appOrigin+'/players?code='+encodeURIComponent(player.user.id));
  const appearance=visitorPage.getByRole('region',{name:'Profile appearance',exact:true});
  await appearance.getByText('Exploring hidden worlds',{exact:true}).waitFor();
  assert.equal(await appearance.locator('.pc-bio p').textContent(),'<b>Literal text</b>');
  assert.equal(await appearance.getByRole('button',{name:'Save appearance'}).count(),0);
  await editor.getByRole('button',{name:'Reset to defaults',exact:true}).click();
  assert.equal((await call(own,player.token)).tagline,'Exploring hidden worlds','reset is a draft until saved');
  await editor.getByRole('button',{name:'Save appearance',exact:true}).click();
  await editor.getByText('Profile appearance saved.',{exact:true}).waitFor();
  assert.equal((await call(pub)).tagline,'');assert.equal((await call(pub)).showGames,false);
  await visitorPage.reload();await appearance.waitFor();
  assert.equal(await appearance.getByText('Exploring hidden worlds',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  await visitor.close();await ctx.close();
});
