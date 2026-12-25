import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';
import {createGame,publish,saveVersion} from '../server/store.ts';
import {closeGameData} from '../server/game-data.ts';
import {createReceiptSigner} from '../server/competitive.ts';
import {WebSocket} from 'ws';
import {NO_POINTER_LOCK} from './no-pointer-lock.ts';
const secret='test-browser-only-secret-not-for-real-deployment';
const code=`import * as THREE from 'three';
export default {title:'Circles test',setup(world){
 world.ground(()=>0);world.sky(0x283047,0x93a4c0);world.controller.mode='top';world.controller.speed=0;
 world.scene.add(new THREE.HemisphereLight(0xffffff,0x555555,2));
 const floor=new THREE.Mesh(new THREE.BoxGeometry(20,.25,20),new THREE.MeshStandardMaterial({color:0x657888}));floor.position.y=-.125;world.add(floor);
},update(world){
 if(world.input.pressed('KeyF'))world.net.competitive.join();
 if(world.input.pressed('KeyG'))world.net.competitive.choose('wave');
 const state=world.net.competitive.status;
 world.hud.text('duel','Duel '+(state?.status??'idle')+' round '+(state?.round??0)+' score '+(state?.scores?.join(':')??'0:0'),'top-left');
}};`;
const root=path.resolve(import.meta.dirname,'..');
test('real published browser game plays three server-adjudicated rounds against another room socket', {timeout:150000},async t=>{
  const webDir=process.env.BUIDL_ROOM_BROWSER_DIST??path.join(root,'web','dist');
  if(!existsSync(path.join(webDir,'index.html')))return t.skip('web app not built');
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-competitive-browser-'));process.env.DATA_DIR=dir;
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});
  let server:Awaited<ReturnType<typeof startServers>>|undefined,friend:WebSocket|undefined;
  t.after(async()=>{friend?.terminate();await browser.close();await server?.close();closeGameData(dir);if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});});
  const game=await createGame({ownerId:'owner',title:'Circles duel',template:'blank'}),revision=await saveVersion(game.id,code,'duel fixture');await publish(game.id,revision);
  const scope=game.id+':'+revision;
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',webDir,loadGenie:async()=>null,privyAppId:'',privyKey:'',
    competitiveGames:new Set([scope]),competitiveReceiptSecret:secret});
  const context=await browser.newContext({viewport:{width:1050,height:760}});await context.addInitScript(NO_POINTER_LOCK);
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const page=await context.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(45000);
  await page.goto(s.appOrigin+'/p/'+game.id);
  const frame=page.frameLocator('iframe[title="Game"]');
  try {await frame.getByText(/Duel idle/).waitFor();} catch(e){console.log('page',await page.locator('body').innerText().catch(()=>''));console.log('frame',await frame.locator('body').innerText().catch(()=>''));console.log('urls',page.frames().map(f=>f.url()),'errors',errors);await page.screenshot({path:'/tmp/pump-competitive-browser-failure.png'}).catch(()=>{});throw e;}
  const wire:any[]=[];
  friend=new WebSocket(s.appOrigin.replace(/^http/,'ws')+'/ws?g='+game.id+'&v='+revision);
  await new Promise<void>((resolve,reject)=>{friend!.once('error',reject);friend!.once('open',()=>friend!.send(JSON.stringify({t:'hello',name:'Duel friend'})));friend!.on('message',raw=>{const m=JSON.parse(String(raw));wire.push(m);if(m.t==='welcome')resolve();});});
  const until=async(fn:()=>any,label:string)=>{for(const end=Date.now()+15000;;){const v=fn();if(v)return v;assert.ok(Date.now()<end,label);await new Promise(r=>setTimeout(r,30));}};
  const send=(m:any)=>friend!.send(JSON.stringify({t:'competitive',...m}));
  await frame.locator('canvas').first().click({position:{x:40,y:40}});await page.keyboard.press('KeyF');
  await frame.getByText(/Duel waiting/).waitFor();send({action:'join'});
  for(let n=1;n<=3;n++){
    const round=await until(()=>wire.find(m=>m.status==='round'&&m.round===n),'friend sees round '+n);
    await frame.getByText('Duel round round '+n+' score '+(n-1)+':0').waitFor();
    // Browser chooses through genuine input. Opponent does not see the choice until resolution.
    await page.waitForTimeout(200);await page.keyboard.press('KeyG');
    await frame.getByText('Duel locked round '+n+' score '+(n-1)+':0').waitFor();
    assert.ok(!wire.some(m=>m.status==='resolved'&&m.round===n));
    send({action:'choose',match:round.match,round:n,choice:'spark'});
  }
  const done=await until(()=>wire.find(m=>m.status==='finished'),'receipt delivered');
  await frame.getByText('Duel finished round 3 score 3:0').waitFor();
  assert.deepEqual(createReceiptSigner(secret).verify(done.receipt,scope)?.scores,[3,0]);
  assert.deepEqual(errors,[]);
});
