import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {CHAT_RETENTION_SWEEP_MS,createChat} from '../server/social/chat.ts';
import {createSocialPlatform} from '../server/social/index.ts';
import type {SocialDeps,SocialRequest} from '../server/social/contracts.ts';
import type {Game} from '../server/store.ts';
import type {User} from '../server/auth.ts';
import {HttpError} from '../server/errors.ts';
import {myProfile} from '../server/players.ts';

const alice={id:'g_alice00001',name:'Alice'},bob={id:'did:privy:bob',name:'Bob'},other={id:'g_other00001',name:'Other'},owner={id:'w_owner00001',name:'Owner'};
const publicId='public0001',draftId='private001',unlistedId='unlisted01';
const makeGame=(id:string,live:number|null,unlisted=false):Game=>({id,title:'Test place',ownerId:owner.id,createdAt:Date.now(),draft:1,live,unlisted});
async function fixture(t:TestContext){
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-chat-'));process.env.DATA_DIR=dir;
  for(const user of [alice,bob,other,owner])await myProfile(user);
  let db=new DatabaseSync(path.join(dir,'social.sqlite')),service:ReturnType<typeof createChat>;
  const games=new Map([[publicId,makeGame(publicId,1)],[draftId,makeGame(draftId,null)],[unlistedId,makeGame(unlistedId,1,true)]]);
  const contactable=new Set([alice.id,bob.id,other.id,'g_ghost00001']);
  const blocked=new Set<string>(),activity:{gameId:string;userId:string;kind:string}[]=[];
  const key=(a:string,b:string)=>JSON.stringify([a,b].sort());
  let beforeGameLookup:(()=>Promise<void>)|undefined;
  const deps=():SocialDeps=>({db,getGame:async id=>{await beforeGameLookup?.();return games.get(id)??null;},listGames:async()=>[...games.values()],snapshot:(()=>({})) as SocialDeps['snapshot'],
    publicActivity:()=>new Map(),recentActivity:()=>new Map(),recordActivity:(gameId,userId,kind)=>activity.push({gameId,userId,kind}),
    blocked:(a,b)=>blocked.has(key(a,b)),contactable:id=>contactable.has(id)});
  service=createChat(deps());
  t.after(async()=>{try{db.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}});
  async function call(method:string,parts:string[],user:User|null,body:Record<string,unknown>={}){
    const req:SocialRequest={method,parts,user,query:new URLSearchParams(),body:async()=>body};
    try{const r=await service.handle(req);return {status:r.status??200,body:r.body as any};}
    catch(error){if(error instanceof HttpError)return {status:error.status,body:{error:error.message}};throw error;}
  }
  function reopen(){db.close();db=new DatabaseSync(path.join(dir,'social.sqlite'));service=createChat(deps());}
  return {call,games,contactable,blocked,key,activity,reopen,setGameLookupHook(hook:()=>Promise<void>){beforeGameLookup=hook;},get db(){return db;}};
}

test('published-listed-only public channels, plain text, owner moderation and private reporter identity',async t=>{
  const f=await fixture(t),g=['game',publicId];
  assert.equal((await f.call('GET',g,null)).status,401);
  assert.equal((await f.call('POST',g,null,{text:'hello'})).status,401);
  for(const id of [draftId,unlistedId,'nonexistent']){
    assert.equal((await f.call('GET',['game',id],owner)).status,404);
    assert.equal((await f.call('POST',['game',id],alice,{text:'cannot post'})).status,404);
  }
  assert.equal((await f.call('POST',g,alice,{text:'bad extra field',sender:other.id})).status,400);
  assert.equal((await f.call('POST',g,alice,{text:'x'.repeat(501)})).status,400);
  const literal='<img src=x onerror=alert(1)> https://example.invalid/read';
  const posted=await f.call('POST',g,bob,{text:literal});
  assert.equal(posted.status,201);assert.equal(posted.body.message.text,literal);
  assert.equal(posted.body.message.author.id,bob.id);assert.equal(posted.body.message.mine,true);
  assert.deepEqual(f.activity,[{gameId:publicId,userId:bob.id,kind:'chat'}]);
  const publicHistory=await f.call('GET',g,alice);
  assert.deepEqual(publicHistory.body.messages,[{...posted.body.message,mine:false}]);
  const id=posted.body.message.id;
  assert.equal((await f.call('POST',['report',id],bob,{reason:'spam'})).status,404);
  assert.equal((await f.call('POST',['report',id],alice,{reason:'invented'})).status,400);
  const reported=await f.call('POST',['report',id],alice,{reason:'spam'});
  assert.equal(reported.status,201);assert.equal(reported.body.report.status,'open');
  assert.equal((await f.call('POST',['report',id],alice,{reason:'spam'})).body.report.id,reported.body.report.id,'same reporter does not duplicate');
  assert.equal((await f.call('GET',['reports'],other)).body.reports.length,0);
  assert.equal((await f.call('GET',['reports'],alice)).body.reports[0].id,reported.body.report.id);
  assert.equal((await f.call('GET',['moderation',publicId],alice)).status,404);
  assert.equal((await f.call('POST',['moderation',publicId,reported.body.report.id],other,{action:'hide'})).status,404);
  const queue=await f.call('GET',['moderation',publicId],owner);
  assert.equal(queue.status,200);assert.equal(queue.body.reports.length,1);assert.equal(queue.body.reports[0].message.text,literal);
  assert.ok(!JSON.stringify(queue.body).includes(alice.id),'game owner never sees reporter identity');
  const hide=await f.call('POST',['moderation',publicId,reported.body.report.id],owner,{action:'hide'});
  assert.equal(hide.status,200);assert.equal(hide.body.report.status,'hidden');
  assert.equal((await f.call('GET',g,other)).body.messages.length,0);
  assert.equal((await f.call('GET',['reports'],alice)).body.reports[0].status,'hidden');
  assert.equal((await f.call('GET',['moderation',publicId],owner)).body.reports.length,0);
  f.games.get(publicId)!.unlisted=true;
  assert.equal((await f.call('GET',g,owner)).status,404);
  assert.equal((await f.call('POST',g,alice,{text:'not public now'})).status,404);
  assert.equal(f.activity.length,1);
});

test('private contact opt-in requires actual profile, pair isolation, both-way block and private report receipt',async t=>{
  const f=await fixture(t);
  const dm=(peer:string)=>['private',peer];
  const first=await f.call('POST',dm(bob.id),alice,{text:'Only Bob can read this'});
  assert.equal(first.status,201);const messageId=first.body.message.id;
  assert.equal((await f.call('GET',dm(alice.id),bob)).body.messages[0].text,'Only Bob can read this');
  assert.equal((await f.call('GET',dm(bob.id),alice)).body.messages[0].mine,true);
  assert.deepEqual((await f.call('GET',dm(alice.id),other)).body.messages,[],'a guessed player id selects only the caller’s own pair');
  assert.deepEqual((await f.call('GET',['private'],other)).body.conversations,[]);
  assert.equal((await f.call('POST',['report',messageId],other,{reason:'privacy'})).status,404);
  assert.equal((await f.call('POST',dm('g_ghost00001'),alice,{text:'Stale opt-in row must not create contact'})).status,404);
  assert.equal((await f.call('POST',dm(alice.id),alice,{text:'self chat'})).status,404);
  assert.equal((await f.call('POST',dm(bob.id),alice,{text:'bad',recipient:other.id})).status,400);
  assert.deepEqual(f.activity,[],'private messages never record public activity');
  const list=await f.call('GET',['private'],bob);
  assert.deepEqual(list.body.conversations.map((x:any)=>x.playerId),[alice.id]);
  assert.ok(!JSON.stringify(list.body).includes('Only Bob can read this'),'conversation list contains no message preview');
  f.contactable.delete(bob.id);
  assert.equal((await f.call('POST',dm(bob.id),alice,{text:'Opted out'})).status,404);
  const readonly=await f.call('GET',dm(bob.id),alice);
  assert.equal(readonly.body.canSend,false);assert.equal(readonly.body.messages.length,1);
  f.contactable.add(bob.id);
  const g=['game',publicId];
  await f.call('POST',g,alice,{text:'Public Alice'});
  await f.call('POST',g,bob,{text:'Public Bob'});
  f.blocked.add(f.key(alice.id,bob.id));
  for(const [sender,recipient] of [[alice,bob],[bob,alice]]){
    assert.equal((await f.call('GET',dm(recipient.id),sender)).status,404);
    assert.equal((await f.call('POST',dm(recipient.id),sender,{text:'Blocked'})).status,404);
    assert.deepEqual((await f.call('GET',['private'],sender)).body.conversations,[]);
    const rows=(await f.call('GET',g,sender)).body.messages;
    assert.ok(rows.every((m:any)=>m.author.id!==recipient.id));
  }
  const report=await f.call('POST',['report',messageId],bob,{reason:'harassment'});
  assert.equal(report.status,201);assert.equal(report.body.report.status,'recorded');
  assert.ok(!JSON.stringify(report.body).includes('Only Bob can read this'));
  assert.equal((await f.call('GET',['reports'],bob)).body.reports[0].id,report.body.report.id);
  assert.deepEqual((await f.call('GET',['reports'],alice)).body.reports,[]);
  assert.deepEqual((await f.call('GET',['moderation',publicId],owner)).body.reports,[],'game owners cannot see private reports');
  assert.equal((await f.call('POST',['moderation',publicId,report.body.report.id],owner,{action:'hide'})).status,404);
});

test('message throttle is durable and shared across channels; history and retention remain bounded after reopen',async t=>{
  const f=await fixture(t),g=['game',publicId],dm=['private',bob.id];
  for(let i=0;i<4;i++){
    const accepted=await f.call('POST',i%2?dm:g,alice,{text:'Burst '+i});
    assert.equal(accepted.status,201);
  }
  assert.equal((await f.call('POST',dm,alice,{text:'too fast'})).status,429);
  f.reopen();
  assert.equal((await f.call('POST',g,alice,{text:'restart does not reset limits'})).status,429);
  const ownPair=await f.call('GET',['private',alice.id],bob);
  assert.equal(ownPair.status,200);assert.equal(ownPair.body.messages.length,2);
  const gHistory=await f.call('GET',g,alice);assert.equal(gHistory.body.messages.length,2);
  // Seed old and overflowing history directly in the isolated test DB. The
  // real write path must prune it and GET must not expose expired records.
  const insert=f.db.prepare("INSERT INTO social_chat_messages(id,kind,scope,game,sender,recipient,name,content,at) VALUES(?,'game',?,?,?,NULL,?,?,?)");
  for(let i=0;i<300;i++)insert.run(randomUUID(),publicId,publicId,bob.id,bob.name,'history-'+i,Date.now());
  insert.run(randomUUID(),publicId,publicId,bob.id,bob.name,'expired-message',Date.now()-31*24*3600_000);
  const bounded=await f.call('GET',g,alice);assert.equal(bounded.body.messages.length,100);
  assert.ok(!bounded.body.messages.some((m:any)=>m.text==='expired-message'));
  f.db.prepare('UPDATE social_chat_rates SET at=?').run(Date.now()-61_000);
  assert.equal((await f.call('POST',g,alice,{text:'Accepted after window'})).status,201);
  const count=Number(f.db.prepare("SELECT COUNT(*) n FROM social_chat_messages WHERE kind='game' AND scope=?").get(publicId)?.n);
  assert.ok(count<=250);
  assert.equal(Number(f.db.prepare("SELECT COUNT(*) n FROM social_chat_messages WHERE content='expired-message'").get()?.n),0);
  f.reopen();
  assert.equal((await f.call('GET',g,alice)).body.messages.at(-1).text,'Accepted after window');
});


const DAY=24*3600_000;
function seedRetentionRecords(db:DatabaseSync,now:number,remaining:number){
  const putMessage=db.prepare("INSERT INTO social_chat_messages(id,kind,scope,game,sender,recipient,name,content,at) VALUES(?,'game',?,?,?,NULL,?,?,?)");
  const putReport=db.prepare("INSERT INTO social_chat_reports(id,message_id,kind,game,reporter,sender,name,content,reason,at,status) VALUES(?,?,'game',?,?,?,?,?,'spam',?,'open')");
  const expiringMessage=randomUUID(),freshMessage=randomUUID(),expiringReport=randomUUID(),freshReport=randomUUID();
  putMessage.run(expiringMessage,publicId,publicId,bob.id,bob.name,'Expiring message',now-30*DAY+remaining);
  putMessage.run(freshMessage,publicId,publicId,bob.id,bob.name,'Fresh message',now-29*DAY);
  putReport.run(expiringReport,randomUUID(),publicId,alice.id,bob.id,bob.name,'Expiring report copy',now-90*DAY+remaining);
  // The report of a message has its own lifetime, independent of the original.
  putReport.run(freshReport,expiringMessage,publicId,alice.id,bob.id,bob.name,'Retained fresh report copy',now-89*DAY);
  db.prepare('INSERT INTO social_chat_rates(account,kind,at) VALUES(?,?,?)').run(alice.id,'message',now-61_000);
  return {expiringMessage,freshMessage,expiringReport,freshReport};
}
function retainedContent(db:DatabaseSync){
  const rows=(table:'social_chat_messages'|'social_chat_reports')=>
    db.prepare(`SELECT content FROM ${table} ORDER BY seq`).all().map(row=>row.content);
  return {messages:rows('social_chat_messages'),reports:rows('social_chat_reports'),rates:Number(db.prepare('SELECT COUNT(*) n FROM social_chat_rates').get()?.n)};
}

test('startup removes stored rows at exact age limits and leaves independent report copies until their own expiry',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-07-01T00:00:00Z')});
  const f=await fixture(t);
  const seeded=seedRetentionRecords(f.db,Date.now(),0);
  assert.deepEqual(retainedContent(f.db),{messages:['Expiring message','Fresh message'],reports:['Expiring report copy','Retained fresh report copy'],rates:1});
  // Expired rows never leak through reads before the next cleanup.
  const history=await f.call('GET',['game',publicId],alice),receipts=await f.call('GET',['reports'],alice);
  assert.deepEqual(history.body.messages.map((m:any)=>m.id),[seeded.freshMessage]);
  assert.deepEqual(receipts.body.reports.map((r:any)=>r.id),[seeded.freshReport]);
  assert.equal((await f.call('POST',['report',seeded.expiringMessage],alice,{reason:'spam'})).status,404);
  assert.equal((await f.call('POST',['moderation',publicId,seeded.expiringReport],owner,{action:'dismiss'})).status,404);
  // Reopen without any accepted writes: verify actual SQLite rows, not merely filtered API reads.
  f.reopen();
  assert.deepEqual(retainedContent(f.db),{messages:['Fresh message'],reports:['Retained fresh report copy'],rates:0});
  assert.equal((await f.call('GET',['moderation',publicId],owner)).body.reports[0].message.text,'Retained fresh report copy');
  t.mock.timers.setTime(Date.now()+DAY);
  f.reopen();
  assert.deepEqual(retainedContent(f.db),{messages:[],reports:[],rates:0});
});

test('platform timer sweeps idle chat and reports and stops on close',async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-retention-'));process.env.DATA_DIR=dir;
  t.mock.timers.enable({apis:['Date','setInterval'],now:new Date('2026-07-01T00:00:00Z')});
  const rooms={snapshot:()=>({}),publicActivity:()=>new Map()} as unknown as Parameters<typeof createSocialPlatform>[0];
  const platform=createSocialPlatform(rooms),db=new DatabaseSync(path.join(dir,'social.sqlite'));
  t.after(async()=>{try{await platform.close();db.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}});
  seedRetentionRecords(db,Date.now(),CHAT_RETENTION_SWEEP_MS);
  // No platform.handle requests or accepted chat writes are made during the tick.
  t.mock.timers.tick(CHAT_RETENTION_SWEEP_MS-1);
  assert.deepEqual(retainedContent(db),{messages:['Expiring message','Fresh message'],reports:['Expiring report copy','Retained fresh report copy'],rates:1});
  t.mock.timers.tick(1);
  assert.deepEqual(retainedContent(db),{messages:['Fresh message'],reports:['Retained fresh report copy'],rates:0});
  const clear=t.mock.method(globalThis,'clearInterval');
  await platform.close();
  assert.equal(clear.mock.callCount(),1,'shutdown must clear the retention timer');
  // Repeated close is safe; the timer cannot use the closed database.
  await platform.close();
  t.mock.timers.tick(CHAT_RETENTION_SWEEP_MS);
  assert.equal(clear.mock.callCount(),1);
});


test('reporting cannot resurrect a message that expires while awaiting public-game access',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-07-01T00:00:00Z')});
  const f=await fixture(t);
  const seeded=seedRetentionRecords(f.db,Date.now(),1);
  let reachedLookup!:()=>void,continueLookup!:()=>void;
  const reached=new Promise<void>(resolve=>reachedLookup=resolve);
  const wait=new Promise<void>(resolve=>continueLookup=resolve);
  f.setGameLookupHook(async()=>{reachedLookup();await wait;});
  const request=f.call('POST',['report',seeded.expiringMessage],other,{reason:'privacy'});
  await reached;
  t.mock.timers.setTime(Date.now()+1);
  continueLookup();
  assert.equal((await request).status,404);
  assert.equal(Number(f.db.prepare('SELECT COUNT(*) n FROM social_chat_reports WHERE reporter=?').get(other.id)?.n),0);
});
