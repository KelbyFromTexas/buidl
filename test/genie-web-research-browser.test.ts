import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';
import {NO_POINTER_LOCK} from '../genie/test-game.ts';
import {openMenu} from './studio-menu.ts';

test('Studio makes configured web research discoverable; research-only preserves draft and private unsent idea',{timeout:100000},async t=>{
  if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web app first');
  let browser;try{browser=await launchChrome();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  const keys=['DATA_DIR','TEMPLATES_DIR','GENIE_WEB_SEARCH_ENABLED','BRAVE_SEARCH_API_KEY'];
  const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  const dir=await mkdtemp(path.join(tmpdir(),'pump-web-research-ui-'));process.env.DATA_DIR=dir;delete process.env.TEMPLATES_DIR;
  process.env.GENIE_WEB_SEARCH_ENABLED='1';process.env.BRAVE_SEARCH_API_KEY='fixture-operator-key-not-real';
  let s:Awaited<ReturnType<typeof startServers>>|undefined,calls=0;
  t.after(async()=>{try{await browser.close();}finally{try{await s?.close();}finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await rm(dir,{recursive:true,force:true});}}});
  s=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},wishers:[],testCredits:true,
   loadGenie:async()=>({genieMode:()=> 'api',async grantWish(o){calls++;assert.equal(o.researchWish,'Search the web for: Saturn');o.onEvent({type:'say',text:'Source: https://example.org — fixture public source'});return {code:o.code,summary:'Research complete. No game changes.',researchOnly:true};}})});
  const config=await fetch(s.appOrigin+'/api/config').then(r=>r.json());assert.equal(config.webResearch,true);assert.ok(!JSON.stringify(config).includes('fixture-operator-key-not-real'));
  async function api(route:string,body:unknown,token?:string){
    const r=await fetch(s!.appOrigin+'/api/'+route,{method:'POST',headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
    assert.equal(r.ok,true,await r.clone().text());return r.json();
  }
  const owner=await api('guest',{name:'QA Researcher'}),game=await api('games',{title:'Research fixture',template:'blank'},owner.token);
  const ctx=await browser.newContext({viewport:{width:1000,height:700},reducedMotion:'reduce'});
  await ctx.addInitScript(NO_POINTER_LOCK);
  await ctx.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:owner.token,user:owner.user}});
  await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await ctx.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(s.appOrigin+'/g/'+game.id);
  const wish=page.getByLabel('Your wish');
  await wish.fill('Keep this private unsent game instruction.');
  const menu=await openMenu(page);
  await menu.getByRole('button',{name:'Search the web',exact:true}).click();
  assert.equal(await wish.inputValue(),'Search the web for: \nKeep this private unsent game instruction.');
  assert.equal(calls,0);
  await wish.fill('Search the web for: Saturn');
  await page.getByRole('button',{name:'Wish',exact:true}).click();
  for(let i=0;i<60&&calls===0;i++)await page.waitForTimeout(100);
  assert.equal(calls,1);
  for(let i=0;i<40;i++){
    const runs=await fetch(s.appOrigin+'/api/games/'+game.id+'/runs',{headers:{Authorization:'Bearer '+owner.token}}).then(r=>r.json());
    if(runs.some((r:any)=>r.status==='done'&&r.summary==='Research complete. No game changes.')){
      assert.ok(runs.some((r:any)=>r.events.some((e:any)=>e.event.type==='say'&&e.event.text.includes('https://example.org'))));break;
    }
    if(i===39)assert.fail(JSON.stringify(runs));await page.waitForTimeout(200);
  }
  const current=await fetch(s.appOrigin+'/api/games/'+game.id,{headers:{Authorization:'Bearer '+owner.token}}).then(r=>r.json());
  assert.equal(current.draft,1);assert.deepEqual(errors,[]);
});
