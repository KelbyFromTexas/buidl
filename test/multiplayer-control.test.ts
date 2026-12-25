import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGame, publish, setHosting, saveVersion } from '../server/store.ts';
import { createMultiplayerControl, localRelayProvider, type Match } from '../server/multiplayer-control.ts';
import { loadWorld } from '../server/players.ts';
import { withLock } from '../server/files.ts';

const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function until(ok:()=>boolean){for(let i=0;i<300;i++){if(ok())return;await sleep(5);}throw Error('condition timeout');}
async function connect(match:Match,protocol=match.protocol,extra=''){
 const ws=new WebSocket(match.endpoint+extra,protocol?[protocol]:[],{headers:{Origin:'http://app.example'}});const seen:any[]=[];
 ws.on('message',m=>seen.push(JSON.parse(String(m))));
 await new Promise<void>((r,j)=>{ws.once('open',r);ws.once('error',j);});
 ws.send(JSON.stringify({t:'hello',name:'Test'}));
 async function next(type:string){await until(()=>seen.some(x=>x.t===type));return seen.splice(seen.findIndex(x=>x.t===type),1)[0];}
 const welcome=await next('welcome');
 return {ws,welcome,next,send:(v:unknown)=>ws.send(JSON.stringify(v)),async close(){const c=once(ws,'close');ws.close();await c;}};
}

test('dedicated relay provisioning, region capacity, one-use tickets, drained world migration and restart', {timeout:15000},async t=>{
 const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-managed-room-'));process.env.DATA_DIR=dir;
 const game=await createGame({ownerId:'owner',title:'Managed world',template:'blank'});await publish(game.id);await setHosting(game.id,{maxPlayers:2,access:'open'});
 const other=await createGame({ownerId:'owner',title:'Other game',template:'blank'});await publish(other.id);
 const file=path.join(dir,'operator','allocations.json');let permitted=true,now=1000;
 const provider=localRelayProvider({allowedOrigins:new Set(['http://app.example']),mayPlay:async()=>permitted});
 const options={provider,regions:['east','west'],maxWorkers:2,idleMs:1000,ticketMs:200,now:()=>now,file};
 let control=await createMultiplayerControl(options);await assert.rejects(createMultiplayerControl(options),/already owns/);const wires:WebSocket[]=[];
 t.after(async()=>{for(const w of wires)w.terminate();await control.close();if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true});});
 const request={game:game.id,revision:1,regions:['east','west']};
 const a=await control.match(request),b=await control.match(request),c=await control.match(request);
 assert.equal(a.allocationId,b.allocationId);assert.notEqual(a.allocationId,c.allocationId);assert.equal(a.region,'east');assert.notEqual(a.endpoint,c.endpoint);
 assert.equal(control.status().length,2);assert.ok(!a.endpoint.includes(a.protocol));
 await assert.rejects(control.match({game:other.id,revision:1,regions:['west']}),/capacity/i);
 await assert.rejects(connect(c,a.protocol),/403/); // wrong relay
 await assert.rejects(connect(a,''),/403/); // no ticket
 await assert.rejects(connect(a,a.protocol,'&room=secret'),/403/); // no private-room bypass
 permitted=false;await assert.rejects(connect(a),/403/);permitted=true;
 const p=await connect(a);wires.push(p.ws);assert.equal(p.welcome.resume,undefined);assert.equal(p.welcome.hostId,p.welcome.id);
 await assert.rejects(connect(a),/403/); // spent ticket
 const q=await connect(b);wires.push(q.ws);assert.equal(q.welcome.hostId,p.welcome.id);await p.next('join');
 p.send({t:'keep',s:{settlement:7}});assert.deepEqual((await q.next('kept')).s,{settlement:7});
 await withLock('game:'+game.id,async()=>{});assert.deepEqual(await loadWorld(game.id,`managed:${a.allocationId}`),{settlement:7});
 await assert.rejects(control.migrate(a.allocationId,'west'),/Drain/);
 await control.drain(a.allocationId);assert.equal(control.status().find(x=>x.id===a.allocationId)?.phase,'draining');
 await assert.rejects(control.match({...request,worldId:a.allocationId}),/draining/);
 await q.close();await p.next('leave');await p.close();await until(()=>control.status().find(x=>x.id===a.allocationId)?.occupied===0);
 now+=300;await assert.rejects(connect(c),/403/); // expiry
 await control.reconcile();assert.equal(control.status().find(x=>x.id===a.allocationId)?.phase,'stopped');
 await control.migrate(a.allocationId,'west');const d=await control.match({...request,regions:['west'],worldId:a.allocationId});
 assert.equal(d.generation,a.generation+1);assert.equal(d.region,'west');
 const reconnect=await connect(d);wires.push(reconnect.ws);assert.deepEqual(reconnect.welcome.kept,{settlement:7});assert.equal(reconnect.welcome.resumed,false);
 await reconnect.close();await until(()=>control.status().find(x=>x.id===a.allocationId)?.occupied===0);
 await control.close();const journal=await readFile(file,'utf8');assert.ok(!journal.includes(a.protocol));assert.ok(!journal.includes(d.protocol));
 control=await createMultiplayerControl(options);const e=await control.match({...request,regions:['west'],worldId:a.allocationId});assert.equal(e.generation,d.generation+1);
 const restored=await connect(e);wires.push(restored.ws);assert.deepEqual(restored.welcome.kept,{settlement:7});await restored.close();
 // A new published revision is a separate allocation, not a route to an old save.
 const v2=await saveVersion(game.id,'export default {}','new');await publish(game.id,v2);
 await assert.rejects(control.match(request),/current open release/);
 await assert.rejects(control.match({game:game.id,revision:v2,regions:['west'],worldId:a.allocationId}),/unavailable/);
});

test('configured region ordering falls back only within allowed regions; idle cleanup and provisioning failures bounded',{timeout:10000},async t=>{
 const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-managed-budget-'));process.env.DATA_DIR=dir;
 const game=await createGame({ownerId:'owner',title:'Co-op',template:'blank'});await publish(game.id);await setHosting(game.id,{maxPlayers:1,access:'open'});
 let now=1000;const launches:string[]=[],stopped:string[]=[];let fail=true;
 const provider={async launch(spec:any){launches.push(spec.region);if(fail){fail=false;throw Error('provider unavailable');}return {endpoint:'ws://127.0.0.1/fixture',async stop(){stopped.push(spec.id);}}}};
 const control=await createMultiplayerControl({provider,regions:['east','west'],maxWorkers:1,idleMs:200,ticketMs:100,pollMs:100,now:()=>now,file:path.join(dir,'alloc.json')});
 t.after(async()=>{await control.close();if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true});});
 const req={game:game.id,revision:1,regions:['east','west']};
 await assert.rejects(control.match({...req,regions:['outside']}),/Invalid region/);await assert.rejects(control.match(req),/provider unavailable/);
 assert.equal(control.status()[0]!.phase,'stopped');const first=await control.match({...req,regions:['west']});
 assert.equal(first.region,'west');await assert.rejects(control.match(req),/capacity/i);
 now+=101;const fallback=await control.match(req);assert.equal(fallback.allocationId,first.allocationId);assert.equal(fallback.region,'west');
 now+=205;await until(()=>control.status().find(x=>x.id===first.allocationId)?.phase==='stopped');assert.equal(stopped.length,1);assert.equal(control.status().find(x=>x.id===first.allocationId)?.phase,'stopped');
 const renewed=await control.match(req);assert.equal(renewed.region,'east');assert.deepEqual(launches,['east','west','east']);
});
