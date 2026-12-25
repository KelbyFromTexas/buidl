import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {createWorld,step} from '../engine/runtime.js';
import {readArtDirection} from '../genie/art-direction.ts';
import {readPlaytest} from '../genie/gameplay-playtest.ts';
import {readFile} from 'node:fs/promises';
import game from '../games-templates/last-signal/game.js';

test('Last Signal opens a real playable mission, restores three stations and replays from the starting point', async()=>{
  const errors: string[]=[];
  const w=createWorld({THREE,headless:true,onError:(e:Error)=>errors.push(e.message)});
  const tick=(n=1)=>{for(let i=0;i<n;i++)step(w,game,1/60);};
  const key=(k:string,n=1)=>{w.input.keyDown(k);tick(n);w.input.keyUp(k);tick();};
  game.setup(w);tick();
  assert.equal(w.ui.read().menu?.title,'The Last Signal');assert.equal(w.shared.relayCount,0);
  assert.equal(w.controller.speed,0);w.ui.select('begin');tick();
  assert.equal(w.controller.speed,7);assert.equal(w.ui.open,false);
  key('KeyE');assert.equal(w.shared.relayCount,1);
  key('KeyE');assert.equal(w.shared.relayCount,1,'cannot repeat the first station');
  w.send('relay-calibrate',{i:2});assert.equal(w.shared.relayCount,1,'cannot skip the route');
  // Real world step + physical input, not direct mutation, to reach each goal.
  const walk=(x:number,z:number)=>{
    let n=0;
    while(Math.hypot(w.me.pos.x-x,w.me.pos.z-z)>0.7 && n++<800) {
      const dx=x-w.me.pos.x,dz=z-w.me.pos.z;
      for(const [k,active] of [['KeyD',dx>.35],['KeyA',dx<-.35],['KeyS',dz>.35],['KeyW',dz<-.35]] as const)
        active?w.input.keyDown(k):w.input.keyUp(k);
      tick();
    }
    for(const k of ['KeyD','KeyA','KeyS','KeyW'])w.input.keyUp(k);
    tick();assert.ok(n<800,'reaches each station with normal controls');
  };
  walk(3,-1);key('KeyE');assert.equal(w.shared.relayCount,2);
  walk(0,-18);key('KeyE');tick();assert.equal(w.shared.relayCount,3);assert.equal(w.ui.read().menu?.kind,'result');
  assert.equal(w.ui.select('retry'),true);tick();
  assert.equal(w.shared.relayCount,0);assert.equal(w.ui.open,false);assert.ok(Math.abs(w.me.pos.z-13)<.2);
  assert.deepEqual(errors,[]);
  const code=await readFile(new URL('../games-templates/last-signal/game.js',import.meta.url),'utf8');
  assert.equal(readArtDirection(code)?.version,2);assert.equal(readPlaytest(code)?.length,3);
});
