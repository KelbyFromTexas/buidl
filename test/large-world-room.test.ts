// 51km-world coordinates need no wider wire format or proximity relay.
// A room's host remains responsible for global simulation, even when its
// renderer locally hides a far-away peer or decorative thing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGame } from '../server/store.ts';
import { createRooms } from '../server/rooms.ts';
import { DraftRoomReconnect } from '../web/src/draft-room-reconnect.ts';

test('real draft WS room relays global state/events and resync/reconnect retains absolute positions at opposite 51km corners',{timeout:10000},async t=>{
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-large-room-')); process.env.DATA_DIR=dir;
  const game=await createGame({ownerId:'owner',title:'Large world room',template:'blank'}),key='test-large-key';
  const rooms=createRooms({allowedOrigins:new Set(['http://app.example']),checkDraftKey:(id,k)=>id===game.id&&k===key,
    mayPlay:async()=>true,socketsPerIp:10,socketsPerIpPerRoom:10});
  const server=createServer();
  server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const url='ws://127.0.0.1:'+(server.address() as any).port+'/ws?g='+game.id+'&v=draft&k='+key;
  const all:WebSocket[]=[];
  t.after(async()=>{for(const ws of all)ws.terminate();rooms.close();await new Promise<void>(r=>server.close(()=>r()));if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true});});
  const delay=(ms:number)=>new Promise(r=>setTimeout(r,ms));
  async function dial(policy:DraftRoomReconnect,name:string) {
    const ws=new WebSocket(url,policy.protocols(),{headers:{Origin:'http://app.example'}});all.push(ws);
    const packets:any[]=[];ws.on('message',raw=>packets.push(JSON.parse(String(raw))));
    await once(ws,'open');
    const send=(m:unknown)=>ws.send(JSON.stringify(m));
    const next=async(kind:string,match:(m:any)=>boolean=()=>true)=>{
      for(let i=0;i<200;i++){
        const n=packets.findIndex(m=>m.t===kind&&match(m));if(n>=0)return packets.splice(n,1)[0];
        await delay(5);
      }
      throw Error('Missing '+kind+' '+JSON.stringify(packets));
    };
    send({t:'hello',name});const welcome=await next('welcome');policy.welcome(welcome.resume);return {ws,packets,send,next,welcome};
  }
  const hp=new DraftRoomReconnect(),gp=new DraftRoomReconnect();
  const host=await dial(hp,'Host'),guest=await dial(gp,'Guest');
  await host.next('join'); const hostId=host.welcome.id,guestId=guest.welcome.id;
  const hostPose=[-25440.12,23.45,25440.01], guestPose=[25440.77,15.25,-25440.09];
  host.send({t:'state',s:{p:hostPose,y:0,d:{zone:'west'}}});
  assert.deepEqual((await guest.next('state')).s.p,hostPose);
  guest.send({t:'state',s:{p:guestPose,y:1,d:{zone:'east'}}});
  assert.deepEqual((await host.next('state')).s.p,guestPose);
  host.send({t:'shared',s:{globalQuest:'active'}});assert.equal((await guest.next('shared')).s.globalQuest,'active');
  host.send({t:'event',name:'#things',data:[['beacon-west',{x:hostPose[0],y:hostPose[1],z:hostPose[2]}]]});
  assert.deepEqual((await guest.next('event',m=>m.name==='#things')).data,[['beacon-west',{x:hostPose[0],y:hostPose[1],z:hostPose[2]}]]);
  guest.send({t:'event',name:'#act',to:hostId,data:['beacon-west','signal',{source:guestPose}]});
  assert.deepEqual((await host.next('event',m=>m.name==='#act')).data[2].source,guestPose);
  // A staged hot update receives the same absolute room snapshot, not the
  // client's local rebased camera-space positions.
  host.send({t:'resync',nonce:'large-corner'});const snapshot=await host.next('welcome',m=>m.handoff==='large-corner');
  assert.equal(snapshot.id,hostId);assert.equal(snapshot.hostId,hostId);
  assert.deepEqual(snapshot.players.find((p:any)=>p.id===guestId).state.p,guestPose);
  assert.equal(snapshot.shared.globalQuest,'active');assert.equal(Object.hasOwn(snapshot,'resume'),false);
  const closed=once(guest.ws,'close');guest.ws.terminate();await closed;gp.disconnected(1006,Date.now());
  const rejoined=await dial(gp,'Guest');
  assert.equal(rejoined.welcome.id,guestId);assert.equal(rejoined.welcome.resumed,true);
  assert.deepEqual(rejoined.welcome.players.find((p:any)=>p.id===hostId).state.p,hostPose);
  assert.equal(rejoined.welcome.shared.globalQuest,'active');
  assert.equal(new URL(url).searchParams.has('r'),false);
});
