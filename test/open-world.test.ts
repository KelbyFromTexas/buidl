import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createWorld} from '../engine/runtime.js';
import starter from '../games-templates/open-world/game.js';
import {OPEN_WORLD_TEMPLATE} from '../sdk/starting-world.ts';

test('universal open field starts at ground level and has a finite streamed 1000-square-mile world',()=>{
  assert.equal(OPEN_WORLD_TEMPLATE,'open-world');
  const world=createWorld({THREE,headless:true,seed:1337});
  starter.setup(world);
  const map=world.largeWorld.current!;
  assert.ok(map.bounds.areaSquareMiles>999.5&&map.bounds.areaSquareMiles<=1000);
  assert.equal(world.me.pos.y,0);
  for(const [x,z] of [[0,0],[21500,-22000],[map.bounds.minX,map.bounds.maxZ]])assert.equal(world.groundAt(x,z),0);
  assert.equal(map.stats().maxChunks,25);
  assert.equal(map.stats().terrainChunks,0);
  world.me.pos.set(20000,0,-20000);world.me.vel.set(0,0,0);
  for(let i=0;i<5;i++)world.step(starter,1/60);
  assert.equal(world.me.pos.y,0);
  assert.equal(map.stats().terrainChunks,0);
  world.largeWorld.dispose();
});

test('server default creates the universal field; legacy explicit templates and existing published code survive',async t=>{
  const {mkdtemp,readFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const path=await import('node:path');
  const store=await import('../server/store.ts');
  const before=process.env.DATA_DIR,templates=process.env.TEMPLATES_DIR;
  const dir=await mkdtemp(path.join(tmpdir(),'universal-world-'));
  process.env.DATA_DIR=dir;delete process.env.TEMPLATES_DIR;
  t.after(async()=>{if(before===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=before;if(templates!==undefined)process.env.TEMPLATES_DIR=templates;await rm(dir,{recursive:true,force:true});});
  const legacy=await store.createGame({ownerId:'owner',title:'Original',template:'field'});
  await store.publish(legacy.id);
  const old=await store.readCode(legacy.id,'live');
  const created=await store.createGame({ownerId:'owner',title:'New field'});
  assert.equal(await store.readCode(created.id,'draft'),await readFile(new URL('../games-templates/open-world/game.js',import.meta.url),'utf8'));
  assert.equal(await store.readCode(legacy.id,'live'),old);
  assert.notEqual(old,await store.readCode(created.id,'draft'));
});
