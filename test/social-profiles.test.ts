import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProfiles } from '../server/social/profiles.ts';
import { myProfile, award, setAvatar, setFriend } from '../server/players.ts';
import type { SocialDeps, SocialRequest } from '../server/social/contracts.ts';
import type { Game } from '../server/store.ts';
import type { User } from '../server/auth.ts';
import { HttpError } from '../server/errors.ts';

const PUBLIC={public:true,discoverable:true,achievements:true,allowContact:true};
const PRIVATE={public:false,discoverable:false,achievements:false,allowContact:false};
const one:User={id:'g_profile_test_1',name:'Alpha Verified'};
const two:User={id:'did:privy:player_2',name:'Bravo Verified'};
const three:User={id:'w_profile_test_3',name:'Charlie Verified'};
function game(id:string,title:string,live:number|null,unlisted=false):Game{
  return {id,title,live,unlisted,ownerId:one.id,draft:1,createdAt:0};
}
async function fixture(fn:(f:{profiles:ReturnType<typeof createProfiles>;db:DatabaseSync;directory:string;games:Map<string,Game>;call:(method:string,segments:string,user?:User|null,body?:Record<string,unknown>,query?:Record<string,string>)=>Promise<any>})=>Promise<void>){
  const directory=await mkdtemp(path.join(tmpdir(),'pump-social-profile-test-')),old=process.env.DATA_DIR;
  process.env.DATA_DIR=directory;
  const db=new DatabaseSync(path.join(directory,'social.sqlite'));
  const games=new Map([
    ['aaaaaaaaaa',game('aaaaaaaaaa','Public Known Game',2)],
    ['bbbbbbbbbb',game('bbbbbbbbbb','Private Hidden World',null)],
    ['cccccccccc',game('cccccccccc','Unlisted Invite World',1,true)],
  ]);
  const deps:SocialDeps={db,getGame:async id=>games.get(id)??null,listGames:async()=>[...games.values()],
    snapshot:()=>[] as never,publicActivity:()=>new Map(),recentActivity:()=>new Map(),recordActivity:()=>{},
    blocked:()=>false,contactable:()=>false};
  const profiles=createProfiles(deps);
  const call=async(method:string,segments:string,user:User|null=null,body:Record<string,unknown>={},query:Record<string,string>={})=>{
    const req:SocialRequest={method,parts:segments?segments.split('/'):[],user,body:async()=>body,query:new URLSearchParams(query)};
    return (await profiles.handle(req)).body;
  };
  try{await fn({profiles,db,directory,games,call});}
  finally{db.close();if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(directory,{recursive:true,force:true});}
}
const status=(n:number)=>(e:unknown)=>e instanceof HttpError&&e.status===n;

test('public profile and search opt-ins are separate and default private; identity cannot be spoofed',()=>fixture(async({profiles,call})=>{
  await myProfile(one);await myProfile(two);
  assert.deepEqual((await call('GET','me',one)).privacy,PRIVATE);
  assert.deepEqual(await call('GET',''),{players:[]});
  assert.equal(profiles.contactable(one.id),false);
  assert.equal(profiles.canShowAchievements(one.id),false);
  await assert.rejects(call('GET','player',null,{}, {code:one.id}),status(404));
  await assert.rejects(call('PUT','me',null,PUBLIC),status(401));
  await assert.rejects(call('PUT','me',one,{...PUBLIC,name:'Spoofed',id:two.id}),status(400));
  const exactOnly={...PUBLIC,discoverable:false,allowContact:false};
  await call('PUT','me',one,exactOnly);
  assert.deepEqual((await call('GET','me',one)).privacy,exactOnly);
  const exact=await call('GET','player',null,{}, {code:one.id});
  assert.equal(exact.name,one.name);assert.equal(exact.id,one.id);assert.equal(exact.contactable,false);
  assert.deepEqual((await call('GET','',null,{}, {search:'Alpha'})).players,[]);
  await call('PUT','me',one,PUBLIC);
  const result=await call('GET','',null,{}, {search:'Alpha'});
  assert.equal(result.players.length,1);assert.deepEqual(Object.keys(result.players[0]).sort(),['avatar','contactable','id','name']);
  assert.equal(profiles.contactable(one.id),true);
  assert.equal(profiles.canShowAchievements(one.id),true);
  assert.deepEqual((await call('GET','',null,{}, {search:'%'})).players,[]);
  assert.deepEqual((await call('GET','',null,{}, {search:'_'})).players,[]);
  await call('PUT','me',one,{...PUBLIC,public:false});
  assert.deepEqual((await call('GET','me',one)).privacy,PRIVATE);
  assert.equal(profiles.contactable(one.id),false);
  await assert.rejects(call('GET','player',null,{}, {code:one.id}),status(404));
  // Colon-bearing actual auth subjects must remain shareable via explicit opt-in.
  await call('PUT','me',two,PUBLIC);
  assert.equal((await call('GET','player',null,{}, {code:two.id})).name,two.name);
  await assert.rejects(call('GET','player',null,{}, {code:'../escape'}),status(400));
}));

test('reported achievement list excludes private, unlisted and missing games, legacy friend data, and opt-out changes',()=>fixture(async({call,games})=>{
  await myProfile(one);await myProfile(two);
  await setFriend(one,two.id,true);
  await setAvatar(one,{color:0x33ccee});
  for(const [id,awardName] of [['aaaaaaaaaa','Public badge'],['bbbbbbbbbb','Sensitive secret badge'],['cccccccccc','Invite-only badge'],['dddddddddd','Deleted game badge']])await award(one,id!,'first',awardName!);
  await call('PUT','me',one,PUBLIC);
  const detail=await call('GET','player',null,{}, {code:one.id});
  assert.equal(detail.avatar.color,0x33ccee);
  assert.equal(detail.achievements.length,1);
  assert.equal(detail.achievements[0].gameTitle,'Public Known Game');
  assert.deepEqual(detail.achievements[0].items.map((a:any)=>a.title),['Public badge']);
  const serialized=JSON.stringify(detail);
  for(const forbidden of ['Sensitive','Invite-only','Private Hidden','Unlisted Invite','dddddddddd',two.id,'friends'])assert.ok(!serialized.includes(forbidden));
  games.set('aaaaaaaaaa',game('aaaaaaaaaa','No Longer Public',null));
  assert.deepEqual((await call('GET','player',null,{}, {code:one.id})).achievements,[]);
  games.set('aaaaaaaaaa',game('aaaaaaaaaa','Public Known Game',2));
  await call('PUT','me',one,{...PUBLIC,achievements:false});
  const hidden=await call('GET','player',null,{}, {code:one.id});
  assert.equal(hidden.showAchievements,false);assert.deepEqual(hidden.achievements,[]);
}));

test('mutual ally requests require explicit acceptance, respect both opt-ins and blocks, and persist across service instances',()=>fixture(async({profiles,db,call,games})=>{
 await call('PUT','me',one,PUBLIC);
 await myProfile(two);
 await assert.rejects(call('POST','allies',one,{target:two.id,action:'request'}),status(404));
 await call('PUT','me',two,PUBLIC);
 assert.equal((await call('POST','allies',one,{target:two.id,action:'request'})).relationships[0].relation,'outgoing');
 assert.equal((await call('GET','allies',two)).relationships[0].relation,'incoming');
 await assert.rejects(call('POST','allies',one,{target:two.id,action:'accept'}),status(409));
 assert.equal((await call('POST','allies',two,{target:one.id,action:'request'})).relationships[0].relation,'incoming');
 assert.equal((await call('POST','allies',two,{target:one.id,action:'accept'})).relationships[0].relation,'ally');
 assert.equal((await call('GET','player',one,{}, {code:two.id})).relation,'ally');
 const fresh=createProfiles({db,getGame:async id=>games.get(id)??null,listGames:async()=>[],snapshot:()=>[] as never,publicActivity:()=>new Map(),recentActivity:()=>new Map(),recordActivity:()=>{},blocked:()=>false,contactable:()=>false});
 assert.equal(fresh.contactable(two.id),true);
 const result=await fresh.handle({method:'GET',parts:['allies'],query:new URLSearchParams(),user:one,body:async()=>({})});
 assert.equal((result.body as any).relationships[0].relation,'ally');
 // Block by either direction simultaneously revokes the relation and hides public lookup while signed in.
 assert.deepEqual(await call('POST','block',one,{target:two.id}),{blocks:[two.id]});
 assert.equal(profiles.blocked(two.id,one.id),true);
 assert.equal(fresh.blocked(one.id,two.id),true);
 assert.deepEqual((await call('GET','allies',two)).relationships,[]);
 assert.deepEqual((await call('GET','',one,{}, {search:'Bravo'})).players,[]);
 await assert.rejects(call('GET','player',two,{}, {code:one.id}),status(404));
 await assert.rejects(call('POST','allies',two,{target:one.id,action:'request'}),status(404));
 assert.deepEqual(await call('DELETE','block',two,{target:one.id}),{blocks:[]}); // can't remove other's block
 assert.equal(profiles.blocked(one.id,two.id),true);
 await call('DELETE','block',one,{target:two.id});
 assert.equal(profiles.blocked(one.id,two.id),false);
 assert.deepEqual((await call('GET','allies',one)).relationships,[]);
 await call('POST','allies',two,{target:one.id,action:'request'});
 await call('PUT','me',one,{...PUBLIC,allowContact:false});
 assert.deepEqual((await call('GET','allies',two)).relationships,[]);
 await assert.rejects(call('POST','allies',one,{target:two.id,action:'accept'}),status(404));
 // Blocking a known code never returns target private identity data.
 assert.deepEqual(await call('POST','block',one,{target:three.id}),{blocks:[three.id]});
}));

test('bounded exact lookup, privacy shape, directory and ally actions',()=>fixture(async({call,db})=>{
 await call('PUT','me',one,PUBLIC);await call('PUT','me',two,PUBLIC);
 await assert.rejects(call('PUT','me',one,{public:true,discoverable:true,achievements:true}),status(400));
 await assert.rejects(call('GET','',null,{}, {search:'x'.repeat(81)}),status(400));
 await assert.rejects(call('POST','block',one,{target:one.id}),status(400));
 await assert.rejects(call('POST','allies',one,{target:two.id,action:'remove',inject:'no'}),status(400));
 await assert.rejects(call('GET','allies/extra',one),status(404));
 for(let i=0;i<12;i++){
  await call('POST','allies',one,{target:two.id,action:'request'});
  await call('POST','allies',one,{target:two.id,action:'remove'});
 }
 await assert.rejects(call('POST','allies',one,{target:two.id,action:'request'}),status(429));
 for(let i=0;i<26;i++){
   await call('PUT','me',{id:'g_many_'+i.toString().padStart(2,'0'),name:'Directory-'+i},PUBLIC);
 }
 assert.equal((await call('GET','',null,{}, {search:'Directory'})).players.length,24);
 db.prepare('UPDATE social_profiles SET discoverable=0 WHERE id=?').run('g_many_00');
 assert.ok(!(await call('GET','',null,{}, {search:'Directory-0'})).players.some((p:any)=>p.id==='g_many_00'));
}));
