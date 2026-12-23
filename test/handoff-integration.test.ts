// Integrates the actual runtime, frame parser and WebSocket room. A local fixture
// is used because the production Buidlboarding game's private source/save isn't in git.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {WebSocket} from 'ws';
import * as THREE from 'three';
import {createRooms} from '../server/rooms.ts';
import {createGame} from '../server/store.ts';
import {createWorld,step} from '../engine/runtime.js';
import {captureHandoff,restoreHandoff,markHandoffBaseline} from '../engine/handoff.js';
import {parseFrameMessage} from '../web/src/protocol.ts';

const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
function fixtureGame(speed:number){
 let laps=0;
 return {
   setup(world:any){
     world.controller.speed=speed;
     world.shared={score:0};
     world.thing('board-ball',{make:()=>new THREE.Mesh(new THREE.SphereGeometry(.4),new THREE.MeshBasicMaterial()),carry:true});
   },
   lap(){laps++},
   laps(){return laps},
   captureHandoff(){return {laps}},
   restoreHandoff(_world:any,data:any){laps=data.laps},
 };
}
test('actual joined draft socket plus versioned runtime snapshot carries a moving game into new code without another join', {timeout:8000},async t=>{
 const before=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'buidl-handoff-integration-'));
 process.env.DATA_DIR=dir;
 const game=await createGame({ownerId:'owner',title:'Boarding handoff fixture',template:'blank'});
 const rooms=createRooms({allowedOrigins:new Set(['http://app.example']),checkDraftKey:(id,key)=>id===game.id&&key==='test-key',mayPlay:async()=>true,socketsPerIp:10,socketsPerIpPerRoom:10});
 const app=createServer((_req,res)=>res.end('ok'));
 app.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
 await new Promise<void>(r=>app.listen(0,'127.0.0.1',r));
 const url='ws://127.0.0.1:'+(app.address() as any).port+'/ws?g='+game.id+'&v=draft&k=test-key';
 const sockets:WebSocket[]=[];
 t.after(async()=>{for(const s of sockets)s.terminate();rooms.close();await new Promise<void>(r=>app.close(()=>r()));if(before===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=before;await rm(dir,{recursive:true,force:true});});
 async function connect(name:string){
   const ws=new WebSocket(url,{headers:{Origin:'http://app.example'}}),inbox:any[]=[];sockets.push(ws);
   ws.on('message',raw=>inbox.push(JSON.parse(String(raw))));
   await new Promise<void>((r,j)=>{ws.once('open',r);ws.once('error',j)});
   const send=(m:any)=>ws.send(JSON.stringify(m));
   async function next(type:string,match:(m:any)=>boolean=()=>true){
     for(let i=0;i<200;i++){const n=inbox.findIndex(m=>m.t===type&&match(m));if(n>=0)return inbox.splice(n,1)[0];await wait(5);}
     throw Error('No '+type+' in '+JSON.stringify(inbox));
   }
   send({t:'hello',name});return {ws,inbox,send,next,welcome:await next('welcome')};
 }
 const host=await connect('Boarder'),peer=await connect('Friend');
 await host.next('join');
 const hostId=host.welcome.id;
 assert.equal(peer.welcome.hostId,hostId);
 let now=10;
 const v1=fixtureGame(7),old=createWorld({THREE,headless:true,player:{id:'local',name:'Boarder'},transport:host.send,now:()=>now});
 v1.setup(old);markHandoffBaseline(old,v1);old.receive(host.welcome);
 old.receive({t:'join',player:{id:peer.welcome.id,name:'Friend',state:null}});
 old.me.pos.set(8,2,4);old.me.vel.set(3,1,-2);old.me.yaw=.7;old.me.pitch=-.3;old.me.onGround=false;
 old.me.data.lap=4;v1.lap();v1.lap();old.shared.score=23;
 const ball=old.things.get('board-ball')!;Object.assign(ball.state,{x:5,y:1,z:2,vx:1.5,vy:0,vz:0,by:''});
 old.camera.position.set(8,6,10);
 // Let the actual room receive the old host's shared score, then capture precise local state.
 host.send({t:'shared',s:{score:23}});await peer.next('shared');
 const captured=captureHandoff(old,v1);
 const wire=parseFrameMessage({genie:1,type:'handoff-state',id:'fixture-swap',state:captured});
 assert(wire?.type==='handoff-state');
 // Candidate setup uses new instructions but joins no socket. Reuse room authorization.
 const v2=fixtureGame(17),candidate=createWorld({THREE,headless:true,player:{id:'local',name:'Boarder'},transport:host.send,now:()=>now});
 v2.setup(candidate);markHandoffBaseline(candidate,v2);
 host.send({t:'resync',nonce:'fixture-swap'});
 const welcome=await host.next('welcome',m=>m.handoff==='fixture-swap');
 assert.equal(welcome.id,hostId);assert.equal(welcome.hostId,hostId);assert.equal(welcome.shared.score,23);assert(!('resume' in welcome));
 candidate.receive(welcome);
 restoreHandoff(candidate,v2,wire.state);
 assert.equal(candidate.me.id,hostId);
 assert.deepEqual(candidate.me.pos.toArray(),old.me.pos.toArray());
 assert.deepEqual(candidate.me.vel.toArray(),old.me.vel.toArray());
 assert.equal(candidate.me.yaw,old.me.yaw);
 assert.equal(candidate.me.data.lap,4);
 assert.equal(candidate.shared.score,23);
 assert.equal(v2.laps(),2);
 assert.equal(candidate.controller.speed,17,'new version settings must win');
 assert.equal(candidate.things.get('board-ball')!.state.x,5);
 // The old world is no longer stepped. New version uses the same connection and host seat.
 now+=1;candidate.shared.score=24;step(candidate,v2,1/60);
 const stateMsg=await peer.next('shared',m=>m.s?.score===24);
 assert.equal(stateMsg.s.score,24);
 peer.send({t:'ping',c:123});await peer.next('pong');
 assert(!peer.inbox.some(m=>['join','leave','host'].includes(m.t)),'no peer-visible room disruption');
 assert.equal(sockets.length,2);
});
