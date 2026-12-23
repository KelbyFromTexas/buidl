import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';
import type { Browser } from 'playwright-core';
const root=path.resolve(import.meta.dirname,'..');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/X1EAAAAASUVORK5CYII=','base64');
function triangleGlb():Buffer{
  const j={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36,target:34962}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,1,0]}]};
  const text=Buffer.from(JSON.stringify(j)),padded=(text.length+3)&~3,out=Buffer.alloc(20+padded+8+36);out.writeUInt32LE(0x46546c67);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(padded,12);out.writeUInt32LE(0x4e4f534a,16);out.fill(0x20,20,20+padded);text.copy(out,20);out.writeUInt32LE(36,20+padded);out.writeUInt32LE(0x004e4942,24+padded);[-1,0,0,1,0,0,0,1,0].forEach((n,i)=>out.writeFloatLE(n,28+padded+i*4));return out;
}

test('actual Studio content workspace imports a mixed batch, searches and retains local metadata, previews model, and opens catalogs without paid calls',{timeout:180000},async t=>{
  const started=Date.now(),stage=(message:string)=>console.log(`[content browser +${Math.round((Date.now()-started)/1000)}s] ${message}`);
  if(!existsSync(path.join(root,'web','dist','index.html'))){t.skip('web not built (npm run build)');return;}
  let browser:Browser;try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});}catch{t.skip('Chrome could not launch');return;}
  let dir:string|undefined,server:Awaited<ReturnType<typeof startServers>>|undefined;
  const oldData=process.env.DATA_DIR,oldTemplates=process.env.TEMPLATES_DIR;
  t.after(async()=>{stage('cleanup browser/server');try{await browser.close();}finally{try{await server?.close();}finally{if(oldData===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=oldData;if(oldTemplates===undefined)delete process.env.TEMPLATES_DIR;else process.env.TEMPLATES_DIR=oldTemplates;if(dir)await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});}}});
  dir=await mkdtemp(path.join(tmpdir(),'buidl-content-browser-'));process.env.DATA_DIR=dir;delete process.env.TEMPLATES_DIR;
  let paidCalls=0;
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){paidCalls++;throw new Error('No live services');}}),maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null}});
  async function api(route:string,method='GET',body?:unknown,token?:string){const response=await fetch(s.appOrigin+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;}
  const guest=await api('/api/guest','POST',{name:'Content fixture'});const game=await api('/api/games','POST',{title:'Content fixture',template:'blank'},guest.token);
  const context=await browser.newContext({viewport:{width:1366,height:900}});await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:guest.token,user:guest.user}});
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const page=await context.newPage();const makeRequests:string[]=[];page.on('request',r=>{if(r.url().includes('/api/assets/make'))makeRequests.push(r.url());});
  stage('fixture guest and draft created');
  await page.goto(`${s.appOrigin}/g/${game.id}`,{waitUntil:'domcontentloaded'});stage('Studio navigation committed');
  const panel=page.locator('.asset-content');
  const open=async()=>{if(!await panel.isVisible()){const entry=page.getByRole('button',{name:/^(Library|Content|Assets)$/}).first();await entry.click({timeout:30000});}await panel.waitFor({state:'visible',timeout:30000});};
  await open();await panel.getByRole('button',{name:/Personal library/}).waitFor();stage('content tray open');
  await panel.locator('input[type=file]').setInputFiles([{name:'fern.png',mimeType:'image/png',buffer:png},{name:'triangle.glb',mimeType:'model/gltf-binary',buffer:triangleGlb()},{name:'broken.png',mimeType:'image/png',buffer:Buffer.from('bad')},{name:'unsupported.txt',mimeType:'text/plain',buffer:Buffer.from('not supported')}]);
  await panel.getByText('Choose GLB, PNG, JPEG, WebP, MP3, OGG or WAV.').waitFor();stage('mixed queue staged and preflight invalid file identified');
  await panel.getByRole('button',{name:'Import ready files'}).click();
  await panel.getByText('Ready: fern').waitFor({timeout:20000});await panel.getByText('Ready: triangle').waitFor({timeout:20000});await panel.getByText(/Use a \.glb model/).waitFor({timeout:20000});
  assert.equal((await api('/api/assets','GET',undefined,guest.token)).assets.length,2);stage('two real uploads accepted and corrupt file rejected');
  await panel.getByRole('button',{name:'Retry failed'}).click();await panel.getByText(/No files imported/).waitFor();assert.equal((await api('/api/assets','GET',undefined,guest.token)).assets.length,2);stage('failed retry is isolated and no duplicate created');
  await panel.getByRole('button',{name:/^Personal library/}).click();await panel.getByLabel('Search content').fill('fern');await panel.getByRole('button',{name:/^fern picture/}).click();
  await panel.getByLabel('Tags (comma separated)').fill('Forest, Green');await panel.locator('.content-inspector-actions').getByLabel('Collection',{exact:true}).fill('Nature');await panel.getByRole('button',{name:'Tile preview'}).click();
  assert.equal(await panel.getByRole('button',{name:'Tile preview'}).getAttribute('aria-pressed'),'true');
  await panel.getByRole('button',{name:'Favorite fern'}).click();
  await panel.getByLabel('Search content').fill('forest');assert.equal(await panel.locator('.content-item').count(),1);
  stage('metadata, tile preview and local search verified');
  await page.reload({waitUntil:'domcontentloaded'});await open();await panel.getByLabel('Search content').fill('forest');await panel.getByRole('button',{name:/^fern picture/}).waitFor();assert.equal(await panel.getByRole('button',{name:'Favorite fern'}).getAttribute('aria-pressed'),'true');stage('reload persisted tag and favorite');
  await panel.getByLabel('Search content').fill('triangle');await panel.getByRole('button',{name:/^triangle model/}).click();await panel.getByRole('button',{name:'Open 3D preview'}).click();stage('model preview requested');await panel.locator('.content-model-canvas canvas').waitFor({timeout:45000});await panel.getByRole('button',{name:'Rotate left'}).waitFor();await panel.getByRole('button',{name:'Rotate left'}).click();await panel.getByRole('button',{name:'Close 3D preview'}).click();assert.equal(await panel.locator('.content-model-canvas canvas').count(),0);stage('interactive GLB rendered and preview disposed');
  await panel.getByRole('button',{name:'Make',exact:true}).click();assert.equal(await panel.getByRole('button',{name:'Start generation'}).isDisabled(),true);await panel.getByRole('button',{name:'Close',exact:true}).click();stage('unavailable generation stayed disabled');
  await panel.getByRole('button',{name:'Templates',exact:true}).click();await panel.getByRole('button',{name:'Create new project'}).first().waitFor();
  stage('template catalog loaded');await panel.getByRole('button',{name:'Marketplace',exact:true}).click();await panel.getByRole('searchbox',{name:'Search packs'}).waitFor();
  await panel.getByRole('button',{name:'Health & credits',exact:true}).click();await panel.getByRole('heading',{name:'Library capacity'}).waitFor();assert.ok((await panel.innerText()).includes('2 / 300 files'));
  assert.equal(paidCalls,0);assert.deepEqual(makeRequests,[]);stage('marketplace, health and zero paid calls verified');
});
