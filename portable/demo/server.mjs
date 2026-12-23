// Localhost-only host adapter for Beacon Together. Not public authenticated hosting.
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { createBeaconRoom } from './room.mjs';
import { PLAYERS, TICK_HZ } from './game.mjs';
import { createSaveService } from '../services/index.mjs';
import { createFileStorage } from '../services/file-storage.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const MAX_PAYLOAD=2048, RESUME_MS=45_000, ROOM='beacon-together';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
export async function startBeaconServer({port=8790,dataDir=path.resolve(here,'../../data/portable-beacon'),webRoot=path.join(here,'dist'),manual=false}={}){
  const saves=createSaveService({storage:createFileStorage(dataDir)});
  const saved=await saves.loadRoom(ROOM);
  const room=createBeaconRoom(saved?.snapshot);
  let saveRevision=saved?.revision??null, savedTick=saved?.snapshot.tick??-1, saving=Promise.resolve(), closing=false, timer, lastError=null;
  const tokens=new Map(), conns=new Map();
  function send(ws,message) {
    if(ws.readyState!==WebSocket.OPEN) return false;
    if(ws.bufferedAmount>1024*1024){ws.close(1013,'Slow connection');return false;}
    ws.send(JSON.stringify(message));return true;
  }
  async function save(){
    const snapshot=room.snapshot();
    const run=saving.catch(()=>{}).then(async()=>{
      if(snapshot.tick<=savedTick)return;
      const result=await saves.saveRoom(ROOM,snapshot,{expectedRevision:saveRevision});
      savedTick=result.snapshot.tick;saveRevision=result.revision;lastError=null;
    });
    saving=run.catch(e=>{lastError=e;});
    return run;
  }
  function broadcast(){
    for(const [ws,connection] of conns){
      if(!connection.seat)continue;
      const packet=room.sync(connection.seat.session,connection.revision);
      if(send(ws,{type:'state',packet,players:room.players}))connection.revision=packet.revision;
    }
  }
  function expire(){
    const now=Date.now();
    for(const [token,seat] of tokens){
      if(seat.ws||now-seat.left<RESUME_MS)continue;
      room.forget(seat.session);tokens.delete(token);
    }
  }
  let complete=room.snapshot().entities.find(e=>e.id==='gate')?.components.gate.open===true;
  function checkGate(){
    const open=room.snapshot().entities.find(e=>e.id==='gate').components.gate.open;
    if(open&&!complete){complete=true;void save().catch(()=>{});}
  }
  function advance(n=1){
    if(!Number.isInteger(n)||n<1||n>600)throw new RangeError('Invalid advance count');
    for(let i=0;i<n;i++)room.advance();
    checkGate();broadcast();
  }
  const root=path.resolve(webRoot);
  const http=createServer(async(req,res)=>{
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);res.end();return;}
    if(req.url==='/health'){res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({ok:!lastError,playerCount:room.players,tick:room.snapshot().tick}));return;}
    try{
      const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      const file=path.resolve(root,pathname==='/'?'index.html':'.'+pathname);
      if(!file.startsWith(root+path.sep)||!types[path.extname(file)]){res.writeHead(404);res.end();return;}
      const info=await stat(file);
      if(!info.isFile()){res.writeHead(404);res.end();return;}
      res.writeHead(200,{'content-type':types[path.extname(file)],'content-length':info.size,'x-content-type-options':'nosniff','cache-control':'no-store','referrer-policy':'no-referrer'});
      if(req.method==='HEAD')res.end();else createReadStream(file).on('error',()=>res.destroy()).pipe(res);
    }catch{res.writeHead(404);res.end('Build the portable demo with npm run portable:build first.');}
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:MAX_PAYLOAD,perMessageDeflate:false});
  http.on('upgrade',(req,socket,head)=>{
    const p=http.address()?.port, origin=req.headers.origin;
    if(req.url!=='/socket'||closing||conns.size>=8||(origin&&origin!=='http://127.0.0.1:'+p&&origin!=='http://localhost:'+p)){
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
    }
    wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req));
  });
  wss.on('connection',ws=>{
    const connection={seat:null,revision:undefined,last:0,count:0};
    conns.set(ws,connection);
    const deadline=setTimeout(()=>ws.close(1008,'Join timed out'),5000);
    deadline.unref();
    ws.on('error',()=>{});
    ws.on('message',raw=>{
      const now=Date.now(); if(now-connection.last>=1000){connection.last=now;connection.count=0;}
      if(++connection.count>70){ws.close(1008,'Too many messages');return;}
      try{
        const msg=JSON.parse(String(raw));if(!msg||typeof msg!=='object'||Array.isArray(msg))throw Error();
        if(!connection.seat){
          if(msg.type!=='join')throw Error();
          expire();
          const resume=typeof msg.resume==='string'?tokens.get(msg.resume):null;
          let seat,result;
          if(resume&&!resume.ws){seat=resume;result=room.resume(seat.session);seat.session=result.session;seat.ws=ws;seat.lastSequence=result.lastSequence;}
          else {
            if(resume?.ws){send(ws,{type:'error',code:'seat-connected'});ws.close(1008,'Seat connected');return;}
            const used=new Set([...tokens.values()].map(s=>s.id));
            const id=PLAYERS.find(k=>!used.has(k));
            if(!id){send(ws,{type:'error',code:'room-full'});ws.close(1008,'Room full');return;}
            result=room.join(id);
            seat={id,session:result.session,token:randomBytes(24).toString('base64url'),ws,lastSequence:result.lastSequence,left:0};
            tokens.set(seat.token,seat);
          }
          connection.seat=seat;connection.revision=result.packet.revision;
          clearTimeout(deadline);
          send(ws,{type:'welcome',player:seat.id,resume:seat.token,lastSequence:seat.lastSequence,packet:result.packet,players:room.players});
          broadcast();return;
        }
        const seat=connection.seat;
        if(msg.type==='input'){
          const result=room.input(seat.session,msg.seq,msg.tick,msg.controls);
          if(result.ok)seat.lastSequence=result.seq;
          send(ws,{type:'ack',...result,lastSequence:seat.lastSequence});
        }else if(msg.type==='sync'){
          const packet=room.sync(seat.session);connection.revision=packet.revision;send(ws,{type:'state',packet,players:room.players});
        }else throw Error();
      }catch{send(ws,{type:'error',code:'bad-message'});}
    });
    ws.on('close',()=>{
      clearTimeout(deadline);conns.delete(ws);
      const seat=connection.seat;
      if(seat?.ws===ws){room.disconnect(seat.session);seat.ws=null;seat.left=Date.now();}
      if(!closing)broadcast();
    });
  });
  try{await new Promise((resolve,reject)=>{http.once('error',reject);http.listen(port,'127.0.0.1',()=>{http.off('error',reject);resolve();});});}
  catch(e){wss.close();throw e;}
  if(!manual){
    let ticks=0;timer=setInterval(()=>{
      expire();
      if(!room.players)return;
      try{
        room.advance();ticks++;checkGate();
        if(ticks%3===0)broadcast();
        if(ticks%(TICK_HZ*2)===0)void save().catch(()=>{});
      }catch(e){lastError=e;clearInterval(timer);}
    },1000/TICK_HZ);
  }
  return {
    port:http.address().port,advance,room,save,
    async close(){
      if(closing)return;closing=true;clearInterval(timer);
      try{await save();}finally{
        for(const ws of conns.keys())ws.terminate();
        await new Promise(resolve=>wss.close(()=>resolve()));
        await new Promise(resolve=>http.close(()=>resolve()));
      }
    }
  };
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.PORTABLE_PORT||8790);
  const host=await startBeaconServer({port,dataDir:process.env.PORTABLE_DATA_DIR});
  console.log('Beacon Together: http://127.0.0.1:'+host.port);
  console.log('Local demo only. Open two separate browser tabs. Ctrl+C saves and stops.');
  let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;try{await host.close();}catch(e){console.error('Save failed:',e.message);process.exitCode=1;}};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
