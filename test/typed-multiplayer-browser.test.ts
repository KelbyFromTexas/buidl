import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { createGame,publish,saveVersion } from '../server/store.ts';
import { closeGameData } from '../server/game-data.ts';
import { WebSocket } from 'ws';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const code=`import * as THREE from 'three';
export default {title:'Typed door fixture', setup(world){
 world.ground(()=>0); world.sky(0x283047,0x93a4c0);world.controller.mode='top';world.controller.speed=0;
 world.scene.add(new THREE.HemisphereLight(0xffffff,0x555555,2));
 const floor=new THREE.Mesh(new THREE.BoxGeometry(20,.25,20),new THREE.MeshStandardMaterial({color:0x657888})); floor.position.y=-.125;world.add(floor);
 world.thing('door',{fields:{hp:{type:'integer',min:0,max:100},label:'string',open:'boolean'},state:{x:0,z:-3,hp:100,label:'Door never sends this unchanged label again',open:false},make:()=>new THREE.Mesh(new THREE.BoxGeometry(2,3,0.2),new THREE.MeshStandardMaterial({color:0x5599aa}))});
},update(world){
 const door=world.thing('door');
 if(world.isHost && world.input.pressed('KeyF')) {door.state.hp=97;door.state.open=true;}
 if(world.isHost && world.input.pressed('KeyG')) {door.state.hp=Math.max(0,door.state.hp-1);}
 world.net.observeRoom();
 world.hud.text('audit','Typed hp='+door.state.hp+' room='+ (world.net.observation?.players ?? 0),'top-left');
}};`;
const root=path.resolve(import.meta.dirname,'..');
test('a published game sends validated typed snapshots and field deltas through the real sandbox and room server', {timeout:150000},async t=>{
  const webDir=process.env.BUIDL_ROOM_BROWSER_DIST??path.join(root,'web','dist');
  if(!existsSync(path.join(webDir,'index.html')))return t.skip('web app not built');
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-typed-browser-'));process.env.DATA_DIR=dir;
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});
  let server:Awaited<ReturnType<typeof startServers>>|undefined, friend:WebSocket|undefined;
  t.after(async()=>{friend?.terminate();await browser.close();await server?.close();closeGameData(dir);if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',webDir,loadGenie:async()=>null,privyAppId:'',privyKey:''});
  const game=await createGame({ownerId:'owner',title:'Typed Door',template:'blank'}), revision=await saveVersion(game.id,code,'typed fixture');await publish(game.id,revision);
  const context=await browser.newContext({viewport:{width:1050,height:760}});await context.addInitScript(NO_POINTER_LOCK);
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const page=await context.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(45000);
  await page.goto(s.appOrigin+'/p/'+game.id);
  const frame=page.frameLocator('iframe[title="Game"]');
  await frame.getByText(/Typed hp=100 room=1/).waitFor();
  const incoming:any[]=[];
  friend=new WebSocket(s.appOrigin.replace(/^http/,'ws')+'/ws?g='+game.id+'&v='+revision);
  await new Promise<void>((resolve,reject)=>{friend!.once('error',reject);friend!.once('open',()=>friend!.send(JSON.stringify({t:'hello',name:'Typed friend'})));friend!.on('message',raw=>{const m=JSON.parse(String(raw));incoming.push(m);if(m.t==='welcome')resolve();});});
  const until=async(fn:()=>boolean,label:string)=>{for(const end=Date.now()+25000;!fn();await new Promise(r=>setTimeout(r,30)))assert.ok(Date.now()<end,label);};
  const entries=()=>incoming.filter(m=>m.t==='event'&&m.name==='#things').flatMap(m=>m.data).filter(e=>e[0]==='door');
  await until(()=>entries().some(e=>e[2]?.schema&&e[1]?.hp===100),'late join sees typed snapshot');
  await frame.locator('canvas').first().click({position:{x:40,y:40}});await page.keyboard.press('KeyF');
  await frame.getByText(/Typed hp=97 room=/).waitFor();
  await until(()=>entries().some(e=>e[1]?.hp===97||e[2]?.set?.hp===97),'second client receives gameplay update');
  // Repeated real input, allowing software renderers time to step. A full
  // snapshot can coincide with a key press; several updates guarantee a patch.
  for(let i=0;i<8;i++){await page.keyboard.press('KeyG');await page.waitForTimeout(180);}
  await until(()=>entries().some(e=>e[2]?.set?.hp<97&&!Object.hasOwn(e[2].set,'label')),'field delta excludes static label');
  assert.deepEqual(errors,[]);
});
