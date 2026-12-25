// A single operator-owned coordinator. Existing app rooms remain unchanged until
// an operator explicitly instantiates this control plane with a bounded provider.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { dataDir, isId, readJson, withLock, writeAtomic } from './files.ts';
import { getGame } from './store.ts';
import { hostingOf } from './hosting.ts';
import { createRooms, ROOM_CAP } from './rooms.ts';

export const MANAGED_PROTOCOL = 'genie.managed.';
const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const ID = /^[a-f0-9]{24}$/;
const REGION = /^[a-z0-9-]{1,24}$/;
const MAX_WORLDS = 100; // per game, below the existing world-save cap
const MAX_RECORDS = 1000;
const activeControllers = new Set<string>();
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const newId = () => randomBytes(12).toString('hex');
function integer(n: unknown, min: number, max: number): n is number {return Number.isSafeInteger(n) && Number(n)>=min && Number(n)<=max;}
function requireArg(ok: unknown, message: string): asserts ok {if (!ok) throw new Error(message);}

export type Allocation = { id:string; game:string; revision:number; region:string; generation:number; cap:number; phase:'starting'|'ready'|'draining'|'stopped'; lastUsed:number };
export type Grant = { worldKey:string; cap:number; release():void };
export type ProviderWorker = { endpoint:string; stop():Promise<void> };
/** Provider launch is an explicit, trusted capability. Launch must be idempotent
 * by allocation id and generation; stop must await termination and all writes. */
export type RoomProvider = {
  launch(spec: Readonly<Allocation>, admit:(req:IncomingMessage,game:string,revision:number)=>Promise<Grant|null>):Promise<ProviderWorker>;
};
export type Match = { allocationId:string; region:string; generation:number; endpoint:string; protocol:string; expiresAt:number; cap:number };
type Reservation = {allocationId:string;generation:number;expires:number;state:'reserved'|'active'};
type Journal = {version:1; allocations:Allocation[]};

/** The local proof provider launches an actual dedicated HTTP/WebSocket relay on
 * loopback only. It neither runs game code on a dedicated authority nor exposes
 * public provisioning APIs. The app's authorization callback is injected. */
export function localRelayProvider(o:{allowedOrigins:Set<string>;mayPlay(game:string,key:string|null):Promise<boolean>}):RoomProvider {
  return {async launch(spec, admit) {
    const rooms = createRooms({allowedOrigins:o.allowedOrigins, checkDraftKey:()=>false, mayPlay:o.mayPlay,
      managedAdmission:admit, socketsPerIp:ROOM_CAP, socketsPerIpPerRoom:ROOM_CAP});
    const server = createServer((_req,res)=>{res.writeHead(404);res.end();});
    server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
    try {await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});}
    catch(e){rooms.close();throw e;}
    const {port}=server.address() as AddressInfo;
    let stopping:Promise<void>|undefined;
    return {endpoint:`ws://127.0.0.1:${port}/ws?g=${spec.game}&v=${spec.revision}`,
      stop(){return stopping ??= (async()=>{rooms.close();await new Promise<void>((r,j)=>server.close(e=>e?j(e):r()));await withLock(`game:${spec.game}`,async()=>{});})();}};
  }};
}

/** The only public-facing information returned by this operator API is what a
 * trusted broker may give its authenticated player: endpoint + short-lived
 * bearer subprotocol. Tokens are one-use, never written to disk or in URLs. */
export async function createMultiplayerControl(o:{provider:RoomProvider;regions:string[];maxWorkers:number;idleMs?:number;ticketMs?:number;pollMs?:number;file?:string;now?:()=>number;onError?:(error:unknown)=>void}) {
  requireArg(o.regions.length>=1&&o.regions.length<=16&&new Set(o.regions).size===o.regions.length&&o.regions.every(x=>REGION.test(x)), 'Invalid configured regions');
  requireArg(integer(o.maxWorkers,1,64),'Invalid worker budget');
  const idleMs=o.idleMs??60_000,ticketMs=o.ticketMs??10_000,pollMs=o.pollMs??5_000,now=o.now??Date.now;
  requireArg(integer(idleMs,100,86_400_000)&&integer(ticketMs,100,60_000)&&integer(pollMs,100,60_000),'Invalid expiry');
  const file=path.resolve(o.file??path.join(dataDir(),'infrastructure','allocations.json')),lock=`managed-control:${file}`;
  const records=new Map<string,Allocation>(),workers=new Map<string,ProviderWorker>(),reservations=new Map<string,Reservation>();
  let closed=false,closedComplete=false;
  requireArg(!activeControllers.has(file),'Coordinator already owns this journal');activeControllers.add(file);
  try {
  const journal=await readJson<Journal>(file,{version:1,allocations:[]});
  requireArg(journal.version===1&&Array.isArray(journal.allocations)&&journal.allocations.length<=MAX_RECORDS,'Invalid allocation journal');
  for(const r of journal.allocations){
    requireArg(r&&ID.test(r.id)&&isId(r.game)&&integer(r.revision,1,1e9)&&REGION.test(r.region)&&integer(r.generation,1,1e9)&&integer(r.cap,1,ROOM_CAP)&&['starting','ready','draining','stopped'].includes(r.phase)&&integer(r.lastUsed,0,Number.MAX_SAFE_INTEGER)&&!records.has(r.id),'Invalid allocation record');
    // A fresh local coordinator has no live workers. The next launch fences off
    // stale admissions. Durable kept state remains separately in world storage.
    records.set(r.id,{...r,phase:'stopped'});
  }
  }catch(e){activeControllers.delete(file);throw e;}
  const save=()=>writeAtomic(file,JSON.stringify({version:1,allocations:[...records.values()]}));
  const regionSet=new Set(o.regions);
  const sweep=()=>{for(const [token,r] of reservations)if(r.state==='reserved'&&r.expires<=now())reservations.delete(token);};
  const load=(id:string)=>[...reservations.values()].filter(r=>r.allocationId===id).length;
  const used=()=>[...records.values()].filter(r=>r.phase!=='stopped').length;
  async function admit(id:string, generation:number, req:IncomingMessage, game:string, revision:number):Promise<Grant|null>{
    const protocols=String(req.headers['sec-websocket-protocol']??'').split(',').map(x=>x.trim());
    const found=protocols.filter(x=>x.startsWith(MANAGED_PROTOCOL));
    if(found.length!==1||!TOKEN.test(found[0]!.slice(MANAGED_PROTOCOL.length)))return null;
    const key=hash(found[0]!.slice(MANAGED_PROTOCOL.length));
    return withLock(lock,async()=>{
      sweep();const r=records.get(id),lease=reservations.get(key);
      if(closed||!r||r.phase!=='ready'||r.generation!==generation||r.game!==game||r.revision!==revision||!lease||lease.state!=='reserved'||lease.allocationId!==id||lease.generation!==generation)return null;
      lease.state='active';r.lastUsed=now();let released=false;
      return {worldKey:`managed:${id}`,cap:r.cap,release(){if(released)return;released=true;reservations.delete(key);r.lastUsed=now();}};
    });
  }
  async function start(r:Allocation){
    requireArg(used()<o.maxWorkers,'Worker budget exhausted');
    requireArg(regionSet.has(r.region),'Region unavailable');
    requireArg(r.generation<1e9,'Allocation generation exhausted');
    r.generation++;r.phase='starting';r.lastUsed=now();await save();
    try {const generation=r.generation;workers.set(r.id,await o.provider.launch(Object.freeze({...r}),(req,game,revision)=>admit(r.id,generation,req,game,revision)));r.phase='ready';await save();}
    catch(e){
      // A failed launch must not award an admission or escape the capacity cap.
      const worker=workers.get(r.id);if(worker){r.phase='draining';await worker.stop();workers.delete(r.id);}
      r.phase='stopped';await save();throw e;
    }
  }
  async function stop(r:Allocation){
    r.phase='draining';await save();
    requireArg(!load(r.id),'Allocation has live or reserved players');
    await workers.get(r.id)?.stop();workers.delete(r.id);
    r.phase='stopped';r.lastUsed=now();await save();
  }
  async function reconcileLocked(){
    sweep();
    for(const r of records.values()){
      if(r.phase==='draining'&&!load(r.id))await stop(r);
      else if(r.phase==='ready'&&!load(r.id)&&now()-r.lastUsed>=idleMs)await stop(r);
    }
  }
  // Explicitly constructed coordinators perform idle cleanup without any new
  // player requests. Do not enqueue repeated work while an operation is slow.
  let polling=false;
  const timer=setInterval(()=>{
    if(closed||polling)return;polling=true;
    void withLock(lock,async()=>{if(!closed)await reconcileLocked();}).catch(e=>{try{o.onError?.(e);}catch{/* observer cannot stop lifecycle */}}).finally(()=>{polling=false;});
  },pollMs);timer.unref();
  return {
    /** Called by an authenticated operator/broker, not directly by game code. */
    match(input:{game:string;revision:number;regions:string[];worldId?:string}):Promise<Match>{return withLock(lock,async()=>{
      requireArg(!closed,'Coordinator closed');
      requireArg(isId(input.game)&&integer(input.revision,1,1e9),'Invalid game revision');
      requireArg(Array.isArray(input.regions)&&input.regions.length>=1&&input.regions.length<=16&&new Set(input.regions).size===input.regions.length&&input.regions.every(x=>regionSet.has(x)),'Invalid region preference');
      const game=await getGame(input.game);requireArg(game?.live===input.revision&&hostingOf(game).access==='open','Managed relay requires current open release');
      const cap=hostingOf(game).maxPlayers;
      await reconcileLocked();
      let r:Allocation|undefined;
      if(input.worldId!==undefined){
        requireArg(ID.test(input.worldId),'Invalid world allocation');r=records.get(input.worldId);
        requireArg(r&&r.game===input.game&&r.revision===input.revision&&input.regions.includes(r.region),'World allocation unavailable');
        requireArg(r.phase!=='draining'&&r.phase!=='starting'&&load(r.id)<Math.min(cap,r.cap),'World allocation full or draining');
      } else {
        for(const region of input.regions){
          const eligible=[...records.values()].filter(x=>x.game===input.game&&x.revision===input.revision&&x.region===region&&x.phase==='ready'&&load(x.id)<Math.min(x.cap,cap)).sort((a,b)=>load(b.id)-load(a.id)||a.id.localeCompare(b.id));
          if(eligible.length){r=eligible[0];break;}
          if(used()>=o.maxWorkers)continue;
          r=[...records.values()].find(x=>x.game===input.game&&x.revision===input.revision&&x.region===region&&x.phase==='stopped');
          if(r)break;
          if(records.size>=MAX_RECORDS||[...records.values()].filter(x=>x.game===input.game).length>=MAX_WORLDS)continue;
          r={id:newId(),game:input.game,revision:input.revision,region,generation:0,cap,phase:'stopped',lastUsed:now()};records.set(r.id,r);break;
        }
      }
      requireArg(r,'No capacity in requested regions');
      if(r.phase==='stopped'){r.cap=cap;await start(r);}
      requireArg(r.phase==='ready'&&load(r.id)<Math.min(r.cap,cap),'Allocation unavailable');
      const token=randomBytes(24).toString('base64url'),expires=now()+ticketMs;
      reservations.set(hash(token),{allocationId:r.id,generation:r.generation,expires,state:'reserved'});r.lastUsed=now();
      return {allocationId:r.id,region:r.region,generation:r.generation,endpoint:workers.get(r.id)!.endpoint,protocol:MANAGED_PROTOCOL+token,expiresAt:expires,cap:r.cap};
    });},
    /** Draining rejects new admission; reserved tickets are cancelled. Active
     * players stay until departure. World checkpoint writes are flushed on stop. */
    drain(id:string):Promise<void>{return withLock(lock,async()=>{
      requireArg(!closed,'Coordinator closed');const r=records.get(id);requireArg(r,'Unknown allocation');
      if(r.phase==='stopped')return;
      for(const [key,v] of reservations)if(v.allocationId===id&&v.state==='reserved')reservations.delete(key);
      r.phase='draining';await save();await reconcileLocked();
    });},
    /** Idle-only cross-region migration; active gameplay is not transferred.
     * The stable allocation id keeps the same persisted host-owned checkpoint. */
    migrate(id:string,region:string):Promise<void>{return withLock(lock,async()=>{
      requireArg(!closed&&regionSet.has(region),'Invalid migration region');sweep();const r=records.get(id);requireArg(r,'Unknown allocation');
      requireArg(!load(id),'Drain active and reserved seats before migration');
      const game=await getGame(r.game);requireArg(game?.live===r.revision&&hostingOf(game).access==='open','Release no longer eligible');
      if(r.phase!=='stopped')await stop(r);else requireArg(used()<o.maxWorkers,'Worker budget exhausted');
      r.region=region;r.cap=hostingOf(game).maxPlayers;await save();await start(r);
    });},
    reconcile():Promise<void>{return withLock(lock,async()=>{requireArg(!closed,'Coordinator closed');await reconcileLocked();});},
    status(){sweep();return [...records.values()].map(r=>({...r,occupied:load(r.id)}));},
    close():Promise<void>{return withLock(lock,async()=>{if(closedComplete)return;closed=true;clearInterval(timer);reservations.clear();for(const [id,worker] of workers){await worker.stop();workers.delete(id);const record=records.get(id)!;record.phase='stopped';}await save();activeControllers.delete(file);closedComplete=true;});},
  };
}
