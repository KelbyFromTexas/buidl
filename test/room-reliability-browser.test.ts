import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { createGame, publish, saveVersion, setHosting } from '../server/store.ts';
import { closeGameData } from '../server/game-data.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';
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
  await a.getByText('Release '+v2+' is available.',{exact:true}).waitFor({timeout:30000});
  assert.equal(welcome.get(a)!.at(-1)!.id,firstId);
  assert.equal(welcome.get(a)!.at(-1)!.resumed,true);
  assert.ok(wireUrls.every(u=>!new URL(u).searchParams.has('r')));
  console.info('[room browser] old revision socket resumed, update advertised');
  await a.context().close();friend.terminate();
  const newcomer=await open(390,720); // phone-sized browser, after closing the original renderer
  await newcomer.goto(invite);
  await newcomer.getByText('This invite is for an earlier release',{exact:true}).waitFor();
  assert.equal(await newcomer.locator('iframe[title="Game"]').count(),0);
  await newcomer.getByRole('button',{name:'Join current release'}).click();
  await hud(newcomer,/NEW personal=0 shared=0/).waitFor();
  await newcomer.getByText('1 here',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.info('[room browser] stale invite guard and current-release join verified');
});
