import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {WebSocket} from 'ws';
import {startServers} from '../server/app.ts';
import {createGame,publish,setDetails,setHosting} from '../server/store.ts';

const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
test('social HTTP routes share real identity, privacy, activity and party room admission across restart',{timeout:35_000},async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-social-http-'));process.env.DATA_DIR=dir;
  const wires:WebSocket[]=[];
  const start=()=>startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>({genieMode:()=> 'off',grantWish:async()=>{throw Error('No provider should be called');}}),testCredits:true,requireLoginToWish:false,writesPerMinute:5000,readsPerMinute:5000});
  let s=await start();
  t.after(async()=>{for(const wire of wires)wire.terminate();try{await s.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}});
  async function call(p:string,token?:string,body?:unknown,method=body===undefined?'GET':'POST',expect=200,origin?:string){
    const response=await fetch(s.appOrigin+'/api/'+p,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'}),...(origin?{origin}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await response.json();assert.equal(response.status,expect,p+' '+JSON.stringify(value));return value;
  }
  const a=await call('guest',undefined,{name:'Alpha'}),b=await call('guest',undefined,{name:'Bravo'}),c=await call('guest',undefined,{name:'Charlie'});
  const g=await createGame({ownerId:a.user.id,title:'Real social arena',template:'blank'});await publish(g.id);await setHosting(g.id,{maxPlayers:4,access:'open'});
  const hidden=await createGame({ownerId:a.user.id,title:'Hidden world',template:'blank'});await publish(hidden.id);await setDetails(hidden.id,{unlisted:true});
  const draft=await createGame({ownerId:a.user.id,title:'Private draft',template:'blank'});
  const discover=()=>call('social/discovery');
  assert.deepEqual((await discover()).games.map((x:any)=>x.id),[g.id]);
  await call('social/parties',undefined,undefined,'GET',401);
  await call('social/chat/game/'+hidden.id,b.token,undefined,'GET',404);
  await call('social/creator/'+draft.id,b.token,undefined,'GET',404);
  await call('social/parties/create',a.token,{},'POST',403,'https://foreign.invalid');
  await call('social/chat/private/bad%2Fpath',a.token,undefined,'GET',400);
  await call('social/profiles/player?code='+encodeURIComponent(b.user.id),a.token,undefined,'GET',404);
  const prefs={public:true,discoverable:true,achievements:true,allowContact:true};
  await call('social/profiles/me',a.token,prefs,'PUT');await call('social/profiles/me',b.token,prefs,'PUT');
  assert.equal((await call('social/profiles/player?code='+encodeURIComponent(b.user.id),a.token)).name,'Bravo');
  await call('games/'+g.id+'/like',a.token,{on:true});
  await call('social/chat/game/'+g.id,a.token,{text:'Public hello'},'POST',201);
  await call('social/chat/private/'+encodeURIComponent(b.user.id),a.token,{text:'Private secret'},'POST',201);
  const before=await discover();assert.equal(before.games[0].recentAccounts,1,'one public account, not message volume or private contact');
  assert.deepEqual((await call('social/chat/private',c.token)).conversations,[]);
  assert.equal((await call('social/chat/private/'+encodeURIComponent(a.user.id),b.token)).messages[0].text,'Private secret');
  await call('social/creator/'+g.id+'/feedback',b.token,{text:'More routes'},'POST',201);
  assert.equal((await discover()).games[0].recentAccounts,2);
  await call('social/parties/create',a.token,{});
  await call('social/parties/invite',a.token,{userId:b.user.id});
  const invite=(await call('social/parties',b.token)).invites[0];
  await call('social/parties/accept',b.token,{inviteId:invite.id});
  await call('social/parties/destination',a.token,{gameId:g.id});
  let target=await call('social/parties/follow',a.token,{});
  assert.equal(target.path,(await call('social/parties/follow',b.token,{})).path);
  await call('social/parties/follow',c.token,{},'POST',409);
  assert.ok(!JSON.stringify(await call('social/parties',b.token)).includes(new URL(target.path,s.appOrigin).searchParams.get('room')!));
  // The returned invitation is not decorative; connect two real game clients.
  const dial=async(q:string,name:string)=>{
    const ws=new WebSocket(s.appOrigin.replace('http','ws')+'/ws?g='+g.id+'&v=1'+q,['genie.room.v1'],{headers:{Origin:s.appOrigin}});
    wires.push(ws);const messages:any[]=[];
    ws.on('message',data=>messages.push(JSON.parse(String(data))));
    await new Promise<void>((resolve,reject)=>{ws.once('open',resolve);ws.once('error',reject);});ws.send(JSON.stringify({t:'hello',name}));
    for(let n=0;n<200;n++){const m=messages.find(m=>m.t==='welcome');if(m)return m;await pause(5);}throw Error('Missing welcome');
  };
  const room=new URL(target.path,s.appOrigin).searchParams.get('room');
  const first=await dial('&room='+room,'Alpha');const second=await dial('&room='+room,'Bravo');assert.equal(second.hostId,first.id);
  const open=await dial('','Public visitor');assert.ok(open.id);
  assert.equal((await discover()).games[0].publicPlayers,1,'party rooms are never exposed as public occupancy');
  await call('social/profiles/block',b.token,{target:a.user.id},'POST',200);
  const blocked=await fetch(s.appOrigin+'/api/social/chat/private/'+encodeURIComponent(b.user.id),{method:'POST',headers:{authorization:'Bearer '+a.token,'content-type':'application/json'},body:JSON.stringify({text:'Blocked'})});
  assert.ok([403,404].includes(blocked.status));await call('social/parties/follow',a.token,{},'POST',409);
  for(const wire of wires)wire.terminate();await s.close();s=await start();
  const persisted=await call('social/parties',a.token);assert.equal(persisted.party.memberCount,2);assert.equal(persisted.party.blocked,true);
  assert.equal((await discover()).games[0].publicPlayers,0);assert.equal((await discover()).games[0].recentAccounts,2);
});
