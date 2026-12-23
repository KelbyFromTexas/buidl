import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { startBeaconServer } from '../portable/demo/server.mjs';
import { applyUpdate } from '../portable/net/index.mjs';
import { makeWorld, stepBeacon } from '../portable/demo/game.mjs';
import { validatePortablePackage, testDeterminism } from '../portable/tooling/index.mjs';

const moving={moveX:0,moveZ:-1,interact:false};
const charging={moveX:0,moveZ:0,interact:true};
const entity=(snapshot:any,id:string)=>snapshot.entities.find((e:any)=>e.id===id).components;
async function client(port:number,resume?:string){
  const ws=new WebSocket('ws://127.0.0.1:'+port+'/socket');
  let view:any=null,welcome:any, seq=0;
  const signals=new Set<()=>void>();let error:any, closed=false;
  const acks:any[]=[];
  const notify=()=>{for(const f of signals)f();};
  ws.on('message',raw=>{
    try{
      const m=JSON.parse(String(raw));
      if(m.type==='welcome'){welcome=m;seq=m.lastSequence;view=applyUpdate(null,m.packet);}
      if(m.type==='state')view=applyUpdate(view,m.packet);
      if(m.type==='ack'){seq=m.lastSequence;acks.push(m);}
      if(m.type==='error')error=new Error(m.code);
    }catch(e){error=e;}
    notify();
  });
  ws.on('error',e=>{error=e;notify();});ws.on('close',()=>{closed=true;notify();});
  function waitFor(condition:()=>boolean){
    return new Promise<void>((resolve,reject)=>{
      const listener=()=>{if(error)return finish(error);if(condition())finish();else if(closed)finish(Error('closed before condition'));};
      const timeout=setTimeout(()=>finish(Error('client timeout')),5000);
      function finish(e?:any){clearTimeout(timeout);signals.delete(listener);if(e)reject(e);else resolve();}
      signals.add(listener);listener();
    });
  }
  ws.once('open',()=>ws.send(JSON.stringify({type:'join',resume:resume??null})));
  await waitFor(()=>!!welcome);
  return {
    id:welcome.player,resume:welcome.resume,get snapshot(){return view.snapshot;},
    waitTick:(tick:number)=>waitFor(()=>view?.snapshot.tick>=tick),
    async input(controls:object){
      const n=acks.length;ws.send(JSON.stringify({type:'input',seq:seq+1,tick:view.snapshot.tick,controls}));
      await waitFor(()=>acks.length>n);return acks.at(-1);
    },
    close:()=>new Promise<void>(resolve=>{if(closed)return resolve();ws.once('close',()=>resolve());ws.close();})
  };
}
test('two independent WebSocket clients move, charge the same beacon, reconnect, and persist the gate across host restart', {timeout:15000},async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'portable-beacon-'));
  let host=await startBeaconServer({port:0,dataDir:dir,manual:true});
  const clients:any[]=[];
  try{
    const a=await client(host.port);clients.push(a);const b=await client(host.port);clients.push(b);
    assert.equal(a.id,'p1');assert.equal(b.id,'p2');
    assert.ok(!entity(a.snapshot,'p2').control);assert.ok(!('owner' in entity(b.snapshot,'p1').player));
    assert.equal((await a.input(moving)).ok,true);assert.equal((await b.input(moving)).ok,true);
    host.advance(20);await Promise.all([a.waitTick(20),b.waitTick(20)]);
    assert.equal(entity(a.snapshot,'p1').player.z,700);assert.deepEqual(a.snapshot,b.snapshot);
    assert.equal((await a.input(charging)).ok,true);assert.equal((await b.input(charging)).ok,true);
    host.advance(1);await Promise.all([a.waitTick(21),b.waitTick(21)]);
    assert.equal(entity(a.snapshot,'beacon').beacon.charge,2);
    host.advance(59);await Promise.all([a.waitTick(80),b.waitTick(80)]);
    assert.equal(entity(a.snapshot,'beacon').beacon.charge,120);assert.equal(entity(b.snapshot,'gate').gate.open,true);
    assert.equal(entity(a.snapshot,'beacon').render.color,'#43f6b9');
    await b.close();
    // Wait for server-side disconnect to be observed before reconnecting.
    for(let i=0;i<100&&host.room.players!==1;i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(host.room.players,1);
    const back=await client(host.port,b.resume);clients.push(back);
    assert.equal(back.id,'p2');assert.equal(entity(back.snapshot,'gate').gate.open,true);
    await host.save();
    await Promise.all(clients.map(c=>c.close()));
    await host.close();
    host=await startBeaconServer({port:0,dataDir:dir,manual:true});
    const fresh=await client(host.port);clients.push(fresh);
    assert.equal(entity(fresh.snapshot,'beacon').beacon.charge,120);assert.equal(entity(fresh.snapshot,'gate').gate.open,true);
  }finally{
    await Promise.all(clients.map(c=>c.close()));await host.close();await rm(dir,{recursive:true,force:true});
  }
});
test('the same portable world inputs replay to the same headless snapshot',()=>{
  const a=makeWorld(),b=makeWorld();
  for(let i=0;i<80;i++) {
    const inputs={p1:i<20?moving:charging,p2:i<20?moving:charging};
    stepBeacon(a,inputs);stepBeacon(b,inputs);
  }
  assert.deepEqual(a.snapshot(),b.snapshot()); assert.equal(entity(a.snapshot(),'gate').gate.open,true);
});
test('Beacon source manifest validates and replay matches after restoration', async () => {
  const root=path.resolve(import.meta.dirname,'../portable');
  const manifest=JSON.parse(await readFile(path.join(root,'demo/game.manifest.json'),'utf8'));
  const files=[{path:'demo/game.mjs',kind:'logic',content:await readFile(path.join(root,'demo/game.mjs'))}];
  const checked=validatePortablePackage(manifest,files,{runtimeModules:['core/index.mjs','player/index.mjs']});
  assert.equal(checked.ok,true, JSON.stringify(checked.issues));
  const replay=testDeterminism({packageDigest:checked.digest,worldFactory:makeWorld,step:(world,_systems,input)=>stepBeacon(world,input),inputs:Array.from({length:80},(_,i)=>({p1:i<20?moving:charging,p2:i<20?moving:charging}))});
  assert.equal(replay.ok,true,JSON.stringify(replay));
});
