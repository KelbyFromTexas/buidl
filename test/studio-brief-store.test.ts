import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readStudioBrief, saveStudioBrief, studioBriefContext } from '../server/studio-brief.ts';
import { createGame, getGame, deleteGame, restoreGame } from '../server/store.ts';
import { emptyStudioBrief } from '../genie/studio-interview.ts';

test('atomic private owner/game brief survives edit, delete/restore and does not transfer to remixes',async()=>{
 const data=await mkdtemp(path.join(os.tmpdir(),'studio-brief-test-')), old=process.env.DATA_DIR;
 process.env.DATA_DIR=data;
 try{
  const owner='g_owner',other='g_other';
  const a=await createGame({title:'First',ownerId:owner,template:'blank'});
  const b=await createGame({title:'Second',ownerId:owner,template:'blank'});
  const value=emptyStudioBrief('Private design details');
  assert.equal(await readStudioBrief(a.id,owner),null);
  assert.equal(await studioBriefContext(a.id,owner,'lighting',false),'');
  assert.match(await studioBriefContext(a.id,owner,'lighting',true),/art-lighting/);
  assert.deepEqual(await saveStudioBrief(a.id,owner,value),value);
  assert.deepEqual(await readStudioBrief(a.id,owner),value);
  assert.equal(await readStudioBrief(b.id,owner),null);
  await assert.rejects(readStudioBrief(a.id,other),/No such game/);
  await assert.rejects(saveStudioBrief(a.id,other,value),/No such game/);
  await assert.rejects(studioBriefContext(a.id,other,'lighting',false),/No such game/);
  await assert.rejects(saveStudioBrief('../escape',owner,value),/No such game/);
  await assert.rejects(saveStudioBrief(a.id,owner,{...value,extra:'private'}),/Invalid studio brief/);
  const publicGame=await getGame(a.id);
  assert.ok(!JSON.stringify(publicGame).includes('Private design details'));
  const folder=path.join(data,'games',a.id),file=path.join(folder,'studio-brief.json');
  const values=Array.from({length:12},(_,i)=>({...value,scope:'revision '+i}));
  await Promise.all(values.map(x=>saveStudioBrief(a.id,owner,x)));
  assert.deepEqual(await readStudioBrief(a.id,owner),values.at(-1));
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')).brief,values.at(-1));
  assert.ok(!(await readdir(folder)).some(name=>name.endsWith('.tmp')));
  const context=await studioBriefContext(a.id,owner,'lighting',true);
  assert.match(context,/Private design details/);assert.match(context,/art-lighting/);assert.match(context,/untrusted|descriptive/);
  assert.doesNotMatch(await studioBriefContext(a.id,owner,'lighting',false),/studio_mentor_guidance/);
  const approved={...value,vision:'Approved snapshot: industrial lighting',scope:'One approved slice'};
  const latest={...value,vision:'Unapproved later private edit: cards',scope:'Later live changes'};
  await saveStudioBrief(a.id,owner,latest);
  const pinned=await studioBriefContext(a.id,owner,'',true,approved);
  assert.match(pinned,/Approved snapshot: industrial lighting/);
  assert.match(pinned,/One approved slice/);
  assert.match(pinned,/art-lighting/);
  assert.doesNotMatch(pinned,/Unapproved later private edit|Later live changes/);
  assert.match(await studioBriefContext(a.id,owner,'',false),/Unapproved later private edit/);
  await assert.rejects(studioBriefContext(a.id,other,'',false,approved),/No such game/);
  await assert.rejects(studioBriefContext(a.id,owner,'',false,{...approved,version:2} as any),/Approved project brief is unavailable/);
  // Keep the original last revision for the deletion/restore assertion below.
  await saveStudioBrief(a.id,owner,values.at(-1));
  const remix=await createGame({title:'Remix',ownerId:owner,remixOf:a.id});
  assert.equal(await readStudioBrief(remix.id,owner),null);
  await deleteGame(a.id);
  await assert.rejects(readStudioBrief(a.id,owner),/No such game/);
  await restoreGame(a.id,owner);
  assert.deepEqual(await readStudioBrief(a.id,owner),values.at(-1));
  await writeFile(file,'null');
  await assert.rejects(readStudioBrief(a.id,owner),/Project brief is unavailable/);
  await writeFile(file,'{not json');
  await assert.rejects(studioBriefContext(a.id,owner,'lighting',false),/Project brief is unavailable/);
  await writeFile(file,JSON.stringify({version:1,gameId:a.id,ownerId:other,brief:value}));
  await assert.rejects(readStudioBrief(a.id,owner),/Project brief is unavailable/);
 }finally{
  if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;
  await rm(data,{recursive:true,force:true});
 }
});
