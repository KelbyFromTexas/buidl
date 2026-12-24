import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import type { Browser } from 'playwright-core';

const fixture = `export default {
  title:'Public data fixture',
  async setup(world) {
    world.ground(()=>0);
    world.sky(0x334155,0x64748b);
    world.controller.speed=0;
    const a=await world.data.get('weather',{lat:29.7,lon:-95.3});
    const b=await world.data.get('encyclopedia',{topic:'Houston'});
    const bad=await world.data.get('http://127.0.0.1',{});
    world.hud.text('probe', 'DATA '+(a.ok?a.data.temperatureC:a.error)+' '+(b.ok?b.data.title:b.error)+' '+bad.error+' SECRET '+String(a?.data?.secret),'top-left');
  }
}`;
test('sandboxed game fetches named public data by authenticated parent; forged scope and private fields never cross the bridge',{timeout:100000},async t=>{
  if(!existsSync(path.resolve(import.meta.dirname,'../web/dist/index.html'))) {t.skip('web app not built');return}
  let browser:Browser;
  try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']})}catch{t.skip('Chrome-compatible browser unavailable');return}
  const oldDir=process.env.DATA_DIR, oldTemplates=process.env.TEMPLATES_DIR;
  const dir=await mkdtemp(path.join(tmpdir(),'genie-data-browser-')); process.env.DATA_DIR=dir;delete process.env.TEMPLATES_DIR;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close()}finally{try{await server?.close()}finally{
    if(oldDir===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=oldDir;
    if(oldTemplates===undefined)delete process.env.TEMPLATES_DIR;else process.env.TEMPLATES_DIR=oldTemplates;
    await rm(dir,{recursive:true,force:true,maxRetries:20,retryDelay:100});
  }}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw new Error('No model allowed')}})});
  async function api(route:string, method:string, body:unknown, token?:string){
    const r=await fetch(s.appOrigin+route,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
    const json=await r.json();assert.ok(r.ok,JSON.stringify(json));return json;
  }
  const guest=await api('/api/guest','POST',{name:'Data tester'});
  const game=await api('/api/games','POST',{title:'Data fixture',template:'blank'},guest.token);
  const code=await api('/api/games/'+game.id+'/code','PUT',{code:fixture,base:game.draft},guest.token);
  const ctx=await browser.newContext({viewport:{width:1200,height:760}});
  await ctx.addInitScript(NO_POINTER_LOCK);
  await ctx.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session))},{origin:s.appOrigin,session:{mode:'guest',token:guest.token,user:guest.user}});
  await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const requests:any[]=[];
  await ctx.route(s.appOrigin+'/api/public-data',async r=>{
    const request=r.request(); const body=request.postDataJSON(); requests.push({body,auth:request.headers().authorization,url:request.url()});
    const result=body.source==='weather'?{latitude:29.7,longitude:-95.3,temperatureC:25,windKph:10,weatherCode:1,isDay:true,observedAt:'2026-12-24T12:00Z',secret:'never exposed'}:{title:'Houston',description:'City in Texas',extract:'Public information'};
    return r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({source:body.source,fetchedAt:1000,expiresAt:2000,attribution:body.source==='weather'?{name:'Open-Meteo',url:'https://open-meteo.com/',license:'CC BY 4.0'}:{name:'Wikipedia',url:'https://en.wikipedia.org/wiki/Houston',license:'CC BY-SA 4.0'},data:result})});
  });
  const page=await ctx.newPage();
  await page.goto(s.appOrigin+'/g/'+game.id);
  const frame=page.frameLocator('iframe[data-game-frame="active"]');
  await frame.getByText('DATA 25 Houston invalid-request SECRET undefined').waitFor({timeout:30000});
  assert.equal(requests.length,2);
  for(const item of requests) {
    assert.equal(item.auth,'Bearer '+guest.token);
    assert.equal(item.body.game,game.id);
    assert.equal(item.body.version,Number(code.version));
    assert.equal(item.url,s.appOrigin+'/api/public-data');
    assert.deepEqual(Object.keys(item.body).sort(),['game','params','source','version']);
  }
  assert.deepEqual(requests[0].body.params,{lat:29.7,lon:-95.3});
  assert.deepEqual(requests[1].body.params,{topic:'Houston'});
  // Bypass SDK from actual frame: parent validates envelope independently.
  await frame.locator('#view').evaluate(()=>{
    parent.postMessage({genie:1,type:'public-data',id:999,source:'weather',params:{lat:0,lon:0},game:'forged'},'*');
    parent.postMessage({genie:1,type:'public-data',id:998,source:'https://example.com',params:{}},'*');
  });
  await page.waitForTimeout(200);
  assert.equal(requests.length,2);
  assert.equal(await page.locator('iframe[data-game-frame="active"]').getAttribute('sandbox'),'allow-scripts allow-pointer-lock');
});
