import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServers } from '../server/app.ts';
import { createGame, publish } from '../server/store.ts';

test('legacy and community feedback share blocking in both directions, safe projections, and creator moderation', {timeout:35_000}, async t => {
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-feedback-blocking-'));process.env.DATA_DIR=dir;
  let calls=0,lastWish='';
  const s=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>({genieMode:()=> 'api',grantWish:async o=>{calls++;lastWish=o.wish;return {code:o.code+'\n// fixture feedback',summary:'Fixture complete'};}}),
    testCredits:true,requireLoginToWish:false,writesPerMinute:5000,readsPerMinute:5000,guestsPerMinute:5000});
  t.after(async()=>{try{await s.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}});
  async function call(p:string,token?:string,body?:unknown,method=body===undefined?'GET':'POST',expect=200){
    const response=await fetch(s.appOrigin+'/api/'+p,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await response.json();assert.equal(response.status,expect,p+' '+JSON.stringify(value));return value;
  }
  const owner=await call('guest',undefined,{name:'Owner'}),author=await call('guest',undefined,{name:'Author'}),builder=await call('guest',undefined,{name:'Builder'}),other=await call('guest',undefined,{name:'Other'});
  const game=await createGame({ownerId:owner.user.id,title:'Feedback fixture',template:'blank'});await publish(game.id);
  const legacy='games/'+game.id+'/wishes',community='social/creator/'+game.id;
  const a=await call(legacy,author.token,{text:'Author contribution'},'POST',201);
  const b=await call(community+'/feedback',builder.token,{text:'Builder contribution'},'POST',201);
  const listLegacy=(token?:string)=>call(legacy,token);
  const listCommunity=async(token?:string)=>(await call(community,token)).feedback;
  const ids=(list:any[])=>list.map(w=>w.id).sort();
  const safe=(w:any)=>{assert.equal(w.userId,undefined);assert.equal(w.voters,undefined);};
  const voteLegacy=(id:string,token:string,expect=200)=>call('wishes/'+id+'/vote',token,{},'POST',expect);
  const voteCommunity=(id:string,token:string,expect=200)=>call(community+'/feedback/'+id+'/vote',token,{},'POST',expect);
  const block=(who:any,target:any,on:boolean)=>call('social/profiles/block',who.token,{target:target.user.id},on?'POST':'DELETE');
  safe(a); assert.equal(a.gameId,game.id);
  assert.deepEqual(ids(await listLegacy(other.token)),[a.id,b.id].sort());
  assert.deepEqual(ids(await listCommunity(other.token)),[a.id,b.id].sort());
  for(const records of [await listLegacy(other.token),await listCommunity(other.token),await listLegacy(),await listCommunity()]) records.forEach(safe);

  // Both views suppress either side of a block for signed-in non-owners,
  // regardless of who issued the block. Neither vote route may bypass it.
  for(const [who,target] of [[author,builder],[builder,author]]){
    await block(who,target,true);
    for(const list of [listLegacy,listCommunity]){
      assert.deepEqual(ids(await list(author.token)),[a.id]);
      assert.deepEqual(ids(await list(builder.token)),[b.id]);
      assert.deepEqual(ids(await list(other.token)),[a.id,b.id].sort());
      assert.deepEqual(ids(await list()),[a.id,b.id].sort(),'public feedback remains public to anonymous readers');
    }
    await voteLegacy(a.id,builder.token,403);await voteCommunity(a.id,builder.token,403);
    await voteLegacy(b.id,author.token,403);await voteCommunity(b.id,author.token,403);
    assert.ok((await listLegacy(other.token)).every((w:any)=>w.votes===0));
    await block(who,target,false);
  }
  // No block: the two interfaces share one durable vote.
  safe(await voteLegacy(a.id,other.token));
  assert.equal((await voteCommunity(a.id,other.token)).votes,1);
  assert.equal((await listCommunity(other.token)).find((w:any)=>w.id===a.id).voted,true);

  // Moderators may see blocked-authored feedback and set editorial status,
  // but they may not cast a vote across that block.
  await block(owner,author,true);
  for(const list of [listLegacy,listCommunity]){
    const w=(await list(owner.token)).find((w:any)=>w.id===a.id);assert.ok(w);safe(w);assert.equal(w.canVote,false);
  }
  await voteLegacy(a.id,owner.token,403);await voteCommunity(a.id,owner.token,403);
  await call(community+'/feedback/'+a.id+'/status',owner.token,{status:'planned'},'PUT');
  assert.equal((await listCommunity(owner.token)).find((w:any)=>w.id===a.id).status,'planned');

  // The owner can add a builder and grant spending through the existing
  // workflow. A blocked author reference is rejected before provider work;
  // unblocked builder and owner moderation references still function.
  const gamePath='games/'+game.id;
  const {invite}=await call(gamePath+'/builders/invite',owner.token,{});
  await call(gamePath+'/builders',builder.token,{invite});
  await call(gamePath+'/budget/credits',owner.token,{amount:'10',ref:'feedback-credits'});
  await call(gamePath+'/budget',owner.token,{on:true,dayLimit:'5',jobLimit:'1'},'PUT');
  await call(gamePath+'/builders',owner.token,{wishLimit:'2'},'PUT');
  await block(author,builder,true);
  const wishReq=(base:number)=>({text:'Use the suggestion',base,review:false,runId:randomUUID(),context:[{kind:'wish',id:a.id}],constraints:''});
  const ask=(token:string,base:number)=>fetch(s.appOrigin+'/api/'+gamePath+'/wish',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(wishReq(base))});
  const rejected=await ask(builder.token,1);assert.equal(rejected.status,404,await rejected.text());assert.equal(calls,0);
  await block(author,builder,false);
  const allowed=await ask(builder.token,1);assert.equal(allowed.status,200);assert.match(await allowed.text(),/"done"/);assert.match(lastWish,/Author contribution/);
  const moderated=await ask(owner.token,2);assert.equal(moderated.status,200);assert.match(await moderated.text(),/"done"/);assert.match(lastWish,/Author contribution/);
  assert.equal(calls,2);
});
