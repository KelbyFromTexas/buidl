import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { pick } from './studio-menu.ts';

const gameCode = `
import * as THREE from 'three';
export default { setup(w) {
  const wall = new THREE.Mesh(new THREE.BoxGeometry(2,4,6),new THREE.MeshBasicMaterial({color:0x557799}));
  wall.name='Hidden wall';wall.visible=false;wall.position.set(4,2,0);w.addSolid(wall);
  const prop = new THREE.Mesh(new THREE.BoxGeometry(3,2,1),new THREE.MeshStandardMaterial({color:0xb47736}));
  prop.name='Loading crate';prop.position.set(1,1,-3);w.add(prop);
  // A deliberately tiny scene isolates inspection correctness from software-render load.
  w.graphics.configure({quality:'low'});w.controller.genie=false;w.controller.avatars=false;
  w.ground(0);const floor=new THREE.Mesh(new THREE.PlaneGeometry(30,30),new THREE.MeshBasicMaterial({color:0x508040}));
  floor.rotation.x=-Math.PI/2;floor.name='Floor';w.add(floor);
  const nav=new THREE.Mesh(new THREE.PlaneGeometry(8,8));nav.name='Authored path surface';
  nav.rotation.x=-Math.PI/2;w.ai.setNavigationMesh(nav);
  const rig=new THREE.Group();rig.name='Animated exhibit';const arm=new THREE.Object3D();arm.name='Arm';rig.add(arm);w.add(rig);
  w.anim.mixer(rig,[w.anim.clip('Wave',{Arm:[[0,[0,0,0]],[1,[0,0,1]]]})]).play('Wave');
  w.send('private custom event',{private:'not included'});
} };`;
test('Studio running draft → spatial observation → validated Genie wish, through actual browser and local API',{timeout:180000},async t=>{
  if(!existsSync(path.resolve(import.meta.dirname,'../web/dist/index.html')))return t.skip('Build the web app first');
  const dir=await mkdtemp(path.join(tmpdir(),'pump-spatial-browser-')),old=process.env.DATA_DIR;
  process.env.DATA_DIR=dir;
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}}});
  let received='';
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,gamesRepo:null,proxySecret:'',testCredits:true,chain:{networks:[],sponsor:false},loadGenie:async()=>({genieMode:()=> 'api',async grantWish(o){received=o.wish;return {code:o.code+'\n// local fixture reply',summary:'Fixture measured actual wall'};}})});
  async function call(route:string, method='GET', body?:unknown, token?:string){
    const r=await fetch(s.appOrigin+'/api/'+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    assert.ok(r.ok,route+' '+r.status);return r.json();
  }
  const owner=await call('guest','POST',{name:'Local spatial tester'});
  const game=await call('games','POST',{title:'Spatial fixture',template:'blank'},owner.token);
  await call('games/'+game.id+'/code','PUT',{base:1,code:gameCode},owner.token);
  const context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:'reduce'});
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:owner.token,user:owner.user}});
  await context.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await context.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(45000);
  await page.goto(s.appOrigin+'/g/'+game.id);
  await page.getByText('Playing v2.',{exact:true}).waitFor({timeout:60000});
  await pick(page,'Inspect');
  await page.getByRole('button',{name:'Spatial',exact:true}).click();
  const area=page.getByRole('region',{name:'Spatial observations'});
  await area.getByText('Hidden wall',{exact:true}).first().waitFor();
  assert.match(await area.innerText(),/solid · hidden · stored-solid/);
  assert.match(await area.innerText(),/Size: 2.000 × 4.000 × 6.000/);
  await area.getByText('World understanding',{exact:true}).waitFor();
  assert.match(await area.innerText(),/Authored path surface · 2 authored triangles/);
  assert.match(await area.innerText(),/Animated exhibit: Wave/);
  assert.match(await area.innerText(),/Measured performance phases/);
  await area.getByRole('button',{name:'Attach spatial observation to wish'}).click();
  await page.getByRole('button',{name:/Spatial · \d+ objects/}).waitFor();
  await page.locator('.creator-inspector').getByRole('button',{name:'Close',exact:true}).click();
  await page.getByLabel('Your wish').fill('Move the hidden wall away from where the player starts.');
  await page.getByRole('button',{name:'Wish',exact:true}).click();
  await page.getByText('Fixture measured actual wall',{exact:false}).first().waitFor({timeout:60000});
  assert.match(received,/Spatial observation from the creator's running draft v2/);
  assert.match(received,/"kind":"solid","ref":"Hidden wall"/);
  assert.match(received,/"min":\[3,0,-3\],"max":\[5,4,3\],"hidden":true/);
  assert.match(received,/"navmesh":\{"status":"registered","ref":"Authored path surface"/);
  assert.match(received,/"clip":"Wave"/);
  assert.match(received,/"drawSubmitMs":/);
  assert.match(received,/"reachability":\{"method":"ground-solid-grid"/);
  assert.ok(!received.includes('private custom event')&&!received.includes('not included'));
  assert.deepEqual(errors,[]);
});
