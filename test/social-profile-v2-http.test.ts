import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {startServers} from '../server/app.ts';
import {createGame,publish,setDetails,unpublish} from '../server/store.ts';
import {award} from '../server/players.ts';
import * as builders from '../server/builders.ts';
import {defaultProfileCustomization} from '../sdk/profile-customization.ts';

const PUBLIC={public:true,discoverable:true,achievements:true,allowContact:true};
const PANELS=['customization','showcase','achievements','teams'] as const;

test('Profile V2 HTTP routes isolate owner edits and require current public section opt-ins and reciprocal block checks',{timeout:35_000},async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-profile-v2-http-'));process.env.DATA_DIR=dir;
  const start=()=>startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>({genieMode:()=> 'off',grantWish:async()=>{throw Error('No provider should be called');}}),testCredits:true,requireLoginToWish:false,writesPerMinute:5000,readsPerMinute:5000});
  let server=await start();
  t.after(async()=>{try{await server.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}});
  async function call(p:string,token?:string,body?:unknown,method=body===undefined?'GET':'POST',expect=200,origin?:string){
    const response=await fetch(server.appOrigin+'/api/'+p,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'}),...(origin?{origin}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await response.json();assert.equal(response.status,expect,p+' '+JSON.stringify(value));return value;
  }
  const a=await call('guest',undefined,{name:'Profile creator'}),b=await call('guest',undefined,{name:'Profile visitor'});
  const owned=await createGame({ownerId:a.user.id,title:'Listed creator game',template:'blank'});await publish(owned.id);
  const secret=await createGame({ownerId:a.user.id,title:'Unlisted creator secret',template:'blank'});await publish(secret.id);await setDetails(secret.id,{unlisted:true});
  const draft=await createGame({ownerId:a.user.id,title:'Private creator draft',template:'blank'});
  const shared=await createGame({ownerId:b.user.id,title:'Listed collaboration',template:'blank'});await publish(shared.id);
  const secretShared=await createGame({ownerId:b.user.id,title:'Secret team collaboration',template:'blank'});
  const {invite:sharedInvite}=await builders.invite(shared,b.user);await builders.join(shared,a.user,sharedInvite);
  const {invite:secretInvite}=await builders.invite(secretShared,b.user);await builders.join(secretShared,a.user,secretInvite);
  await award(a.user,owned.id,'first','Public achievement');
  await award(a.user,secret.id,'hidden','Private achievement');
  const route=(part:string)=>'social/profiles/'+part;
  const own=(panel:string)=>route('me/'+panel);
  const other=(panel:string)=>route('player/'+panel+'?code='+encodeURIComponent(a.user.id));
  const unavailable=async(token?:string,panel?:typeof PANELS[number])=>{
    for(const p of panel?[panel]:PANELS)await call(other(p),token,undefined,'GET',404);
  };
  for(const panel of PANELS)await call(own(panel),undefined,undefined,'GET',401);
  for(const panel of PANELS.slice(0,3))await call(own(panel),undefined,{},'PUT',401);
  await unavailable();
  const original=await call(own('customization'),a.token);
  assert.deepEqual(original,defaultProfileCustomization());
  assert.ok((await call(own('teams'),a.token)).projects.some((p:any)=>p.id===secretShared.id&&p.role==='builder'));
  await call(route('me'),a.token,PUBLIC,'PUT');
  assert.deepEqual(await call(other('customization')),original);
  await unavailable(b.token,'showcase');await unavailable(b.token,'teams');
  const appearance={...original,bio:'A creator',showGames:true,showTeams:true};
  await call(own('customization'),a.token,{...appearance,owner:b.user.id},'PUT',400);
  await call(own('customization'),a.token,appearance,'PUT',403,'https://foreign.invalid');
  assert.deepEqual(await call(own('customization'),a.token,appearance,'PUT'),appearance);
  // Changing the query cannot redirect an own write.
  assert.deepEqual(await call(own('customization')+'?code='+encodeURIComponent(a.user.id),b.token),original);
  assert.deepEqual(await call(other('customization'),b.token),appearance);
  await call(own('showcase'),a.token,{pins:[shared.id]},'PUT',404);
  await call(own('showcase'),a.token,{pins:[secret.id]},'PUT',404);
  const edited=await call(own('showcase'),a.token,{pins:[owned.id]},'PUT');
  assert.deepEqual(edited.pinned.map((x:any)=>x.id),[owned.id]);
  assert.deepEqual(new Set(edited.otherProjects.map((x:any)=>x.id)),new Set([secret.id,draft.id]));
  const showcase=await call(other('showcase'),b.token);
  assert.deepEqual(showcase.games.map((x:any)=>x.id),[owned.id]);
  assert.ok(!Object.hasOwn(showcase,'otherProjects'));
  const ownerAwards=await call(own('achievements'),a.token);
  const pubKey=ownerAwards.items.find((item:any)=>item.title==='Public achievement').key;
  const privateKey=ownerAwards.items.find((item:any)=>item.title==='Private achievement').key;
  await call(own('achievements'),a.token,{pins:[privateKey,pubKey]},'PUT');
  const publicAwards=await call(other('achievements'),b.token);
  assert.deepEqual(publicAwards.pins,[pubKey]);
  assert.equal(publicAwards.items.some((item:any)=>item.title==='Public achievement'&&item.verified===false),true);
  assert.ok(!JSON.stringify(publicAwards).includes(privateKey));
  const teams=await call(other('teams'),b.token);
  assert.deepEqual(new Set(teams.projects.map((project:any)=>project.id)),new Set([owned.id,shared.id]));
  assert.equal(teams.total,2);assert.equal(teams.owned,1);assert.equal(teams.building,1);
  for(const project of teams.projects)assert.deepEqual(Object.keys(project).sort(),['id','role','title','visibility']);
  const projected=JSON.stringify({showcase,publicAwards,teams});
  for(const privateData of [secret.id,draft.id,secretShared.id,'Unlisted creator secret','Private creator draft','Secret team collaboration','Private achievement',secretInvite,sharedInvite])assert.ok(!projected.includes(privateData));
  await call(other('teams'),b.token,{},'PUT',404);
  await call(own('teams'),a.token,{},'PUT',404);
  const {key}=await call('keys',a.token,{name:'Profile robot',scopes:['read','edit']},'POST',201);
  for(const panel of PANELS){
    await call(own(panel),key,undefined,'GET',403);
    await call(other(panel),key,undefined,'GET',403);
  }
  await call(own('customization'),key,appearance,'PUT',403);
  await call(own('customization'),a.token,{...appearance,showGames:false},'PUT');
  await unavailable(b.token,'showcase');
  assert.ok((await call(own('showcase'),a.token)).pinned.length);
  await call(own('customization'),a.token,{...appearance,showTeams:false},'PUT');
  await unavailable(b.token,'teams');
  await call(own('customization'),a.token,appearance,'PUT');
  await call(route('me'),a.token,{...PUBLIC,achievements:false},'PUT');
  await unavailable(b.token,'achievements');
  assert.ok((await call(own('achievements'),a.token)).pins.includes(privateKey));
  await call(route('me'),a.token,PUBLIC,'PUT');
  for(const [blocker,blocked] of [[a,b],[b,a]]){
    await call(route('block'),blocker.token,{target:blocked.user.id},'POST');
    await unavailable(b.token);
    // Only real current owners may fetch the owner panel despite a block.
    assert.equal((await call(own('customization'),a.token)).bio,'A creator');
    await call(route('block'),blocker.token,{target:blocked.user.id},'DELETE');
  }
  await call(route('me'),a.token,{...PUBLIC,public:false},'PUT');await unavailable();await unavailable(b.token);
  await call(route('me'),a.token,PUBLIC,'PUT');
  await unpublish(owned.id);
  assert.deepEqual((await call(other('showcase'),b.token)).pinned,[]);
  assert.deepEqual((await call(other('achievements'),b.token)).pins,[]);
  assert.deepEqual((await call(other('teams'),b.token)).projects.map((p:any)=>p.id),[shared.id]);
  await server.close();server=await start();
  assert.deepEqual(await call(own('customization'),a.token),appearance);
  assert.deepEqual((await call(other('showcase'),b.token)).games,[]);
  assert.ok((await call(own('teams'),a.token)).projects.some((p:any)=>p.id===draft.id));
});
