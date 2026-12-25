import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { createGame, publish, saveVersion, setHosting, unpublish } from '../server/store.ts';
import { closeGameData } from '../server/game-data.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';
import { openMenu, pick } from './studio-menu.ts';
import type { Page } from 'playwright-core';
import { WebSocket } from 'ws';

const code = (label: string) => `
import * as THREE from 'three';
export default {
 title: 'Room reliability fixture',
 setup(world) {
   world.ground(() => 0); world.sky(0x283047,0x93a4c0);
   world.scene.add(new THREE.HemisphereLight(0xffffff,0x555555,2));
   const floor=new THREE.Mesh(new THREE.BoxGeometry(30,0.25,30),new THREE.MeshStandardMaterial({color:0x657888}));
   floor.position.y=-0.125;world.add(floor);
   world.controller.mode='top';world.controller.speed=0;
   world.me.pos.set(0,0,0); world.me.data.personal=world.save.get()?.personal??0;
 },
 update(world) {
   if(world.isHost) world.shared.score ??= 0;
   if(world.input.pressed('KeyF') && world.isHost) {
     world.shared.score=29; world.me.data.personal=17; world.me.pos.set(4,0,3); world.save.set({personal:17});
   }
   const p=world.me.pos;
   world.hud.text('room-audit', ${JSON.stringify(label)}+' personal='+world.me.data.personal+' shared='+(world.shared.score??0)+' pos='+Math.round(p.x)+','+Math.round(p.z)+' player='+world.me.id,'top-left');
 }
};`;
const root = path.resolve(import.meta.dirname, '..');

test('real browser and independent relay client invite to an exact public seat, preserve guest save/position and old release room, and explain stale invites',{timeout:180_000},async t=>{
  const webDir=process.env.BUIDL_ROOM_BROWSER_DIST ?? path.join(root,'web','dist');
  if(!existsSync(path.join(webDir,'index.html'))) return t.skip('web app not built');
  console.info('[room browser] launch');
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-room-browser-'));
  process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  let friend:WebSocket|undefined;
  t.after(async()=>{
    friend?.terminate();await browser.close();await server?.close();closeGameData(dir);
    if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  });
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',webDir,loadGenie:async()=>null,privyAppId:'',privyKey:'',socketsPerIpPerRoom:16});
  console.info('[room browser] server ready');
  const game=await createGame({ownerId:'owner',title:'Room Reliability',template:'blank'});
  const v1=await saveVersion(game.id,code('OLD'),'fixture');
  await publish(game.id,v1);await setHosting(game.id,{maxPlayers:2,access:'open'});
  const welcome=new Map<Page,{id:string,resumed:boolean,shared:any}[]>();
  const wireUrls:string[]=[];
  const errors:string[]=[];
  const open=async(width=1120,height=760)=>{
    const context=await browser.newContext({viewport:{width,height},permissions:['clipboard-read','clipboard-write']});
    await context.addInitScript(NO_POINTER_LOCK);
    await context.addInitScript(()=>{
      if(top!==self)return;
      const Original=window.WebSocket;
      window.WebSocket=class extends Original{
        constructor(url:string|URL, protocols?:string|string[]){
          super(url,protocols);
          if(new URL(String(url)).pathname==='/ws')(window as any).__roomTestWire=this;
        }
      };
    });
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());
      return ['127.0.0.1','localhost'].includes(url.hostname)?route.continue():route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(45000);welcome.set(page,[]);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('websocket',ws=>{
      const url=new URL(ws.url());
      if(url.pathname!=='/ws')return;
      wireUrls.push(ws.url());
      ws.on('framereceived',({payload})=>{
        try{const m=JSON.parse(String(payload));if(m.t==='welcome')welcome.get(page)!.push({id:m.id,resumed:m.resumed,shared:m.shared});}catch{}
      });
    });
    return page;
  };
  const hud=(p:Page,pattern:RegExp)=>p.frameLocator('iframe[title="Game"]').getByText(pattern);
  const a=await open();await a.goto(s.appOrigin+'/p/'+game.id);
  await a.getByText('1 here',{exact:true}).waitFor();
  console.info('[room browser] first seat connected');
  await hud(a,/OLD personal=0 shared=0/).waitFor();
  const firstId=welcome.get(a)![0]!.id;
  await a.frameLocator('iframe[title="Game"]').locator('canvas').first().click({position:{x:40,y:40}});
  await a.keyboard.press('KeyF');
  await hud(a,/OLD personal=17 shared=29 pos=4,3/).waitFor();
  console.info('[room browser] scored move');
  await a.getByRole('button',{name:'More',exact:true}).click();
  await a.getByRole('button',{name:'Info & share'}).click();
  const invite=await a.getByRole('textbox',{name:'Link for friends'}).inputValue();
  assert.equal(new URL(invite).searchParams.get('seat'),'1');
  assert.equal(new URL(invite).searchParams.get('release'),String(v1));
  await a.getByRole('button',{name:'Close'}).click();
  await a.getByRole('button',{name:'Copy invite'}).click();
  await a.getByText('Invite copied',{exact:true}).waitFor();
  assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),invite);
  console.info('[room browser] invite copied and validated');
  // The friend uses an actual second WebSocket client, without a second
  // concurrent software WebGL renderer (slow CI machines can starve rAF).
  // It exercises the exact seat/release recovered from the copied link.
  const incoming=new URL(invite);
  friend=new WebSocket(s.appOrigin.replace(/^http/,'ws')+'/ws?g='+game.id+'&v='+incoming.searchParams.get('release')+'&seat='+incoming.searchParams.get('seat'),['genie.room.v1']);
  const friendWelcome=await new Promise<any>((resolve,reject)=>{
    friend!.once('error',reject);
    friend!.once('open',()=>friend!.send(JSON.stringify({t:'hello',name:'Independent friend'})));
    friend!.on('message',raw=>{const m=JSON.parse(String(raw));if(m.t==='welcome')resolve(m);});
  });
  assert.equal(friendWelcome.players[0].id,firstId);
  assert.deepEqual(friendWelcome.shared,{score:29});
  await a.getByText('2 here',{exact:true}).waitFor();
  console.info('[room browser] independent second client shares score and exact seat');
  await a.bringToFront();
  // Real top-level refresh: preserve anonymous progress via keeper and the
  // last observed position/seat via a tab receipt, not a credential URL.
  await a.waitForTimeout(1250);
  await a.reload();
  await a.getByText('2 here',{exact:true}).waitFor();
  await hud(a,/OLD personal=17 shared=29 pos=4,3/).waitFor();
  assert.equal(welcome.get(a)!.at(-1)!.id,firstId);
  assert.equal(welcome.get(a)!.at(-1)!.resumed,true);
  console.info('[room browser] refresh restored seat, score and position');
  const v2=await saveVersion(game.id,code('NEW'),'release update');await publish(game.id,v2);
  const welcomesBeforeDrop=welcome.get(a)!.length;
  await a.evaluate(()=>{(window as any).__roomTestWire.close(1000,'Test connection drop');});
  for(let i=0;i<100&&welcome.get(a)!.length===welcomesBeforeDrop;i++)await new Promise(r=>setTimeout(r,100));
  assert.ok(welcome.get(a)!.length>welcomesBeforeDrop,'older release reconnected');
  await a.waitForFunction(()=>document.querySelector('.play-room-state.is-connected')?.textContent?.includes('2 here'));
  await hud(a,/OLD personal=17 shared=29/).waitFor();
  await a.getByText('A new version of this game is out. You can keep playing this one. To invite friends, switch first.',{exact:true}).waitFor({timeout:30000});
  assert.equal(welcome.get(a)!.at(-1)!.id,firstId);
  assert.equal(welcome.get(a)!.at(-1)!.resumed,true);
  assert.ok(wireUrls.every(u=>!new URL(u).searchParams.has('r')));
  console.info('[room browser] old revision socket resumed, update advertised');
  await a.context().close();friend.terminate();
  const newcomer=await open(390,720); // phone-sized browser, after closing the original renderer
  await newcomer.goto(invite);
  await newcomer.getByText('This invite is for an older version',{exact:true}).waitFor();
  assert.equal(await newcomer.locator('iframe[title="Game"]').count(),0);
  assert.equal(await newcomer.getByText('same private room').count(),0,'a public seat promises no private room');
  await newcomer.getByRole('button',{name:'Play the new version'}).click();
  await hud(newcomer,/NEW personal=0 shared=0/).waitFor();
  await newcomer.getByText('1 here',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.info('[room browser] stale invite guard and current-release join verified');
});

test('after a server restart the player is back in the same private room without pressing anything',{timeout:180_000},async t=>{
  const webDir=process.env.BUIDL_ROOM_BROWSER_DIST ?? path.join(root,'web','dist');
  if(!existsSync(path.join(webDir,'index.html'))) return t.skip('web app not built');
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-room-restart-'));
  process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{
    await browser.close();await server?.close();closeGameData(dir);
    if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  });
  const options={host:'127.0.0.1',webDir,loadGenie:async()=>null,privyAppId:'',privyKey:''};
  const s=server=await startServers({...options,port:0,gamePort:0});
  const game=await createGame({ownerId:'owner',title:'Restart',template:'blank'});
  await publish(game.id,await saveVersion(game.id,code('OLD'),'fixture'));
  const context=await browser.newContext({viewport:{width:900,height:700}});
  await context.addInitScript(NO_POINTER_LOCK);
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const page=await context.newPage();page.setDefaultTimeout(45000);
  const joins:{id:string,url:string}[]=[];
  page.on('websocket',ws=>{
    if(new URL(ws.url()).pathname!=='/ws')return;
    ws.on('framereceived',({payload})=>{
      try{const m=JSON.parse(String(payload));if(m.t==='welcome')joins.push({id:m.id,url:ws.url()});}catch{}
    });
  });
  await page.goto(s.appOrigin+'/p/'+game.id+'?room=restart1');
  await page.getByText('1 here',{exact:true}).waitFor();
  await page.frameLocator('iframe[title="Game"]').getByText(/OLD personal=0/).waitFor();
  const ports={port:Number(new URL(s.appOrigin).port),gamePort:Number(new URL(s.gameOrigin).port)};
  await s.close();server=undefined;
  await page.getByText('Connecting to room…').waitFor();
  server=await startServers({...options,...ports});
  await page.getByText('You are back in the room.').waitFor();
  await page.getByText('1 here',{exact:true}).waitFor();
  assert.equal(joins.length,2);
  assert.notEqual(joins[1]!.id,joins[0]!.id,'a fresh place: the reserved one went with the old server');
  assert.equal(new URL(joins[1]!.url).searchParams.get('room'),'restart1');
  assert.equal(await page.getByRole('button',{name:'Join fresh'}).count(),0);
});

// A player of its own on a plain WebSocket; `leave` frees the place at once (no grace for that close code).
async function sitIn(appOrigin:string,query:string){
  const ws=new WebSocket(appOrigin.replace(/^http/,'ws')+'/ws?'+query,['genie.room.v1']);
  await new Promise<void>((resolve,reject)=>{
    ws.once('error',reject);ws.once('close',code=>reject(Error('not let in: '+code)));
    ws.once('open',()=>ws.send(JSON.stringify({t:'hello',name:'Holder'})));
    ws.on('message',raw=>{if(JSON.parse(String(raw)).t==='welcome')resolve();});
  });
  return {ws,leave:()=>new Promise<void>(resolve=>{ws.once('close',()=>resolve());ws.close(4003,'Player left');})};
}
// A page that can be told it is hidden.
const CAN_HIDE=()=>{
  if(top!==self)return;
  let hidden=false;
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
  Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>hidden?'hidden':'visible'});
  (window as any).__setHidden=(value:boolean)=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'));};
};
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const WAITING=/This room is full\. We will let you in as soon as a place is free\./;
const OLD_PLACE=/You were just here: your old place frees up in about half a minute\./;

async function fullRoom(t:import('node:test').TestContext){
  const webDir=process.env.BUIDL_ROOM_BROWSER_DIST ?? path.join(root,'web','dist');
  if(!existsSync(path.join(webDir,'index.html'))){t.skip('web app not built');return;}
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-room-full-'));
  process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  const holders:WebSocket[]=[];
  t.after(async()=>{
    for(const ws of holders)ws.terminate();await browser.close();await server?.close();closeGameData(dir);
    if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  });
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',webDir,loadGenie:async()=>null,privyAppId:'',privyKey:''});
  const context=await browser.newContext({viewport:{width:1200,height:760}});
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(CAN_HIDE);
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const page=await context.newPage();page.setDefaultTimeout(45000);
  const tries:number[]=[];
  page.on('websocket',ws=>{if(new URL(ws.url()).pathname==='/ws')tries.push(Date.now());});
  const hold=async(query:string)=>{const holder=await sitIn(s.appOrigin,query);holders.push(holder.ws);return holder;};
  return {s,browser,context,page,tries,hold};
}

test('a full room lets the player in by itself when a place comes free, and does not knock while hidden',{timeout:180_000},async t=>{
  const at=await fullRoom(t);if(!at)return;
  const {s,browser,context,page,tries,hold}=at;
  const game=await createGame({ownerId:'owner',title:'Full',template:'blank'});
  const v=await saveVersion(game.id,code('OLD'),'fixture');
  await publish(game.id,v);await setHosting(game.id,{maxPlayers:1,access:'open'});
  const holder=await hold('g='+game.id+'&v='+v+'&room=full1');
  await page.goto(s.appOrigin+'/p/'+game.id+'?room=full1');
  const note=page.locator('.frame-badge.room-full');
  await note.getByText(WAITING).waitFor();
  await page.getByRole('link',{name:'Play in a public room'}).waitFor();
  assert.equal(await note.getByText(/old place/).count(),0,'a newcomer had no place here');
  // on a laptop it is a small box in the corner, not a strip across the game
  await page.setViewportSize({width:1366,height:657});
  const wide=(await note.boundingBox())!;
  assert.ok(wide.width<=420&&wide.height<=150,'the box is '+wide.width+' by '+wide.height);
  if(process.env.BUIDL_ROOM_BROWSER_SHOT)await page.screenshot({path:process.env.BUIDL_ROOM_BROWSER_SHOT+'.wide.png'});
  // the same newcomer on a phone: a small box, with buttons a thumb can hit
  const phone=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await phone.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const small=await phone.newPage();
  await small.goto(s.appOrigin+'/p/'+game.id+'?room=full1');
  const box=small.locator('.frame-badge.room-full');
  await box.getByText(WAITING).waitFor();
  await box.getByRole('link',{name:'Play in a public room'}).waitFor();
  const {height}=(await box.boundingBox())!;
  assert.ok(height<=150,'the box is '+height+'px high');
  for(const control of [box.getByRole('button',{name:'Try now'}),box.getByRole('link',{name:'Play in a public room'})])
    assert.ok((await control.boundingBox())!.height>=44);
  if(process.env.BUIDL_ROOM_BROWSER_SHOT)await small.screenshot({path:process.env.BUIDL_ROOM_BROWSER_SHOT});
  await phone.close();
  const frame=await page.locator('iframe[title="Game"]').elementHandle();assert.ok(frame);
  await page.evaluate(()=>(window as any).__setHidden(true));
  await pause(500);
  const hiddenAt=tries.length;
  await pause(9000);
  assert.equal(tries.length,hiddenAt,'no tries while hidden');
  await page.evaluate(()=>(window as any).__setHidden(false));
  await pause(1000);
  assert.equal(tries.length,hiddenAt+1,'the try that was due, at once');
  // a try by itself neither takes the keyboard nor redraws the notice
  await page.getByRole('link',{name:'Play in a public room'}).focus();
  await note.evaluate(el=>{(window as any).__noteChanges=0;new MutationObserver(()=>(window as any).__noteChanges++).observe(el,{subtree:true,childList:true,characterData:true});});
  const before=tries.length;
  for(let i=0;i<100&&tries.length===before;i++)await pause(100);
  await pause(500);
  assert.equal(tries.length,before+1,'one try at a time');
  assert.equal(await page.evaluate(()=>(window as any).__noteChanges),0,'announced once');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Play in a public room');
  await holder.leave();
  const freed=Date.now();
  await page.getByText('1 here',{exact:true}).waitFor({timeout:12_000});
  assert.ok(Date.now()-freed<10_000);
  assert.equal(await note.count(),0);
  await page.frameLocator('iframe[title="Game"]').getByText(/OLD personal=0/).waitFor();
  assert.equal(await frame.evaluate(el=>el.isConnected),true,'the game did not reload');
  const inAt=tries.length;
  await pause(9000);
  assert.equal(tries.length,inAt,'the waiting ended');
  // back after a reload, with a place the server will not give back: it says why the room is full
  await context.addInitScript(()=>{
    if(top!==self)return;
    const saved=JSON.parse(sessionStorage.getItem('genie.room.resume')??'null');
    if(saved)sessionStorage.setItem('genie.room.resume',JSON.stringify(saved.map((r:object)=>({...r,token:'x'.repeat(24)}))));
  });
  await page.reload();
  await note.getByText(OLD_PLACE).waitFor();
  await page.getByText('1 here',{exact:true}).waitFor({timeout:60_000});
  assert.equal(await note.count(),0);
});

test('the draft view waits for a place too, Try now tries at once, and an update made meanwhile arrives once',{timeout:180_000},async t=>{
  const at=await fullRoom(t);if(!at)return;
  const {s,context,page,tries,hold}=at;
  const api=async(route:string,method='GET',body?:unknown,token?:string)=>{
    const response=await fetch(s.appOrigin+route,{method,headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await response.json() as any;assert.ok(response.ok,JSON.stringify(data));return data;
  };
  const guest=await api('/api/guest','POST',{name:'Owner'});
  const game=await api('/api/games','POST',{title:'Full draft',template:'blank'},guest.token);
  const seed=await api('/api/games/'+game.id+'/code','PUT',{code:code('OLD'),base:game.draft},guest.token);
  const revision=Number(seed.version);
  await setHosting(game.id,{maxPlayers:1,access:'open'});
  const {key}=await api('/api/games/'+game.id+'/key','GET',undefined,guest.token);
  const holder=await hold('g='+game.id+'&v=draft&k='+encodeURIComponent(key));
  await context.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:guest.token,user:guest.user}});
  await page.goto(s.appOrigin+'/g/'+game.id);
  const note=page.locator('.frame-badge.room-full');
  await note.getByText(WAITING).waitFor();
  const first=await page.locator('iframe[data-game-frame="active"][data-revision="'+revision+'"]').elementHandle();assert.ok(first);
  await openMenu(page);
  await pick(page,'Code');
  const edit=page.getByLabel('Game code');await edit.waitFor();
  await edit.fill(code('NEW'));
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.locator('iframe[data-game-frame="candidate"][data-revision="'+(revision+1)+'"]').waitFor({state:'attached'});
  // longer than the 20 seconds a new draft has to get ready
  await pause(24_000);
  assert.equal(await first.evaluate(el=>el.isConnected&&el.getAttribute('data-game-frame')==='active'),true);
  assert.equal(await page.locator('iframe[data-game-frame="candidate"]').count(),1,'still waiting to take over');
  await holder.leave();
  const before=tries.length;
  await note.getByRole('button',{name:'Try now'}).click();
  await pause(700);
  assert.equal(tries.length,before+1);
  await page.locator('iframe[data-game-frame="active"][data-revision="'+(revision+1)+'"]').waitFor({timeout:30_000});
  await page.getByText('1 here',{exact:true}).waitFor();
  await page.frameLocator('iframe[data-game-frame="active"]').getByText(/NEW personal=/).waitFor();
  assert.equal(await note.count(),0);
  assert.equal(await page.locator('iframe[data-game-frame]').count(),1);
});

test('after a new version is published, inviting a friend still brings them into the same room',{timeout:180_000},async t=>{
  const webDir=process.env.BUIDL_ROOM_BROWSER_DIST ?? path.join(root,'web','dist');
  if(!existsSync(path.join(webDir,'index.html'))) return t.skip('web app not built');
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-room-version-'));
  process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{
    await browser.close();await server?.close();closeGameData(dir);
    if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  });
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',webDir,loadGenie:async()=>null,privyAppId:'',privyKey:''});
  const game=await createGame({ownerId:'owner',title:'New Version',template:'blank'});
  const v1=await saveVersion(game.id,code('OLD'),'fixture');await publish(game.id,v1);
  const open=async()=>{
    const context=await browser.newContext({viewport:{width:900,height:700},permissions:['clipboard-read','clipboard-write']});
    await context.addInitScript(NO_POINTER_LOCK);
    await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
    const page=await context.newPage();page.setDefaultTimeout(45000);
    return page;
  };
  const hud=(p:Page,pattern:RegExp)=>p.frameLocator('iframe[title="Game"]').getByText(pattern);
  const here=(p:Page,n:number)=>p.getByText(n+' here',{exact:true}).waitFor();
  const copy=async(p:Page)=>{
    await p.getByRole('button',{name:'Copy invite'}).click();
    await p.getByText('Invite copied',{exact:true}).waitFor();
    return new URL(await p.evaluate(()=>navigator.clipboard.readText()));
  };
  const a=await open();await a.goto(s.appOrigin+'/p/'+game.id+'?room=party1');
  await here(a,1);await hud(a,/OLD personal=0/).waitFor();
  await a.frameLocator('iframe[title="Game"]').locator('canvas').first().click({position:{x:40,y:40}});
  await a.keyboard.press('KeyF');
  await hud(a,/OLD personal=17/).waitFor();
  const oldInvite=await copy(a);
  assert.equal(oldInvite.searchParams.get('release'),String(v1));
  const b=await open();await b.goto(oldInvite.href);
  await here(a,2);await here(b,2);
  await b.context().close();await here(a,1);

  const v2=await saveVersion(game.id,code('NEW'),'update');await publish(game.id,v2);
  const move=a.getByRole('button',{name:'Switch to the new version'});
  await move.waitFor({timeout:30000});
  const invite=a.getByRole('button',{name:'Copy invite'});
  assert.equal(await invite.getAttribute('aria-disabled'),'true');
  assert.equal(await invite.evaluate(e=>(e as HTMLButtonElement).disabled),false,'it can still be pressed');
  await a.evaluate(()=>navigator.clipboard.writeText('untouched'));
  await invite.click({force:true}); // Playwright takes aria-disabled for switched off; a person can press it
  await a.getByText('Your friends would land in the new version. Switch first, then invite them.',{exact:true}).waitFor();
  assert.equal(await move.evaluate(e=>e===document.activeElement),true,'focus is on the way over');
  assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),'untouched');
  assert.equal(await a.getByText('Invite copied',{exact:true}).count(),0);
  assert.doesNotMatch(await a.locator('main').innerText(),/release/i);

  // The notice takes its own room above the game, and is easy to press with a thumb.
  const touch=await a.context().newCDPSession(a);
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  for(const [width,height] of [[390,844],[320,568],[568,320],[1366,680]] as const){
    await a.setViewportSize({width,height});
    const at=`${width}x${height}`;
    await a.waitForFunction(w=>innerWidth===w&&matchMedia('(pointer: coarse)').matches,width);
    // all three at one moment: the page may still be settling into its new size
    const [notice,stage,button]=await move.evaluate(e=>[document.querySelector('.play-release-notice')!,document.querySelector('.play-stage')!,e].map(x=>{const {x:left,y,width,height}=x.getBoundingClientRect();return {x:left,y,width,height}})) as [DOMRect,DOMRect,DOMRect];
    assert.ok(notice.y+notice.height<=stage.y+0.5,at+': the notice does not cover the game');
    assert.ok(button.height>=44,at+': the button is at least 44 px tall');
    assert.ok(button.x>=0&&button.x+button.width<=width&&button.y+button.height<=notice.y+notice.height+0.5,at+': the button is in the notice');
    assert.ok(stage.height>=150&&stage.y+stage.height<=height+0.5,at+': the game keeps room');
    assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,at+': nothing sticks out');
  }
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await a.setViewportSize({width:900,height:700});

  await move.click();
  await a.getByText('Your saved progress comes with you. This round does not.',{exact:true}).waitFor();
  await hud(a,/NEW personal=17 shared=0/).waitFor(); // the save came along, the round did not
  await here(a,1);
  assert.equal(new URL(a.url()).searchParams.get('room'),'party1');
  const newInvite=await copy(a);
  assert.equal(newInvite.searchParams.get('release'),String(v2));
  assert.equal(newInvite.searchParams.get('room'),'party1');

  const c=await open();await c.goto(oldInvite.href);
  await c.getByText('This invite is for an older version',{exact:true}).waitFor();
  await c.getByText('Ask them to press "Switch to the new version" and send you a new invite').waitFor();
  await c.getByText('If they switch, you will meet in the same private room.',{exact:true}).waitFor();
  assert.doesNotMatch(await c.locator('main').innerText(),/release/i);
  await c.getByRole('button',{name:'Play the new version'}).click();
  await here(c,2);await here(a,2); // the old invite's private room is where the player now is
  await c.goto(newInvite.href);
  await hud(c,/NEW/).waitFor();await here(c,2);await here(a,2);

  await c.context().close();await here(a,1);
  await unpublish(game.id);
  await a.getByText('This game was taken offline. You can finish playing, but nobody new can join.',{exact:true}).waitFor({timeout:30000});
  assert.equal(await move.count(),0);
  assert.equal(await invite.isDisabled(),true);
});
