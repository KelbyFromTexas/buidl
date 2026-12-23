import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRooms } from '../server/rooms.ts';
import { createGame, publish, saveVersion, setHosting, unpublish } from '../server/store.ts';
import { loadWorld } from '../server/players.ts';
import { withLock } from '../server/files.ts';
import { parseRoomReceipt, roomInvitePath } from '../web/src/room-session.ts';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Client = { ws: WebSocket; send(m: unknown): void; next(kind: string): Promise<any>; ping(): Promise<void>; shut(code?: number): Promise<void> };
async function fixture(t: TestContext, cap = 2, grace = 30000) {
  const previous = process.env.DATA_DIR, dir=await mkdtemp(path.join(tmpdir(), 'buidl-room-reliability-'));
  process.env.DATA_DIR = dir;
  const g = await createGame({ownerId: 'owner', title: 'Room continuity', template: 'blank'});
  await publish(g.id); await setHosting(g.id, {maxPlayers: cap, access: 'open'});
  const access = { allowed: true };
  const rooms = createRooms({allowedOrigins:new Set(['http://app.example']),checkDraftKey:()=>false,mayPlay:async()=>access.allowed,
    socketsPerIp:30,socketsPerIpPerRoom:30,resumeTimeoutMs:grace,helloTimeoutMs:1000});
  const server = createServer();
  server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='ws://127.0.0.1:'+(server.address() as any).port;
  const wires: WebSocket[]=[];
  t.after(async()=>{
    for(const ws of wires)ws.terminate();
    rooms.close(); await new Promise<void>(r=>server.close(()=>r()));
    if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;
    await rm(dir,{force:true,recursive:true});
  });
  async function dial(q='v=1', resume?: string, greet=true): Promise<Client> {
    const ws=new WebSocket(origin+'/ws?g='+g.id+'&'+q,resume?['genie.room.v1','genie.resume.'+resume]:['genie.room.v1'],{headers:{Origin:'http://app.example'}});
    wires.push(ws);
    const messages:any[]=[];
    ws.on('message',d=>messages.push(JSON.parse(String(d))));
    await new Promise<void>((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});
    const client:Client={ws,send:m=>ws.send(JSON.stringify(m)),async next(kind){
      for(let i=0;i<200;i++){const n=messages.findIndex(m=>m.t===kind);if(n>=0)return messages.splice(n,1)[0];await pause(5);}
      throw Error('Missing '+kind+': '+JSON.stringify(messages));
    },async ping(){client.send({t:'ping',c:44});assert.equal((await client.next('pong')).c,44);},async shut(code){
      const closed=once(ws,'close'); if(code===undefined)ws.terminate();else ws.close(code); await closed;
    }};
    if(greet)client.send({t:'hello',name:'Player'});
    return client;
  }
  return {g,rooms,access,dial};
}

test('solo and multi-player reconnect retain the exact seat, snapshot and saved player state', {timeout:8000}, async t=>{
  const f=await fixture(t,2);
  const a=await f.dial('v=1&room=party123'), aw=await a.next('welcome');
  const b=await f.dial('v=1&room=party123'), bw=await b.next('welcome');
  await a.next('join'); assert.equal(bw.hostId,aw.id);
  b.send({t:'state',s:{p:[4,5,6],d:{score:7}}}); await a.next('state');
  a.send({t:'shared',s:{score:21}}); await b.next('shared');
  a.send({t:'keep',s:{checkpoint:3}}); await b.next('kept');
  await b.shut(); await a.next('leave');
  // A reservation is capacity, not a third player's chance to fill the seat.
  const outsider=await f.dial('v=1&room=party123');
  assert.equal((await once(outsider.ws,'close'))[0],4000);
  const back=await f.dial('v=1&room=party123',bw.resume), resumed=await back.next('welcome');
  assert.equal(resumed.resumed,true);assert.equal(resumed.id,bw.id);
  assert.deepEqual(resumed.shared,{score:21});assert.deepEqual(resumed.kept,{checkpoint:3});
  assert.deepEqual((await a.next('join')).player.state,{p:[4,5,6],d:{score:7}});
  await back.shut(); await a.next('leave');
  await a.shut(); // even the final disconnected seat keeps its transient shared state
  await pause(20);
  const solo=await f.dial('v=1&room=party123',aw.resume),sw=await solo.next('welcome');
  assert.equal(sw.id,aw.id);assert.equal(sw.hostId,aw.id);assert.deepEqual(sw.shared,{score:21});
  assert.deepEqual(sw.kept,{checkpoint:3});
});

test('live replacement waits for hello and token rotation; expiry and explicit leave release capacity', {timeout:8000},async t=>{
  const f=await fixture(t,1,250);
  const a=await f.dial(), aw=await a.next('welcome');
  const half=await f.dial('v=1',aw.resume,false);
  await a.ping(); // replacement attempt must not evict a healthy incumbent
  await half.shut();
  const b=await f.dial('v=1',aw.resume),bw=await b.next('welcome');
  assert.equal(bw.id,aw.id);assert.notEqual(bw.resume,aw.resume);assert.equal(bw.seat,1);
  const stale=await f.dial('v=1',aw.resume);
  assert.equal((await once(stale.ws,'close'))[0],4004);
  await b.shut();
  await pause(35);
  assert.deepEqual(f.rooms.snapshot(f.g.id,1).rooms,[{seat:1,players:0,reserved:1}]);
  const c=await f.dial(),cw=await c.next('welcome');assert.equal(cw.seat,2);
  await pause(270);
  const expired=await f.dial('v=1',bw.resume);assert.equal((await once(expired.ws,'close'))[0],4004);
  const d=await f.dial('v=1&seat=1'),dw=await d.next('welcome');assert.equal(dw.seat,1);
  await d.shut(4003);await pause(25);
  const e=await f.dial('v=1&seat=1'),ew=await e.next('welcome');assert.notEqual(ew.id,dw.id);
});

test('publish isolates old and new rooms, but an admitted old seat may resume until expiry; old writes cannot overwrite current save',{timeout:8000},async t=>{
  const f=await fixture(t);
  const a=await f.dial('v=1&room=oldparty'),aw=await a.next('welcome');
  const b=await f.dial('v=1&room=oldparty'),bw=await b.next('welcome');
  await a.next('join');
  a.send({t:'shared',s:{round:9}}); await b.next('shared');
  a.send({t:'keep',s:{checkpoint:4}});await b.next('kept'); await a.ping();
  await withLock('game:'+f.g.id, async()=>{});assert.deepEqual(await loadWorld(f.g.id,'live:oldparty'),{checkpoint:4});
  const v2=await saveVersion(f.g.id,'export default {title:"new"};','release 2');await publish(f.g.id,v2);
  const fresh=await f.dial('v=2&room=oldparty'),fw=await fresh.next('welcome');
  assert.deepEqual(fw.players,[]);assert.deepEqual(fw.shared,{});
  assert.equal(f.rooms.snapshot(f.g.id,2).online,1);
  await assert.rejects(f.dial('v=1&room=oldparty'),/403/);
  await assert.rejects(f.dial('v=1&room=otherparty',bw.resume),/403/);
  f.access.allowed=false;
  await assert.rejects(f.dial('v=1&room=oldparty',bw.resume),/403/);
  f.access.allowed=true;
  await b.shut();await a.next('leave');
  const back=await f.dial('v=1&room=oldparty',bw.resume),backW=await back.next('welcome');
  assert.equal(backW.id,bw.id);assert.deepEqual(backW.shared,{round:9});assert.equal(backW.hostId,aw.id);
  fresh.send({t:'keep',s:{new:1}});await fresh.ping();
  await withLock('game:'+f.g.id, async()=>{});
  a.send({t:'keep',s:{old:99}});await back.next('kept');await a.ping();
  await withLock('game:'+f.g.id, async()=>{});
  assert.deepEqual(await loadWorld(f.g.id,'live:oldparty'),{new:1});
  await unpublish(f.g.id);
  await assert.rejects(f.dial('v=1&room=oldparty',backW.resume),/403/);
});

test('refresh receipt validates scope, token, expiry and finite position; invite links contain no credentials',()=>{
  const token='a'.repeat(24),r={scope:'test',token,time:1000,at:{x:1,y:2,z:3,yaw:4}};
  assert.deepEqual(parseRoomReceipt(JSON.stringify(r),'test',1001),r);
  assert.equal(parseRoomReceipt(JSON.stringify(r),'different',1001),null);
  assert.equal(parseRoomReceipt(JSON.stringify(r),'test',31000),null);
  assert.equal(parseRoomReceipt(JSON.stringify({...r,token:'bad'}),'test',1001),null);
  assert.equal(parseRoomReceipt(JSON.stringify({...r,at:{x:'1'}}),'test',1001)?.at,undefined);
  assert.equal(roomInvitePath('game','',3,5),'/p/game?seat=3&release=5');
  assert.equal(roomInvitePath('game','private1',3,5),'/p/game?room=private1&release=5');
  assert.equal(roomInvitePath('game','?r=secret',3,5),'/p/game?seat=3&release=5');
});
