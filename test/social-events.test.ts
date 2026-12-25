import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createEvents,weeklyJam} from '../server/social/events.ts';
import type {SocialDeps} from '../server/social/contracts.ts';
import type {Game} from '../server/store.ts';
const monday=Date.UTC(2026,11,21),day=86400000;
const game=(id:string,ownerId:string,more:Partial<Game>={}):Game=>({id,ownerId,title:id,live:2,draft:2,createdAt:monday,...more});
function fixture(db:DatabaseSync){
  let now=monday+60_000;
  const games=[game('one','alice'),game('two','bob'),game('hidden','alice',{unlisted:true}),game('draft','alice',{live:null}),game('privateRoom','alice',{hosting:{access:'invite',maxPlayers:4}})];
  let block=false;
  const activities:string[]=[];
  const deps:SocialDeps={db,getGame:async id=>games.find(g=>g.id===id)??null,listGames:async()=>games,snapshot:()=>[] as never,publicActivity:()=>new Map(),recentActivity:()=>new Map(),recordActivity:(g,u)=>{activities.push(g+':'+u)},blocked:(a,b)=>block&&a!==b&&[a,b].includes('alice'),contactable:()=>true};
  const service=createEvents(deps,()=>now);
  const call=async(method:string,route='',user:string|null='alice',body:Record<string,unknown>={},query='')=>(await service.handle({method,parts:route?route.split('/'):[],query:new URLSearchParams(query),user:user?{id:user,name:user}:null,body:async()=>body})).body as any;
  return {call,games,activities,setTime:(n:number)=>{now=n},block:()=>{block=true}};
}
test('UTC Monday rollover deterministic, no mutation of closed jam',async()=>{
  const db=new DatabaseSync(':memory:');try{
    const f=fixture(db);
    assert.notEqual(weeklyJam(monday-1).id,weeklyJam(monday).id);
    assert.equal(weeklyJam(monday).start,monday);assert.equal(weeklyJam(monday).end,monday+7*day);
    const j=(await f.call('GET')).jams[0];
    await assert.rejects(f.call('POST','jams/'+j.id+'/join',null),{status:401});
    await f.call('POST','jams/'+j.id+'/join');await f.call('POST','jams/'+j.id+'/join');
    await f.call('POST','jams/'+j.id+'/submit','alice',{game:'one'});
    f.setTime(monday+7*day);
    const list=await f.call('GET');
    assert.equal(list.jams[0].members,0);assert.equal(list.jams[1].members,1);assert.equal(list.jams[1].submissions[0].id,'one');
    await assert.rejects(f.call('POST','jams/'+j.id+'/leave'),{status:409});
  }finally{db.close();}
});
test('jam owner/listed/published validation, one entry, withdrawal and block filtering',async()=>{
  const db=new DatabaseSync(':memory:');try{
    const f=fixture(db),j=(await f.call('GET')).jams[0];
    const submit='jams/'+j.id+'/submit',join='jams/'+j.id+'/join';
    await assert.rejects(f.call('POST',submit,'alice',{game:'one'}),{status:409});
    await f.call('POST',join);
    await assert.rejects(f.call('POST',submit,'alice',{game:'two'}),{status:403});
    for(const id of ['hidden','draft'])await assert.rejects(f.call('POST',submit,'alice',{game:id}),{status:404});
    await f.call('POST',submit,'alice',{game:'one'});await f.call('POST',submit,'alice',{game:'one'});
    assert.equal((await f.call('GET')).jams[0].submissions.length,1);
    f.games[0]!.unlisted=true;assert.equal((await f.call('GET')).jams[0].submissions.length,0);
    f.games[0]!.unlisted=false;f.block();assert.equal((await f.call('GET','','bob')).jams[0].submissions.length,0);
    await f.call('POST','jams/'+j.id+'/leave');assert.equal((await f.call('GET')).jams[0].members,0);
  }finally{db.close();}
});
test('host bounds, RSVP cap and idempotency, owner cancellation and persistent state',async()=>{
  const dir=mkdtempSync(path.join(tmpdir(),'events-'));let db=new DatabaseSync(path.join(dir,'events.db'));
  try{
    let f=fixture(db);
    const body={game:'one',title:'Play together',description:'Meet at the normal game page.',start:monday+3600_000,end:monday+7200_000,capacity:2};
    await assert.rejects(f.call('POST','sessions','bob',body),{status:403});
    await assert.rejects(f.call('POST','sessions','alice',{...body,game:'privateRoom'}),{status:400});
    await assert.rejects(f.call('POST','sessions','alice',{...body,start:monday}),{status:400});
    const {id}=await f.call('POST','sessions','alice',body);
    const rsvp='sessions/'+id+'/rsvp';
    await Promise.all([f.call('POST',rsvp,'bob'),f.call('POST',rsvp,'bob')]);
    assert.deepEqual(f.activities,['one:bob']);
    await f.call('POST',rsvp,'carol');await assert.rejects(f.call('POST',rsvp,'dan'),{status:409});
    await assert.rejects(f.call('POST','sessions/'+id+'/cancel','bob'),{status:404});
    db.close();db=new DatabaseSync(path.join(dir,'events.db'));f=fixture(db);
    assert.equal((await f.call('GET','','bob')).sessions[0].joined,true);
    assert.equal((await f.call('GET','','bob')).sessions[0].rsvps,2);
    await f.call('POST','sessions/'+id+'/leave','bob');await f.call('POST',rsvp,'dan');
    await f.call('POST','sessions/'+id+'/cancel','alice');
    assert.equal((await f.call('GET','','alice')).history[0].cancelled,true);
    assert.equal((await f.call('GET','','dan')).history[0].cancelled,true);
    assert.equal((await f.call('GET','','eve')).sessions.length,0);
    await assert.rejects(f.call('POST',rsvp,'bob'),{status:409});
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});


test('sessions become unavailable when the world switches to private rooms, unlisted or unpublished; owner and RSVP holder keep controls only',async()=>{
  const db=new DatabaseSync(':memory:');try{
    const f=fixture(db);
    const body={game:'one',title:'Public session',description:'Meet at the regular game page.',start:monday+3600_000,end:monday+7200_000,capacity:4};
    const {id}=await f.call('POST','sessions','alice',body);
    await f.call('POST','sessions/'+id+'/rsvp','bob');
    assert.equal((await f.call('GET','','carol')).sessions[0].available,true);
    f.games[0]!.hosting={access:'invite',maxPlayers:4};
    assert.equal((await f.call('GET','','carol')).sessions.length,0);
    for(const person of ['alice','bob']){
      const s=(await f.call('GET','',person)).sessions[0];
      assert.equal(s.available,false);assert.match(s.unavailableReason,/private rooms only/);
      assert.equal(s.owned,person==='alice');assert.equal(s.joined,person==='bob');
    }
    await assert.rejects(f.call('POST','sessions/'+id+'/rsvp','carol'),{status:404});
    f.games[0]!.unlisted=true;
    f.games[0]!.title='Private newer game title';
    for(const person of ['alice','bob']){
      const s=(await f.call('GET','',person)).sessions[0];
      assert.equal(s.available,false);assert.match(s.unavailableReason,/no longer publicly listed/);
      assert.equal(s.game,null);assert.doesNotMatch(JSON.stringify(s),/Private newer game title/);
    }
    f.games[0]!.unlisted=false;f.games[0]!.live=null;
    assert.equal((await f.call('GET','','bob')).sessions[0].game,null);
    await f.call('POST','sessions/'+id+'/cancel','alice');
    assert.equal((await f.call('GET','','bob')).sessions.length,0);
    assert.equal((await f.call('GET','','bob')).history[0].cancelled,true);
    await f.call('POST','sessions/'+id+'/leave','bob');
    assert.equal((await f.call('GET','','bob')).history.length,0);
  }finally{db.close();}
});

test('active events cannot be displaced by cancelled history, which is bounded and separately paginated',async()=>{
  const db=new DatabaseSync(':memory:');try{
    const f=fixture(db);
    const insert=db.prepare('INSERT INTO social_sessions VALUES(?,?,?,?,?,?,?,?,?,?)');
    for(let i=0;i<200;i++)insert.run('cancelled-'+i,'alice','one','Cancelled event','',monday+120_000+i,monday+800_000+i,4,1,monday);
    insert.run('active','alice','one','Active event','',monday+900_000,monday+1800_000,4,0,monday);
    insert.run('old','alice','one','Expired history','',monday-100*day,monday-99*day,4,1,monday-100*day);
    const owner=await f.call('GET','','alice'),visitor=await f.call('GET','','bob');
    assert.deepEqual(owner.sessions.map((s:any)=>s.id),['active']);
    assert.deepEqual(visitor.sessions.map((s:any)=>s.id),['active']);
    assert.equal(owner.history.length,25);assert.equal(owner.historyNextOffset,25);
    assert.equal(visitor.history.length,0);assert.equal(visitor.historyNextOffset,null);
    const page2=await f.call('GET','','alice',{},'historyOffset=25');
    assert.equal(page2.history.length,25);assert.equal(page2.historyNextOffset,50);
    assert.equal(page2.history.some((s:any)=>owner.history.some((r:any)=>r.id===s.id)),false);
    const last=await f.call('GET','','alice',{},'historyOffset=175');
    assert.equal(last.history.length,25);assert.equal(last.historyNextOffset,null);
    assert.equal(last.history.some((s:any)=>s.id==='old'),false);
    await assert.rejects(f.call('GET','','alice',{},'historyOffset=10001'),{status:400});
    await assert.rejects(f.call('GET','','alice',{},'historyOffset=-1'),{status:400});
    await f.call('POST','sessions/active/cancel','alice');
    assert.equal((await f.call('GET','','alice')).sessions.length,0);
  }finally{db.close();}
});
