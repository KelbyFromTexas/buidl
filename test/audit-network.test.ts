import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createRooms } from '../server/rooms.ts';
import { createRelay } from '../server/relay.ts';
import { createGame, publish, setHosting } from '../server/store.ts';
import { withLock } from '../server/files.ts';
import worker from '../cloudflare/worker.js';

test('front door preserves the configured upstream origin', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('ok'));
  const res = await worker.fetch(new Request('https://front.example//other.example/x?q=1'), { UPSTREAM:'https://origin.example', PROXY_SECRET:'test' });
  assert.equal(res.status, 200);
  const [url, init] = fetch.mock.calls[0]!.arguments as any;
  assert.equal(new URL(url).origin,'https://origin.example');
  assert.equal(new URL(url).pathname,'//other.example/x');
  assert.equal(init.headers.get('x-genie-proxy'),'test');
});
async function fixture(t: any, cap: number, ipLimit: number, mayPlay = async () => true) {
  const old = process.env.DATA_DIR, dir = await mkdtemp(path.join(tmpdir(),'buidl-network-'));
  process.env.DATA_DIR = dir;
  const sockets: WebSocket[] = [];
  const rooms = createRooms({allowedOrigins:new Set(), checkDraftKey:()=>true, mayPlay, socketsPerIp:ipLimit,socketsPerIpPerRoom:ipLimit});
  const server = createServer();
  t.after(async()=>{ for(const ws of sockets) ws.terminate(); rooms.close(); await new Promise<void>(r=>server.close(()=>r())); if(old===undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR=old; await rm(dir,{force:true,recursive:true}); });
  const g = await createGame({ownerId:'owner',title:'Network audit',template:'blank'});
  await setHosting(g.id,{maxPlayers:cap,access:'open'}); await publish(g.id);
  server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const base = 'ws://127.0.0.1:'+ (server.address() as any).port + '/ws?g=' + g.id + '&v=live';
  const open = (extra='') => {
    const ws = new WebSocket(base+extra); sockets.push(ws);
    const welcome = new Promise<any>((resolve,reject)=>{ws.once('error',reject);ws.once('close',code=>reject(Error('closed '+code)));ws.once('open',()=>ws.send(JSON.stringify({t:'hello',name:'P'})));ws.once('message',d=>resolve(JSON.parse(String(d))));});
    return { ws, welcome };
  };
  return {g, dir, open, rooms};
}
function ping(ws: WebSocket) { return new Promise<void>((resolve,reject)=>{const handle=(d:any)=>{if(JSON.parse(String(d)).t==='pong'){ws.off('message',handle);resolve();}};ws.on('message',handle);ws.once('close',()=>reject(Error('closed before pong')));ws.send(JSON.stringify({t:'ping',c:1}));}); }
test('live resume replaces a player in their full room and a spectator cannot evict them',{timeout:5000},async t=>{
  const f=await fixture(t,1,16); const first=f.open(), a=await first.welcome;
  first.ws.send(JSON.stringify({t:'shared',s:{round:5}})); await ping(first.ws);
  const back=f.open('&r='+a.resume), b=await back.welcome;
  assert.equal(b.id,a.id); assert.deepEqual(b.shared,{round:5});
  const watch=f.open('&watch=1&r='+b.resume), w=await watch.welcome; assert.equal(w.watching,true);
  await ping(back.ws);
  assert.deepEqual(f.rooms.snapshot(f.g.id,1).rooms,[{seat:1,players:1}]);
});
test('concurrent upgrades reserve IP capacity before world loading',{timeout:5000},async t=>{
  let arrives=0, releaseBoth!:()=>void; const both=new Promise<void>(r=>releaseBoth=r);
  const f=await fixture(t,24,1,async()=>{if(++arrives===2)releaseBoth();await both;return true;});
  const world=path.join(f.dir,'worlds',f.g.id,createHash('sha256').update('live').digest('hex').slice(0,32)+'.json');
  let unblock!:()=>void, started!:()=>void; const locked=new Promise<void>(r=>started=r), gate=new Promise<void>(r=>unblock=r);
  const hold=withLock(world,async()=>{started();await gate;}); await locked;
  const a=f.open(), b=f.open(); const settled=Promise.allSettled([a.welcome,b.welcome]);
  try { await both; await new Promise(r=>setImmediate(r)); } finally { unblock(); await hold; }
  const results=await settled; assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const refused=results.find(r=>r.status==='rejected') as PromiseRejectedResult; assert.match(String(refused.reason),/429/);
});
test('relay streams status and first chunk and aborts upstream when visitor drops',{timeout:5000},async t=>{
 let abortSeen!:()=>void; const aborted=new Promise<void>(r=>abortSeen=r);
 const relay=createRelay(async (route, init, ip)=>{
  assert.equal(route,'/api/games/abcdefghij/wish'); assert.equal(ip,'local-test'); assert.equal(init.method,'POST');
  return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('first'));init.signal!.addEventListener('abort',()=>{abortSeen();c.error(new Error('closed'));},{once:true});}}),{headers:{'content-type':'text/event-stream'}});
 });
 const server=createServer(); server.on('upgrade',(req,socket,head)=>relay.upgrade(req,socket,head));
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const ws=new WebSocket('ws://127.0.0.1:'+ (server.address() as any).port +'/relay',{headers:{'x-forwarded-for':'local-test'}});
 t.after(async()=>{ws.terminate();relay.close();await new Promise<void>(r=>server.close(()=>r()));});
 const first=new Promise<string>((resolve,reject)=>{const chunks:string[]=[];ws.once('error',reject);ws.once('open',()=>ws.send(JSON.stringify({path:'/api/games/abcdefghij/wish',headers:{},body:'{}'})));ws.on('message',d=>{chunks.push(String(d));if(chunks.length===2){assert.equal(JSON.parse(chunks[0]!).status,200);resolve(chunks[1]!);}});});
 assert.equal(await first,'first'); ws.close(); await aborted;
});
