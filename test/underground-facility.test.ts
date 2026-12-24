import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createWorld,step} from '../engine/runtime.js';
import game from '../games-templates/underground-facility/game.js';

test('Below Signal: authentic relay interaction, gated completion, retry, no movement bypass',()=>{
 const issues:string[]=[];
 const w=createWorld({THREE,headless:true,onError:e=>issues.push(e.message)});
 const advance=(n=1)=>{for(let i=0;i<n;i++)step(w,game,1/60)};
 const press=(key:string,n=10)=>{w.input.keyDown(key);advance(n);w.input.keyUp(key);advance();};
 game.setup(w);advance(6);assert.equal(w.shared.facilityPhase,'awaiting');
 w.send('facility:pass',{});assert.equal(w.shared.facilityPhase,'awaiting');
 press('KeyE');assert.equal(w.shared.facilityPhase,'powered');
 w.send('facility:pass',{});assert.equal(w.shared.facilityPhase,'powered');
 press('KeyW',30);assert.equal(w.shared.facilityPhase,'complete');
 assert.ok(w.me.pos.z < -2.55);assert.match(w.hud.items.get('facility-goal')?.text??'',/INSPECTION COMPLETE/);
 press('KeyR');assert.equal(w.shared.facilityPhase,'awaiting');assert.equal(w.shared.facilityCycle,1);
 assert.equal(w.me.pos.z,-2.05);assert.deepEqual(issues,[]);
 // Second complete loop uses the same real controls.
 press('KeyE');press('KeyW',30);assert.equal(w.shared.facilityPhase,'complete');
 assert.equal(w.curated.status().failed,0);
 w.facility.dispose();w.interiorLighting.dispose();w.curated.dispose();
});
