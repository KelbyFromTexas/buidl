import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {createDiscovery,type DiscoveryResponse} from '../server/social/discovery.ts';
import type {SocialDeps,SocialRequest} from '../server/social/contracts.ts';
import type {Game} from '../server/store.ts';

const game=(id:string,over:Partial<Game>={}):Game=>({id,title:'Test '+id,ownerId:'private-owner-id',createdAt:1,draft:12,live:2,cover:12,likes:0,hosting:{maxPlayers:8,access:'open'},...over});
function fixture(games:Game[],live=new Map<string,{players:number;rooms:number}>(),recent=new Map<string,number>()){
  const db=new DatabaseSync(':memory:');let maps=0;
  const deps:SocialDeps={db,getGame:async id=>games.find(g=>g.id===id)??null,listGames:async()=>games,
    snapshot:()=>{throw Error('Discovery must not inspect total snapshot or private room data');},
    publicActivity:()=>{maps++;return live;},recentActivity:()=>recent,recordActivity:()=>{},blocked:()=>false,contactable:()=>true};
  const discovery=createDiscovery(deps,()=>12345);
  async function get(query='',method='GET',parts:string[]=[]){
    const req:SocialRequest={method,parts,query:new URLSearchParams(query),user:null,async body(){throw Error('Unexpected body');}};
    const res=await discovery.handle(req);assert.equal(res.status,200);return res.body as DiscoveryResponse;
  }
  return {get,db,maps:()=>maps};
}

test('discovery ranks real public current-version players before social engagement, hides draft/unlisted and private telemetry',async t=>{
  const games=[game('active',{likes:1,title:'Relay racing',discovery:{genre:'racing',modes:['coop']}}),
    game('social',{likes:1}),game('quiet',{likes:999}),game('private',{hosting:{maxPlayers:8,access:'invite'},likes:3}),
    game('old',{cover:2,picture:'0123456789abcdef.png'}),game('hidden',{unlisted:true}),game('draft',{live:null})];
  const publicCounts=new Map([['active:2',{players:3,rooms:1}],['social:2',{players:1,rooms:1}],
    ['quiet:2',{players:1,rooms:1}],['hidden:2',{players:100,rooms:4}],['draft:12',{players:100,rooms:4}],
    ['old:1',{players:99,rooms:4}],['private:2',{players:30,rooms:3}]]);
  const recent=new Map([['active',2],['social',5],['quiet',0],['private',1],['hidden',300],['draft',300]]);
  const f=fixture(games,publicCounts,recent);t.after(()=>f.db.close());
  const result=await f.get();
  assert.deepEqual(result.games.map(g=>g.id),['active','social','quiet','private','old']);
  assert.deepEqual(result.games.map(g=>g.publicPlayers),[3,1,1,0,0]);
  assert.deepEqual(result.games.map(g=>g.recentAccounts),[2,5,0,1,0]);
  assert.equal(result.games[0]!.cover,undefined,'never expose unpublished version cover');
  assert.equal(result.games.find(g=>g.id==='old')!.cover,2);
  assert.equal(result.games.find(g=>g.id==='old')!.picture,'0123456789abcdef.png');
  const keys=Object.keys(result.games[0]!);
  for(const name of ['draft','ownerId','unlisted','privatePlayers','privateRooms','watching','plays','uses','roomId'])assert.ok(!keys.includes(name),name);
  assert.equal(f.maps(),1);
  assert.deepEqual((await f.get('sort=live')).games.map(g=>g.id),['active','social','quiet']);
  assert.deepEqual((await f.get('sort=popular')).games.map(g=>g.id),['quiet','private','active','social','old']);
  assert.deepEqual((await f.get('q=relay&genre=racing&mode=coop')).games.map(g=>g.id),['active']);
  assert.deepEqual((await f.get('q=missing')).games,[]);
  games[0]!.unlisted=true;
  assert.ok(!(await f.get()).games.some(g=>g.id==='active'),'visibility checked afresh, no stale cached public data');
});

test('bounded pages still include old low-like games with real live activity; stable ties, invalid requests rejected',async t=>{
  const games=Array.from({length:300},(_,i)=>game('game'+String(i).padStart(4,'0'),{createdAt:i,likes:i}));
  const f=fixture(games,new Map([['game0000:2',{players:11,rooms:2}]]));t.after(()=>f.db.close());
  const first=await f.get('limit=5');assert.equal(first.games.length,5);assert.equal(first.games[0]!.id,'game0000');assert.equal(first.total,300);assert.equal(first.next,5);
  const second=await f.get('limit=5&offset=5');assert.equal(second.games.length,5);assert.ok(!second.games.some(g=>first.games.some(a=>a.id===g.id)));
  assert.deepEqual((await f.get('limit=5')).games,first.games);
  assert.equal(f.maps(),3,'only one bulk map per request');
  assert.equal((await f.get('limit=5&offset=295')).next,null);
  assert.equal((await f.get('sort=live')).total,1);
  for(const q of ['limit=100','offset=-1','sort=unknown','q='+('x'.repeat(101))])await assert.rejects(f.get(q),/Invalid|Unknown|too long/);
  await assert.rejects(f.get('','POST'),/Not found/);await assert.rejects(f.get('','GET',['unexpected']),/Not found/);
});

test('empty catalog is a valid zero-result response',async t=>{
  const f=fixture([]);t.after(()=>f.db.close());
  const result=await f.get('sort=live');assert.deepEqual(result.games,[]);assert.equal(result.total,0);assert.equal(result.next,null);
});

test('real room sockets expose only current public connected players after private/draft joins, reconnect and release changes',{timeout:12_000},async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const path=await import('node:path');
  const {createServer}=await import('node:http');
  const {once}=await import('node:events');
  const {WebSocket}=await import('ws');
  const {createRooms}=await import('../server/rooms.ts');
  const store=await import('../server/store.ts');
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-discovery-rooms-'));process.env.DATA_DIR=dir;
  const db=new DatabaseSync(':memory:');
  const rooms=createRooms({allowedOrigins:new Set(['http://test.local']),checkDraftKey:()=>true,mayPlay:async()=>true,socketsPerIp:30,socketsPerIpPerRoom:30,resumeTimeoutMs:1000,helloTimeoutMs:1000});
  const server=createServer(),wires:InstanceType<typeof WebSocket>[]=[];
  server.on('upgrade',(req,socket,head)=>void rooms.upgrade(req,socket,head).catch(()=>socket.destroy()));
  t.after(async()=>{for(const ws of wires)ws.terminate();rooms.close();await new Promise<void>(r=>server.close(()=>r()));db.close();if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true});});
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const port=(server.address() as {port:number}).port;
  const game=await store.createGame({ownerId:'owner',title:'Real public fixture',template:'blank'});await store.publish(game.id);
  const discovery=createDiscovery({db,getGame:store.getGame,listGames:()=>store.listGames({published:true}),snapshot:rooms.snapshot,publicActivity:rooms.publicActivity,
    recentActivity:()=>new Map(),recordActivity:()=>{},blocked:()=>false,contactable:()=>true});
  const read=async()=>{const response=await discovery.handle({method:'GET',parts:[],query:new URLSearchParams(),user:null,body:async()=>({})});return (response.body as DiscoveryResponse).games.find(g=>g.id===game.id)!;};
  const dial=async(query='v=1',resume?:string)=>{
    const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws?g='+game.id+'&'+query,resume?['genie.room.v1','genie.resume.'+resume]:['genie.room.v1'],{headers:{Origin:'http://test.local'}});
    wires.push(ws);
    const welcome=new Promise<any>((resolve,reject)=>{ws.on('message',d=>{const m=JSON.parse(String(d));if(m.t==='welcome')resolve(m);});ws.once('error',reject);});
    await once(ws,'open');ws.send(JSON.stringify({t:'hello',name:'Fixture player'}));
    return {ws,welcome:await welcome};
  };
  const a=await dial(),b=await dial(),p=await dial('v=1&room=private123'),d=await dial('v=draft&k=fixture'),watch=await dial('v=1&watch=1');
  assert.equal(watch.welcome.watching,true);assert.equal((await read()).publicPlayers,2);assert.equal((await read()).publicRooms,1);
  assert.ok(p.welcome.id&&d.welcome.id);
  const closed=once(b.ws,'close');b.ws.terminate();await closed;
  for(let i=0;i<20&&(await read()).publicPlayers!==1;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal((await read()).publicPlayers,1,'reserved reconnect slot is not a live player');
  const back=await dial('v=1',b.welcome.resume);assert.equal(back.welcome.resumed,true);assert.equal((await read()).publicPlayers,2);
  const latest=await store.saveVersion(game.id,'export default {title:"new"};','new release');await store.publish(game.id,latest);
  assert.equal((await read()).publicPlayers,0,'obsolete release occupancy is excluded');
  await dial('v='+latest);assert.equal((await read()).publicPlayers,1);
  a.ws.close();
});
