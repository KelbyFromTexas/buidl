import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createProfileAchievements,MAX_ACHIEVEMENT_PINS} from '../server/social/profile-achievements.ts';
import {award,myProfile} from '../server/players.ts';
import {createGame,publish,unpublish,setDetails,countPlay} from '../server/store.ts';

test('showcase pins real records only; public payloads hide drafts, unlisted games and hidden pins',async()=>{
  const prior=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'profile-achievement-'));process.env.DATA_DIR=dir;
  const dbFile=path.join(dir,'social.sqlite');let db=new DatabaseSync(dbFile);
  try{
    const owner={id:'player-owner',name:'Owner'},other={id:'other-creator',name:'Other'},empty={id:'player-empty',name:'Empty'};
    await myProfile(owner);await myProfile(empty);
    let service=createProfileAchievements(db);
    assert.deepEqual(await service.get(empty.id,false),{items:[],pins:[],maxPins:MAX_ACHIEVEMENT_PINS});
    await assert.rejects(service.set(empty.id,{pins:['m:creator']}),(e:any)=>e.status===409);
    const listed=await createGame({ownerId:owner.id,title:'Listed field',template:'blank'});
    const hidden=await createGame({ownerId:owner.id,title:'SECRET unlisted',template:'blank'});
    const draft=await createGame({ownerId:owner.id,title:'SECRET draft',template:'blank'});
    const thirdPartyDraft=await createGame({ownerId:other.id,title:'SECRET third party draft title',template:'blank'});
    await publish(listed.id);await publish(hidden.id);await setDetails(hidden.id,{unlisted:true});
    await countPlay(listed.id);
    await award(owner,listed.id,'first-award','Found the path');
    await award(owner,hidden.id,'hidden-award','SECRET unlisted award');
    await award(owner,draft.id,'draft-award','SECRET draft award');
    await award(owner,thirdPartyDraft.id,'third-award','Previous private report');
    await award(other,listed.id,'first-award','Other player report');

    const publicView=await service.get(owner.id,true);
    assert.deepEqual(publicView.items.filter(x=>x.source==='platform').map(x=>x.key).sort(),['m:creator','m:first-visit','m:publisher']);
    assert.ok(publicView.items.filter(x=>x.source==='platform').every(x=>x.verified));
    assert.equal(publicView.items.filter(x=>x.source==='game').length,1);
    const publicAward=publicView.items.find(x=>x.source==='game')!;
    assert.equal(publicAward.title,'Found the path');assert.equal(publicAward.gameTitle,'Listed field');assert.equal(publicAward.verified,false);
    assert.match(publicAward.description,/Client-reported/);
    assert.doesNotMatch(JSON.stringify(publicView),/SECRET|first-award|player-owner|ownerId|XP|wallet|currency/);
    for(const game of [listed,hidden,draft,thirdPartyDraft])assert.ok(!JSON.stringify(publicView).includes(game.id),'no raw game identifier');
    const own=await service.get(owner.id,false);
    assert.equal(own.items.filter(x=>x.source==='game').length,4);
    assert.equal(own.items.find(x=>x.title==='SECRET draft award')?.gameTitle,'SECRET draft');
    assert.equal(own.items.find(x=>x.title==='Previous private report')?.gameTitle,'Unavailable or private game');
    assert.ok(!JSON.stringify(own).includes(thirdPartyDraft.title),'private third-party metadata is never returned');

    const hiddenKey=own.items.find(x=>x.title==='SECRET unlisted award')!.key;
    const otherKey=(await service.get(other.id,false)).items.find(x=>x.source==='game')!.key;
    assert.notEqual(otherKey,publicAward.key,'opaque game award keys are scoped to the player');
    await assert.rejects(service.set(owner.id,{pins:[otherKey]}),(e:any)=>e.status===409);
    for(const bad of [
      {pins:[publicAward.key,publicAward.key]}, {pins:Array(7).fill('m:creator')}, {pins:['invented']},
      {pins:[publicAward.key],owner:other.id}, {pins:'m:creator'}, null,
    ])await assert.rejects(service.set(owner.id,bad),(e:any)=>e.status===400);

    const chosen=[hiddenKey,'m:publisher',publicAward.key];
    const saved=await service.set(owner.id,{pins:chosen});
    assert.deepEqual(saved.pins,chosen);assert.deepEqual(saved.items.slice(0,3).map(x=>x.key),chosen);
    assert.ok(saved.items.slice(0,3).every(x=>x.pinned));
    assert.deepEqual((await service.get(owner.id,true)).pins,['m:publisher',publicAward.key]);
    assert.doesNotMatch(JSON.stringify(await service.get(owner.id,true)),new RegExp(hiddenKey));

    // Reopen to prove that pin choices persist.
    db.close();db=new DatabaseSync(dbFile);service=createProfileAchievements(db);
    assert.deepEqual((await service.get(owner.id,false)).pins,chosen);
    await unpublish(listed.id);
    assert.deepEqual((await service.get(owner.id,true)).items,[],'private/unlisted games never count toward public milestones');
    assert.deepEqual((await service.get(owner.id,true)).pins,[]);
    assert.deepEqual((await service.get(owner.id,false)).pins,chosen,'private pins stay saved without leaking publicly');
    await publish(listed.id);
    assert.deepEqual((await service.get(owner.id,true)).pins,['m:publisher',publicAward.key]);
    await setDetails(listed.id,{unlisted:true});
    assert.deepEqual((await service.get(owner.id,true)).items,[]);
    await setDetails(listed.id,{unlisted:false});
    assert.deepEqual((await service.get(owner.id,true)).pins,['m:publisher',publicAward.key]);
    assert.deepEqual((await service.set(owner.id,{pins:[]})).pins,[]);
  }finally{db.close();if(prior===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prior;await rm(dir,{recursive:true,force:true});}
});

test('showcase has bounded responses and a pin survives newer awards',async()=>{
  const prior=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'profile-achievements-cap-'));process.env.DATA_DIR=dir;
  const db=new DatabaseSync(':memory:');
  try{
    const player={id:'cap-player',name:'Cap player'},g1=await createGame({ownerId:player.id,title:'One',template:'blank'}),g2=await createGame({ownerId:player.id,title:'Two',template:'blank'});
    await publish(g1.id);await publish(g2.id);
    await award(player,g1.id,'old-award','Old award');
    const service=createProfileAchievements(db),key=(await service.get(player.id,false)).items.find(x=>x.title==='Old award')!.key;
    await service.set(player.id,{pins:[key]});
    await Promise.all([...Array.from({length:99},(_,i)=>award(player,g1.id,'one-'+i,'Award one '+i)),...Array.from({length:25},(_,i)=>award(player,g2.id,'two-'+i,'Award two '+i))]);
    const view=await service.get(player.id,true);
    assert.equal(view.items.length,100);
    assert.equal(view.items[0].key,key);
    assert.deepEqual(view.pins,[key]);
  }finally{db.close();if(prior===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=prior;await rm(dir,{recursive:true,force:true});}
});
