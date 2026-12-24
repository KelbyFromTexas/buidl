import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { DraftRoomReconnect } from '../web/src/draft-room-reconnect.ts';
import { createGame } from '../server/store.ts';
import { createRooms } from '../server/rooms.ts';

const TOKEN='a'.repeat(24), SECOND='b'.repeat(24);
test('draft authority waits for verified welcome, freezes while disconnected, sends hello only and never drops user pause',()=>{
  const room=new DraftRoomReconnect();
  assert.equal(room.paused(false),true);
  assert.equal(room.canRelay('hello'),true);
  for(const type of ['state','shared','keep','event','resync']) assert.equal(room.canRelay(type),false);
  room.welcome(TOKEN);
  assert.equal(room.paused(false),false);
  assert.equal(room.paused(true),true);
  assert.equal(room.canRelay('shared'),true);
  assert.equal(room.disconnected(1006,1000),500);
  assert.equal(room.paused(false),true); assert.equal(room.canRelay('event'),false);
  assert.deepEqual(room.protocols(),['genie.room.v1','genie.resume.'+TOKEN]);
  assert.deepEqual(room.protocols(true),['genie.room.v1']);
  // A TCP open or retry has no authority. Only the fresh welcome restores it.
  assert.equal(room.canConnect(1500),true);
  assert.equal(room.paused(false),true);
  room.welcome(SECOND);
  assert.equal(room.paused(false),false);
  assert.deepEqual(room.protocols(),['genie.room.v1','genie.resume.'+SECOND]);
  assert.equal(room.disconnected(1006,2000),500);
});

test('failed handshakes are bounded by both the connection grace and retry count, fresh admission is explicit',()=>{
  const room=new DraftRoomReconnect();
  room.welcome(TOKEN);
  assert.equal(room.disconnected(1006,0),500);
  assert.equal(room.disconnected(1006,500),1000);
  assert.equal(room.disconnected(1006,1500),2000);
  assert.equal(room.disconnected(1006,29500),500);
  assert.equal(room.handshakeTimeout(29500),500);
  assert.equal(room.canConnect(30000),false);
  assert.equal(room.status,'expired');
  assert.equal(room.retry(30001),false);
  assert.deepEqual(room.protocols(),['genie.room.v1','genie.resume.'+TOKEN]);
  assert.equal(room.retry(30001,true),true);
  assert.deepEqual(room.protocols(),['genie.room.v1']);
  assert.equal(room.paused(false),true);
  for(let i=0;i<9;i++) assert.ok(room.disconnected(1006,30002+i)!>0);
  assert.equal(room.disconnected(1006,30011),null);
  assert.equal(room.status,'unavailable');
  assert.equal(room.canConnect(30012),false);
  assert.equal(room.retry(30012),true);
  assert.equal(room.disconnected(4000,30015),null);
  assert.equal(room.status,'full'); assert.equal(room.retry(30016),true);
  room.welcome(TOKEN);
  assert.equal(room.disconnected(4004,40000),null); assert.equal(room.status,'expired');
});

test('actual draft room accepts header continuity, returns same id and shared state; expired token never silently joins a fresh seat',{timeout:10000},async t=>{
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-draft-reconnect-'));process.env.DATA_DIR=dir;
  const game=await createGame({ownerId:'owner',title:'Draft reconnect',template:'blank'}); const key='draft-key';
  const rooms=createRooms({allowedOrigins:new Set(['http://app.example']),checkDraftKey:(id,k)=>id===game.id&&k===key,
    mayPlay:async()=>true,resumeTimeoutMs:500,socketsPerIp:15,socketsPerIpPerRoom:15});
  const server=createServer(); server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const url='ws://127.0.0.1:'+(server.address() as any).port+'/ws?g='+game.id+'&v=draft&k='+key;
  const all:WebSocket[]=[];
  t.after(async()=>{for(const ws of all)ws.terminate();rooms.close();await new Promise<void>(r=>server.close(()=>r())); if (previous===undefined) delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true});});
  const send=(ws:WebSocket,m:unknown)=>ws.send(JSON.stringify(m));
  const connect=async(policy:DraftRoomReconnect,allowExpired=false)=>{
    const ws=new WebSocket(url,policy.protocols(),{headers:{Origin:'http://app.example'}});all.push(ws);
    const packets:any[]=[];ws.on('message',raw=>packets.push(JSON.parse(String(raw))));
    const open=once(ws,'open');const close=once(ws,'close');
    await open; send(ws,{t:'hello',name:'Draft creator'});
    if(allowExpired){const [code]=await close;assert.equal(code,4004);return null;}
    for(let i=0;i<100;i++){const w=packets.find(p=>p.t==='welcome');if(w){policy.welcome(w.resume);return {ws,w,packets};}await new Promise(r=>setTimeout(r,5));}
    throw Error('Draft welcome missing');
  };
  const policy=new DraftRoomReconnect();
  const a=(await connect(policy))!;
  send(a.ws,{t:'shared',s:{score:17}});send(a.ws,{t:'ping',c:11});
  for(let i=0;i<100&&!a.packets.some(p=>p.t==='pong');i++) await new Promise(r=>setTimeout(r,5));
  assert.ok(a.packets.some(p=>p.t==='pong'));
  const dropped=once(a.ws,'close');a.ws.terminate();await dropped;policy.disconnected(1006,Date.now());
  const b=(await connect(policy))!;
  assert.equal(b.w.id,a.w.id); assert.deepEqual(b.w.shared,{score:17});assert.equal(b.w.resumed,true);
  assert.equal(new URL(url).searchParams.has('r'),false);
  const droppedAgain=once(b.ws,'close');b.ws.terminate();await droppedAgain;policy.disconnected(1006,Date.now());
  await new Promise(r=>setTimeout(r,650));
  await connect(policy,true);
  policy.disconnected(4004,Date.now());assert.equal(policy.retry(Date.now()),false);
  assert.equal(policy.retry(Date.now(),true),true);
  const c=(await connect(policy))!;assert.notEqual(c.w.id,b.w.id); assert.equal(c.w.resumed,false);
});
