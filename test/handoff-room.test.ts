import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRooms } from '../server/rooms.ts';
import { handleGameOrigin } from '../server/frame.ts';
import { createGame, saveVersion, publish, readCode } from '../server/store.ts';
import { loadWorld } from '../server/players.ts';

const KEY = 'test-draft-key';
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Client={ws:WebSocket;inbox:any[];send(m:unknown):void;next(t:string):Promise<any>;ping():Promise<void>};
async function fixture(t:any) {
  const previous=process.env.DATA_DIR, dir=await mkdtemp(path.join(tmpdir(),'buidl-handoff-room-'));
  process.env.DATA_DIR=dir;
  const g=await createGame({ownerId:'owner',title:'Draft handoff',template:'blank'});
  const access={draft:true,public:true,key:KEY};
  const checkDraftKey=(id:string,key:string|null)=>access.draft&&id===g.id&&key===access.key;
  const mayPlay=async(id:string,key:string|null)=>access.public||checkDraftKey(id,key);
  const rooms=createRooms({allowedOrigins:new Set(['http://app.example']),checkDraftKey,mayPlay,socketsPerIp:30,socketsPerIpPerRoom:30});
  const sockets:WebSocket[]=[];
  const root=path.resolve(import.meta.dirname,'..');
  const server=createServer((req,res)=>{
    void handleGameOrigin(req,res,{appOrigin:'http://app.example',gameOrigin:'http://127.0.0.1:'+(server.address() as any).port,engineDir:path.join(root,'engine'),
      threeDir:path.join(root,'node_modules/three'),rapierDir:path.join(root,'node_modules/@dimforge/rapier3d-compat/dist'),live:null,checkDraftKey,mayPlay})
      .catch(()=>{if(!res.headersSent)res.writeHead(500);res.end()});
  });
  server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+(server.address() as any).port;
  t.after(async()=>{
    for(const ws of sockets)if(ws.readyState!==WebSocket.CLOSED)ws.terminate();
    rooms.close();await new Promise<void>(r=>server.close(()=>r()));
    if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;
    await rm(dir,{force:true,recursive:true});
  });
  const dial=async(query:string,greet=true,name='player'):Promise<Client>=>{
    const ws=new WebSocket(origin.replace('http:', 'ws:')+'/ws?g='+g.id+'&'+query,{headers:{Origin:'http://app.example'}});
    sockets.push(ws);
    const inbox:any[]=[];ws.on('message',d=>inbox.push(JSON.parse(String(d))));
    await new Promise<void>((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
    const client:Client={
      ws,inbox,send:m=>ws.send(JSON.stringify(m)),
      async next(kind){for(let i=0;i<150;i++){const n=inbox.findIndex(m=>m.t===kind);if(n>=0)return inbox.splice(n,1)[0];await pause(5);}throw Error('Missing '+kind+' in '+JSON.stringify(inbox));},
      async ping(){client.send({t:'ping',c:42});const pong=await client.next('pong');assert.equal(pong.c,42);},
    };
    if(greet)client.send({t:'hello',name,avatar:{color:42}});
    return client;
  };
  return {g,origin,access,dial};
}
const drafted='v=draft&k='+KEY;
const handoff=(nonce:unknown)=>({t:'resync',nonce});
const noRoomEvents=(c:Client)=>assert.equal(c.inbox.some(m=>['join','leave','host','event'].includes(m.t)),false,JSON.stringify(c.inbox));

test('joined draft seat gets a current welcome snapshot without peer join/leave, host migration, or resume token',{timeout:8000},async t=>{
  const f=await fixture(t),a=await f.dial(drafted,true,'host'),aw=await a.next('welcome'),b=await f.dial(drafted,true,'guest'),bw=await b.next('welcome');
  assert.equal(aw.hostId,aw.id);assert.equal(bw.hostId,aw.id);
  assert.equal((await a.next('join')).player.id,bw.id);
  a.send({t:'state',s:{x:3}});assert.equal((await b.next('state')).id,aw.id);
  b.send({t:'state',s:{x:7}});assert.deepEqual((await a.next('state')).s,{x:7});
  a.send({t:'shared',s:{hp:17}});await b.next('shared');
  a.send({t:'keep',s:{checkpoint:2}});await b.next('kept');
  await a.ping();await loadWorld(f.g.id,'draft'); // finish queued disk write
  a.send(handoff('first-swap_1'));const next=await a.next('welcome');
  assert.deepEqual(next,{t:'welcome',handoff:'first-swap_1',id:aw.id,hostId:aw.id,players:[{id:bw.id,name:'guest',avatar:{color:42},state:{x:7}}],shared:{hp:17},kept:{checkpoint:2}});
  assert.ok(!Object.hasOwn(next,'resume'));
  await b.ping();noRoomEvents(b);
  b.send(handoff('guest-swap'));const nextB=await b.next('welcome');
  assert.equal(nextB.id,bw.id);assert.equal(nextB.hostId,aw.id);assert.deepEqual(nextB.players[0].state,{x:3});assert.ok(!Object.hasOwn(nextB,'resume'));
  await a.ping();noRoomEvents(a);
  // A handoff never creates another player, changes host privileges or disables existing input.
  b.send({t:'shared',s:{hp:0}});b.send({t:'event',name:'peer-event'});await a.next('event');
  assert.ok(!a.inbox.some(m=>m.t==='shared'));
  a.send({t:'shared',s:{hp:16}});assert.deepEqual((await b.next('shared')).s,{hp:16});
  b.send({t:'state',s:{x:8}});assert.deepEqual((await a.next('state')).s,{x:8});
});

test('solo draft handoff, malformed nonce/rate limits, prehello/watch/live denial and renewed admission key',{timeout:8000},async t=>{
  const f=await fixture(t),query=drafted+'&room=solo12',a=await f.dial(query,false);
  a.send(handoff('too-early'));await a.ping();assert.equal(a.inbox.some(m=>m.t==='welcome'),false);
  a.send({t:'hello',name:'solo'});const w=await a.next('welcome');
  a.send({t:'shared',s:{solo:true}});a.send({t:'keep',s:{world:1}});await a.ping();await loadWorld(f.g.id,'draft:solo12');
  const invalids=[null,'','a'.repeat(65),5,'x\n','!x',{id:'x'}];
  for(const nonce of invalids)a.send(handoff(nonce));
  a.send({t:'resync',nonce:'a',extra:true});await a.ping();assert.equal(a.inbox.some(m=>m.t==='welcome'),false);
  a.send(handoff('solo'));const first=await a.next('welcome');
  assert.deepEqual(first,{t:'welcome',handoff:'solo',id:w.id,hostId:w.id,players:[],shared:{solo:true},kept:{world:1}});
  a.send(handoff('too-fast'));await a.ping();assert.equal(a.inbox.some(m=>m.t==='welcome'),false);
  await pause(275);a.send(handoff('later'));assert.equal((await a.next('welcome')).handoff,'later');
  const watcher=await f.dial(query+'&watch=1'),ww=await watcher.next('welcome');assert.equal(ww.watching,true);
  watcher.send(handoff('watch'));await watcher.ping();assert.equal(watcher.inbox.some(m=>m.t==='welcome'),false);
  await publish(f.g.id);
  const live=await f.dial('v=live'),lw=await live.next('welcome');assert.ok(lw.id);
  live.send(handoff('public'));await live.ping();assert.equal(live.inbox.some(m=>m.t==='welcome'),false);
  // Renew the draft key without remounting the already admitted parent socket.
  // Resync grants no additional room access; new frame/WS admissions still validate the new key.
  f.access.key='renewed-draft-key';await pause(275);a.send(handoff('renewed'));
  assert.equal((await a.next('welcome')).id,w.id);
  await assert.rejects(f.dial(drafted),/Unexpected server response: 403/);
  assert.equal((await fetch(f.origin+'/frame?g='+f.g.id+'&v=1&k='+KEY)).status,200); // published numeric version remains public
  const v2=await saveVersion(f.g.id,'export default {}; // renewed private draft','edit');
  assert.equal((await fetch(f.origin+'/frame?g='+f.g.id+'&v='+v2+'&k='+KEY)).status,404);
  assert.equal((await fetch(f.origin+'/frame?g='+f.g.id+'&v='+v2+'&k='+f.access.key)).status,200);
});

test('numeric iframe stays pinned across draft edits and normal keys/public gates remain required',{timeout:8000},async t=>{
  const f=await fixture(t),id=f.g.id;
  const v2=await saveVersion(id,'export default { title: "version two" };','v2');
  assert.equal(v2,2);
  const framePath='/frame?g='+id+'&v='+v2;
  for(const key of ['', '&k=wrong'])assert.equal((await fetch(f.origin+framePath+key)).status,404);
  const f2=await fetch(f.origin+framePath+'&k='+KEY,{headers:{'sec-fetch-dest':'iframe'}});
  assert.equal(f2.status,200);const html=await f2.text();
  assert.ok(html.includes('data-game-url="'+f.origin+'/game/'+id+'/2/game.js?k='+KEY+'"'));
  assert.equal((await fetch(f.origin+framePath+'&k='+KEY,{headers:{'sec-fetch-dest':'document'}})).status,403);
  const v3=await saveVersion(id,'export default { title: "version three" };','v3');
  assert.equal(v3,3);
  assert.equal(await(await fetch(f.origin+'/game/'+id+'/2/game.js?k='+KEY)).text(),await readCode(id,2));
  assert.match(await(await fetch(f.origin+'/game/'+id+'/draft/game.js?k='+KEY)).text(),/version three/);
  assert.equal((await fetch(f.origin+'/game/'+id+'/2/game.js')).status,404);
  await publish(id,1);
  assert.equal((await fetch(f.origin+'/game/'+id+'/live/game.js')).status,200);
  assert.equal((await fetch(f.origin+'/game/'+id+'/1/game.js')).status,200);
  assert.equal((await fetch(f.origin+'/game/'+id+'/2/game.js')).status,404);
  f.access.public=false;
  assert.equal((await fetch(f.origin+'/game/'+id+'/live/game.js')).status,404);
  assert.equal((await fetch(f.origin+'/frame?g='+id+'&v=1')).status,404);
  assert.equal((await fetch(f.origin+'/frame?g='+id+'&v=1&k='+KEY)).status,200);
  f.access.draft=false;
  assert.equal((await fetch(f.origin+framePath+'&k='+KEY)).status,404);
  assert.equal((await fetch(f.origin+'/game/'+id+'/2/game.js?k='+KEY)).status,404);
});

test('public numeric frame and connected room stay on their own releases; obsolete admission never exposes private source',{timeout:8000},async t=>{
  const f=await fixture(t),id=f.g.id;
  await publish(id,1);
  const a=await f.dial('v=1'),aw=await a.next('welcome');
  const h=await fetch(f.origin+'/frame?g='+id+'&v=1');
  assert.equal(h.status,200);assert.match(await h.text(),new RegExp('/game/'+id+'/1/game.js'));
  const v2=await saveVersion(id,'export default {title:"new release"};','next');
  assert.equal((await fetch(f.origin+'/frame?g='+id+'&v='+v2)).status,404);
  await assert.rejects(f.dial('v='+v2),/Unexpected server response: 403/);
  await publish(id,v2);
  const b=await f.dial('v='+v2),bw=await b.next('welcome');
  assert.deepEqual(bw.players,[],'new release has an independent room');
  await a.ping();noRoomEvents(a);
  assert.equal(aw.hostId,aw.id);assert.equal(bw.hostId,bw.id);
  // Existing connection remains usable, but a reconnect cannot silently switch its old frame to new code.
  assert.equal((await fetch(f.origin+'/frame?g='+id+'&v=1')).status,404);
  await assert.rejects(f.dial('v=1'),/Unexpected server response: 403/);
  assert.equal((await fetch(f.origin+'/frame?g='+id+'&v='+v2)).status,200);
});
