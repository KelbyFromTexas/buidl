import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { pick } from './studio-menu.ts';
import { startServers } from '../server/app.ts';

test('Studio references: actual desktop and touch menu, search, source provenance and new revision', {timeout:120_000}, async t=>{
 if(!existsSync(path.resolve(import.meta.dirname,'../web/dist/index.html')))return t.skip('Run npm run build first');
 let browser;try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
 const dir=await mkdtemp(path.join(tmpdir(),'pump-reference-ui-'));process.env.DATA_DIR=dir;
 const s=await startServers({port:0,gamePort:0,host:'127.0.0.1',chain:{networks:[],sponsor:false},loadGenie:async()=>({genieMode:()=> 'off', grantWish:async()=>{throw Error('No model allowed');}})});
 t.after(async()=>{await browser.close();await s.close();await rm(dir,{recursive:true,force:true,maxRetries:9,retryDelay:200});});
 const call=async(route:string,token='',body?:unknown,method=body===undefined?'GET':'POST')=>{
  const res=await fetch(s.appOrigin+route,{method,headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.ok(res.ok,`HTTP ${res.status} ${route}`);return res.json();
 };
 const user=await call('/api/guest','',{name:'Creator'});
 for(const mobile of [false,true]){
  const game=await call('/api/games',user.token,{title:'Reference test',template:'blank'});
  const url=`/api/games/${game.id}`;
  const code="export default { setup(w) { w.kit.sky({clouds:false}); w.kit.terrain({size:30}); w.camera.position.set(5,4,9); w.camera.lookAt(0,1,0); w.kit.tree({at:[1,0]}); w.props.make('signal-pylon',{at:[3,0]}); w.controller.mode='none'; w.controller.genie=false; }, update() {} };";
  await call(`${url}/code`,user.token,{code,base:1},'PUT');
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:800},hasTouch:mobile,isMobile:mobile,reducedMotion:mobile?'reduce':'no-preference'});
  await context.addInitScript(NO_POINTER_LOCK);await context.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await context.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(s.appOrigin);await page.evaluate(v=>{localStorage.setItem('genie.session',JSON.stringify(v));localStorage.setItem('pump-engine.graphics-quality','low');},{mode:'guest',token:user.token,user:user.user});
  await page.goto(`${s.appOrigin}/g/${game.id}`);await page.locator('.studio-preview-status.is-ready').waitFor({timeout:45000});
  await pick(page,'References');const panel=page.getByRole('region',{name:'Private project references'});
  await panel.getByText('signal-pylon',{exact:true}).waitFor();assert.match(await panel.innerText(),/Draft v2.*Private/s);
  await panel.getByLabel('Search references').fill('tree');assert.equal(await panel.getByText('signal-pylon',{exact:true}).count(),0);assert.equal(await panel.getByText('kit.tree',{exact:true}).count(),1);
  await panel.getByLabel('Search references').fill('');await panel.getByLabel('Type').selectOption('asset');assert.equal(await panel.getByText('kit.tree',{exact:true}).count(),0);
  assert.equal(await panel.getByText('signal-pylon',{exact:true}).count(),1);
  const shots=process.env.PUMP_REFERENCE_EVIDENCE;if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:path.join(shots,mobile?'references-touch.png':'references-desktop.png')});}
  await call(`${url}/code`,user.token,{code:code.replace('signal-pylon','relay-case'),base:2},'PUT');
  await page.reload();await page.locator('.studio-preview-status.is-ready').waitFor({timeout:45000});await pick(page,'References');
  await panel.getByText('relay-case',{exact:true}).waitFor();assert.match(await panel.innerText(),/Draft v3/);assert.equal(await panel.getByText('signal-pylon',{exact:true}).count(),0);assert.deepEqual(errors,[]);
  await context.close();
 }
});
