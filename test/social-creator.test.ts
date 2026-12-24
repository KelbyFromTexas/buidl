import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import * as store from '../server/store.ts';
import * as board from '../server/board.ts';
import { closeGameData } from '../server/game-data.ts';
import { createCreator } from '../server/social/creator.ts';
import type { SocialDeps, SocialRequest } from '../server/social/contracts.ts';
import type { User } from '../server/auth.ts';

test('creator community reuses board vote identity, bounds data and requires public listing and owner authority',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'pump-creator-'));
  const prior=process.env.DATA_DIR;process.env.DATA_DIR=dir;
  const dbPath=path.join(dir,'social.sqlite');
  let db=new DatabaseSync(dbPath);
  const account=(id:string)=>({id,name:id} as User);
  const owner=account('owner'), player=account('player'), second=account('second');
  const activity:string[]=[];
  const blockedPairs=new Set<string>();
  const blocked=(a:string,b:string)=>blockedPairs.has(a+':'+b)||blockedPairs.has(b+':'+a);
  const deps=():SocialDeps=>({db,getGame:store.getGame,listGames:store.listGames,snapshot:()=>({}) as never,blocked,contactable:()=>true,publicActivity:()=>new Map(),recentActivity:()=>new Map(),recordActivity:(...args)=>{activity.push(args.join(':'));}});
  let service=createCreator(deps());
  const make=async()=>store.createGame({ownerId:owner.id,title:'Creator community'});
  try {
    const game=await make();const id=game.id;
    const req=(method:string,suffix='',user:User|null=null,body:Record<string,unknown>={},gameId=id)=>service.handle({method,parts:[gameId,...(suffix?suffix.split('/'):[])],query:new URLSearchParams(),user,body:async()=>body} satisfies SocialRequest);
    const state=async(user:User|null=null)=>(await req('GET','',user)).body as any;
    const fails=(p:Promise<unknown>,status:number)=>assert.rejects(p,(e:any)=>e.status===status);
    assert.equal(game.remixAllowed,false);
    await fails(Promise.resolve(req('GET')),404);
    assert.deepEqual((await state(owner)).feedback,[]);
    await fails(Promise.resolve(req('POST','feedback',owner,{text:'private'})),404);
    await store.publish(id);
    const first=await state();assert.equal(first.listed,true);assert.equal(first.releases.length,1);assert.equal(first.releases[0].version,1);
    await fails(Promise.resolve(req('POST','feedback',null,{text:'sign in'})),401);
    await fails(Promise.resolve(req('POST','feedback',player,{text:'x'.repeat(501)})),400);
    const feedback=(await req('POST','feedback',player,{text:'Better maps <script>bad()</script>'})).body as {id:string};
    const existing=await board.findWish(feedback.id);assert.equal(existing?.userId,player.id);
    await Promise.all(Array.from({length:4},()=>req('POST',`feedback/${feedback.id}/vote`,second)));
    await board.vote(existing!,owner,blocked); // existing Studio/Play board uses same vote record
    let visible=(await state(second)).feedback[0];assert.equal(visible.votes,2);assert.equal(visible.voted,true);assert.equal(visible.userId,undefined);
    assert.equal(activity.length,2); // duplicate vote retries did not create fake activity
    assert.equal(visible.canVote,true);
    for(const pair of [player.id+':'+second.id,second.id+':'+player.id]){
      blockedPairs.add(pair);
      assert.deepEqual((await state(second)).feedback,[]);
      await fails(Promise.resolve(req('POST',`feedback/${feedback.id}/vote`,second)),403);
      assert.equal((await state()).feedback[0].id,feedback.id,'anonymous feedback remains public');
      assert.equal((await state(owner)).feedback[0].id,feedback.id);
      blockedPairs.delete(pair);
    }
    blockedPairs.add(owner.id+':'+player.id);
    assert.equal((await state(owner)).feedback[0].canVote,false);
    await fails(Promise.resolve(req('POST',`feedback/${feedback.id}/vote`,owner)),403);
    // Owner's moderation, even if the owner cannot vote, still works.
    await req('PUT',`feedback/${feedback.id}/status`,owner,{status:'planned'});
    assert.equal((await state(owner)).feedback[0].status,'planned');
    blockedPairs.clear();
    await fails(Promise.resolve(req('PUT',`feedback/${feedback.id}/status`,player,{status:'planned'})),404);
    await fails(Promise.resolve(req('PUT',`feedback/${feedback.id}/status`,owner,{status:'private'})),400);
    await req('PUT',`feedback/${feedback.id}/status`,owner,{status:'planned'});
    await fails(Promise.resolve(req('POST','announcements',player,{title:'Fake',body:'No'})),404);
    await fails(Promise.resolve(req('POST','announcements',owner,{title:'x',body:'x'.repeat(1201)})),400);
    const note=(await req('POST','announcements',owner,{title:'Next update',body:'New area <img onerror=bad()>'})).body as {id:string};
    assert.equal((await state()).feedback[0].status,'planned');
    assert.equal((await state()).announcements[0].title,'Next update');
    const v=await store.saveVersion(id,'// draft-only code','SECRET DRAFT NOTE',{wish:'PRIVATE WISH',summary:'PRIVATE SUMMARY'},1);
    await board.markGranted(existing!,v);
    visible=(await state()).feedback[0];assert.equal(visible.grantedVersion,undefined);
    assert.equal(visible.canVote,false,'granted wishes are closed independently of explicit editorial status');
    await fails(Promise.resolve(req('POST',`feedback/${feedback.id}/vote`,second)),403);
    assert.deepEqual((await state()).releases.map((x:any)=>x.version),[1]);
    assert.ok(!JSON.stringify(await state()).includes('PRIVATE'));
    const another=await make();await store.publish(another.id);
    await fails(Promise.resolve(req('POST',`feedback/${feedback.id}/vote`,second,{},another.id)),404);
    await fails(Promise.resolve(req('DELETE',`announcements/${note.id}`,owner,{},another.id)),404);
    // Persist status and announcements through closing/reopening both databases.
    db.close();closeGameData(dir);db=new DatabaseSync(dbPath);service=createCreator(deps());
    assert.equal((await state()).feedback[0].status,'planned');
    assert.equal((await state()).announcements[0].id,note.id);
    await req('DELETE',`announcements/${note.id}`,owner);
    assert.deepEqual((await state()).announcements,[]);
    for (let i=0;i<20;i++) await req('POST','announcements',owner,{title:'Update '+i,body:'Details'});
    await fails(Promise.resolve(req('POST','announcements',owner,{title:'One too many',body:'Details'})),409);
    assert.equal((await state()).announcements.length,20);
    await store.setDetails(id,{unlisted:true});
    await store.publish(id,v);
    const hidden=await store.saveVersion(id,'// never listed','private hidden',undefined,v);
    await store.publish(id,hidden);
    await store.publish(id,v); // a listed version follows, the hidden one must stay absent
    await fails(Promise.resolve(req('GET','',player)),404);
    await fails(Promise.resolve(req('POST',`feedback/${feedback.id}/vote`,player)),404);
    assert.deepEqual((await state(owner)).releases,[]);
    await store.setDetails(id,{unlisted:false});
    assert.deepEqual((await state()).releases.map((x:any)=>x.version),[v,1]);
    await store.publish(id,1); // rollback is a real distinct release event
    assert.deepEqual((await state()).releases.map((x:any)=>x.version),[1,v,1]);
    await store.publish(id,1);assert.equal((await state()).releases.length,3);
    await store.unpublish(id);await fails(Promise.resolve(req('GET')),404);
  }finally{db.close();closeGameData(dir);if(prior===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prior;await rm(dir,{recursive:true,force:true});}
});

test('remix policy is enforced at actual source-store copy, including legacy and own draft',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'pump-remix-'));
  const prior=process.env.DATA_DIR;process.env.DATA_DIR=dir;
  try{
    const owner='owner', player='player';
    const game=await store.createGame({ownerId:owner,title:'Private original'});
    const copy=(ownerId=player)=>store.createGame({ownerId,title:'Copy',remixOf:game.id});
    await assert.rejects(copy(),(e:any)=>e.status===403);
    await store.publish(game.id);
    await assert.rejects(copy(),(e:any)=>e.status===403);
    await assert.rejects(store.setRemixAllowed(game.id,player,true),(e:any)=>e.status===404);
    await store.setRemixAllowed(game.id,owner,true);
    const publicCode=await store.readCode(game.id,'live');
    await store.saveVersion(game.id,'// private draft','draft',undefined,1);
    assert.equal(await store.readCode((await copy()).id,'draft'),publicCode);
    const disabling=store.setRemixAllowed(game.id,owner,false);
    await assert.rejects(copy(),(e:any)=>e.status===403);await disabling;
    assert.equal(await store.readCode((await copy(owner)).id,'draft'),'// private draft');
    const file=path.join(dir,'games',game.id,'game.json');
    const legacy=JSON.parse(await readFile(file,'utf8'));delete legacy.remixAllowed;
    await writeFile(file,JSON.stringify(legacy));
    assert.equal(await store.readCode((await copy()).id,'draft'),publicCode);
    await store.unpublish(game.id);
    await assert.rejects(copy(),(e:any)=>e.status===403);
  }finally{closeGameData(dir);if(prior===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prior;await rm(dir,{recursive:true,force:true});}
});

test('players see what became of a granted wish, never the private version, and the creator has the last word',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'pump-granted-'));
  const prior=process.env.DATA_DIR;process.env.DATA_DIR=dir;
  const db=new DatabaseSync(path.join(dir,'social.sqlite'));
  const owner={id:'owner',name:'owner'} as User, player={id:'player',name:'player'} as User;
  const service=createCreator({db,getGame:store.getGame,listGames:store.listGames,snapshot:()=>({}) as never,blocked:()=>false,contactable:()=>true,publicActivity:()=>new Map(),recentActivity:()=>new Map(),recordActivity:()=>{}} as unknown as SocialDeps);
  try{
    const {id}=await store.createGame({ownerId:owner.id,title:'Granted'});await store.publish(id);
    const wish=await board.addWish(id,player,'make it snow');
    const req=(method:string,suffix='',body:Record<string,unknown>={})=>service.handle({method,parts:[id,...(suffix?suffix.split('/'):[])],query:new URLSearchParams(),user:owner,body:async()=>body} satisfies SocialRequest);
    const shown=async()=>((await req('GET')).body as any).feedback[0];
    const set=async(status:string)=>(await req('PUT',`feedback/${wish.id}/status`,{status})).body;
    assert.equal((await shown()).status,'open');
    const granted=await store.saveVersion(id,'// snow','snow',undefined,1);await board.markGranted(wish,granted);
    assert.equal((await shown()).status,'in-progress','granted, but only in the draft');
    assert.equal((await shown()).grantedVersion,undefined);
    await store.publish(id,granted);assert.equal((await shown()).status,'released');
    const later=await store.saveVersion(id,'// snow and wind','wind',undefined,granted);
    await store.publish(id,later);assert.equal((await shown()).status,'released','still in a release built on it');
    // Restore as a new revision, exactly like the History restore endpoint.
    const restored=await store.saveVersion(id,await store.readCode(id,1),'Restored revision 1',undefined,later,undefined,1);
    await store.publish(id,restored);
    assert.equal((await shown()).status,'in-progress','restoring old content must not imply a granted wish is still live');
    assert.equal((await store.listVersions(id)).find(v=>v.n===restored)?.parent,later,'preserve editing ancestry for hot handoff');
    await store.setDraft(id,1);
    const without=await store.saveVersion(id,'// sun','sun',undefined,1);
    await store.publish(id,without);assert.equal((await shown()).status,'in-progress','a newer release that left it out');
    assert.deepEqual(await set('declined'),{status:'declined'});assert.equal((await shown()).status,'declined');
    assert.deepEqual(await set('open'),{status:'in-progress'},'open gives the wish its own status back');
  }finally{db.close();closeGameData(dir);if(prior===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prior;await rm(dir,{recursive:true,force:true});}
});
