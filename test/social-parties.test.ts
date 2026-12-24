import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createParties } from '../server/social/parties.ts';
import type { SocialDeps,SocialService } from '../server/social/contracts.ts';
import type { Game } from '../server/store.ts';
import { roomInvitePath } from '../web/src/room-session.ts';
const world:Game={id:'worldone01',title:'World One',ownerId:'a',createdAt:1,draft:3,live:3,hosting:{maxPlayers:8,access:'invite'}};
const blocked=new Set<string>(), contactable=new Set(['b','c','d','e','f','g','h','i','j']);
function harness(db:DatabaseSync){
  const games:Game[]=[structuredClone(world),{...world,id:'solo',hosting:{maxPlayers:1,access:'open'}},{...world,id:'hidden',unlisted:true},{...world,id:'draft',live:null}];
  const deps:SocialDeps={db,getGame:async id=>games.find(g=>g.id===id)??null,listGames:async()=>games,snapshot:()=>({rooms:[],online:0,watching:0,privateRooms:0,privatePlayers:0,stats:{} as any}),publicActivity:()=>new Map(),recentActivity:()=>new Map(),recordActivity:()=>{},blocked:(a,b)=>blocked.has(a+':'+b)||blocked.has(b+':'+a),contactable:id=>contactable.has(id)};
  return {deps,games,service:createParties(deps)};
}
async function call(service:SocialService,user:string|null,path='',body?:Record<string,unknown>,method=body===undefined?'GET':'POST'){
  const answer=await service.handle({user:user?{id:user,name:'Player '+user}:null,parts:path?path.split('/'):[],query:new URLSearchParams(),method,body:async()=>body??{}});
  return answer.body as any;
}
const denied=(promise:Promise<unknown>,status:number)=>assert.rejects(promise,(e:any)=>e.status===status);
async function create(service:SocialService){return call(service,'a','create',{});}
async function invite(service:SocialService,to='b',from='a'){
  await call(service,from,'invite',{userId:to});
  const r=await call(service,to);
  return r.invites[0].id as string;
}
async function accept(service:SocialService,to='b',from='a'){
  const inviteId=await invite(service,to,from);return call(service,to,'accept',{inviteId});
}
test('authentication, invitations and party persistence across SQLite reopen',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'pump-party-'));
  let db=new DatabaseSync(join(dir,'db.sqlite'));
  try{
    let {service}=harness(db);
    await denied(call(service,null),401);await denied(call(service,null,'create',{}),401);
    assert.equal((await call(service,'a')).party,null);
    await create(service);await denied(create(service),409);
    const invitation=await invite(service);
    await denied(call(service,'c','accept',{inviteId:invitation}),404);
    assert.equal((await call(service,'b')).party,null);
    db.close();db=new DatabaseSync(join(dir,'db.sqlite'));({service}=harness(db));
    assert.equal((await call(service,'a')).party.leader,'a');
    assert.equal((await call(service,'b')).invites[0].id,invitation);
    await call(service,'b','accept',{inviteId:invitation});
    assert.equal((await call(service,'a')).party.members.length,2);
    assert.equal((await call(service,'b')).invites.length,0);
    await denied(call(service,'b','create',{}),409);
    db.close();db=new DatabaseSync(join(dir,'db.sqlite'));({service}=harness(db));
    assert.equal((await call(service,'b')).party.members.length,2);
    await denied(call(service,'b','invite',{userId:'c'}),403);
    await call(service,'a','transfer',{userId:'b'});
    await denied(call(service,'a','kick',{userId:'b'}),403);
    await call(service,'b','kick',{userId:'a'});
    assert.equal((await call(service,'a')).party,null);
    await call(service,'b','leave',{});
    assert.equal((await call(service,'b')).party,null);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('release-pinned destination is member-only, same actual Play URL, capacity checked without reservation',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const {service,games}=harness(db);
    await create(service);await accept(service);
    await denied(call(service,'b','destination',{gameId:'worldone01'}),403);
    await denied(call(service,'a','destination',{gameId:'solo'}),409);
    await denied(call(service,'a','destination',{gameId:'hidden'}),404);
    await denied(call(service,'a','destination',{gameId:'draft'}),404);
    assert.deepEqual((await call(service,'a','games')).games.map((g:any)=>g.id),['worldone01']);
    const set=await call(service,'a','destination',{gameId:'worldone01'});
    assert.equal(set.party.destination.gameId,'worldone01');
    assert.ok(!JSON.stringify(set).includes('"room"'));
    await denied(call(service,'c','follow',{}),409);
    const a=await call(service,'a','follow',{}),b=await call(service,'b','follow',{});
    assert.equal(a.path,b.path);
    const url=new URL(a.path,'https://example.com');
    assert.equal(url.pathname,'/p/worldone01');assert.match(url.searchParams.get('room')!,/^[a-f0-9]{12}$/);assert.equal(url.searchParams.get('release'),'3');
    assert.deepEqual([...url.searchParams.keys()],['room','release']);
    assert.equal(a.path,roomInvitePath('worldone01',url.searchParams.get('room')!,0,3));
    games[0].live=4;await denied(call(service,'b','follow',{}),409);
    assert.equal((await call(service,'b')).party.destination.available,false);
    await call(service,'a','destination',{gameId:'worldone01'});
    assert.notEqual((await call(service,'b','follow',{})).path,a.path);
    games[0].hosting!.maxPlayers=1;await denied(call(service,'b','follow',{}),409);games[0].hosting!.maxPlayers=8;
    await call(service,'b','leave',{});await denied(call(service,'b','follow',{}),409);await denied(call(service,'a','follow',{}),409);
  }finally{db.close();}
});
test('blocks, opt-out, decline and membership changes revoke party destination',async()=>{
  const db=new DatabaseSync(':memory:');
  try{
    const {service}=harness(db);
    await create(service);
    await denied(call(service,'a','invite',{userId:'not-opted-in'}),409);
    const first=await invite(service);
    await call(service,'b','decline',{inviteId:first});assert.equal((await call(service,'b')).invites.length,0);
    const second=await invite(service);
    blocked.add('a:b');assert.equal((await call(service,'b')).invites.length,0);
    await denied(call(service,'b','accept',{inviteId:second}),409);blocked.clear();
    await call(service,'b','accept',{inviteId:second});
    await call(service,'a','destination',{gameId:'worldone01'});
    blocked.add('b:c');await denied(call(service,'a','invite',{userId:'c'}),409);blocked.clear();
    blocked.add('a:b');assert.equal((await call(service,'b')).party.destination,null);
    await denied(call(service,'a','follow',{}),409);await denied(call(service,'b','follow',{}),409);
    assert.equal((await call(service,'a')).party.members.length,1);
    await call(service,'a','remove-blocked',{});assert.equal((await call(service,'b')).party,null);
    blocked.clear();await denied(call(service,'a','follow',{}),409);
    await call(service,'a','destination',{gameId:'worldone01'});
    await accept(service,'c');await denied(call(service,'a','follow',{}),409);
    await call(service,'a','leave',{});
    assert.equal((await call(service,'c')).party.leader,'c');
  }finally{blocked.clear();db.close();}
});
test('party cap and no duplicate or expired invitations',async()=>{
  const db=new DatabaseSync(':memory:');try{
    const {service}=harness(db);await create(service);
    const first=await invite(service);await call(service,'a','invite',{userId:'b'});assert.equal((await call(service,'b')).invites.length,1);
    db.prepare('UPDATE social_party_invites SET expires=?').run(Date.now()-1);
    await denied(call(service,'b','accept',{inviteId:first}),404);
    for(const who of ['b','c','d','e','f','g','h'])await accept(service,who);
    assert.equal((await call(service,'a')).party.memberCount,8);
    await denied(call(service,'a','invite',{userId:'i'}),409);
  }finally{db.close();}
});


test('disabling contact hides and revokes pending invitations, including stale acceptance attempts',async()=>{
  const db=new DatabaseSync(':memory:');try{
    const {service}=harness(db);await create(service);
    const first=await invite(service);
    contactable.delete('b');
    assert.equal((await call(service,'b')).invites.length,0);
    assert.equal(Number(db.prepare('SELECT count(*) n FROM social_party_invites WHERE invitee=?').get('b')?.n),0);
    await denied(call(service,'b','accept',{inviteId:first}),409);
    await denied(call(service,'a','invite',{userId:'b'}),409);
    contactable.add('b');assert.equal((await call(service,'b')).invites.length,0);
    const second=await invite(service);
    assert.notEqual(second,first);
    contactable.delete('b');
    // The recipient can have a cached old page without fetching state.
    await denied(call(service,'b','accept',{inviteId:second}),409);
    contactable.add('b');
    assert.equal((await call(service,'b')).invites.length,0);
    await denied(call(service,'b','accept',{inviteId:second}),404);
  }finally{contactable.add('b');db.close();}
});
