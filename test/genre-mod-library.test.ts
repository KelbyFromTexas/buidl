import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {createWorld,step} from '../engine/runtime.js';
import {copyJson,listMods,GENRES,resolveMods} from '../engine/genre-mods/catalog.js';
import {createGenreMods} from '../engine/genre-mods/runtime.js';
import {genreModGuidance,publicGenreCatalog,relevantMods,STARTER_RECIPES} from '../genie/genre-mods.ts';
import {wishPrompt} from '../genie/prompt.ts';
import {planSteps} from '../genie/plan.ts';
import game from '../games-templates/mod-trail/game.js';

test('all 240 exact IDs expose executable manifests, 20 per genre and install through the production registry',()=>{
  assert.equal(Object.keys(GENRES).length,12);assert.equal(listMods().length,240);
  assert.equal(new Set(listMods().map(m=>m.id)).size,240);
  for(const genre of Object.keys(GENRES)){
    assert.equal(listMods(genre).length,20);
    assert.deepEqual(resolveMods(STARTER_RECIPES[genre]!),STARTER_RECIPES[genre]);
  }
  for(const meta of listMods()){
    assert.ok(Object.isFrozen(meta.defaults));assert.ok(Object.keys(meta.commands).length>0);
    const w={shared:{},isHost:true};const runtime=createGenreMods(w);
    const h=runtime.install(meta.id);const before=h.state();
    assert.deepEqual(h.command({type:'unknown-command'}),{ok:false,reason:'unknown-command',state:before});
    for(const type of Object.keys(meta.commands)){
      const result=h.command(type==='tick'?{type,dt:0.01}:{type});
      assert.equal(result.ok,true,meta.id+' '+type);
      assert.deepEqual(JSON.parse(JSON.stringify(h.state())),h.state(),meta.id);
    }
    const saved=runtime.snapshot();assert.equal(runtime.restore(saved),1);
    assert.equal(h.remove(),true);assert.equal(h.state(),undefined);
  }
});
test('mod instances have isolated config and state; local snapshot roundtrips and rejects unsafe data',()=>{
  const runtime=createGenreMods({isHost:true,shared:{}});
  const a=runtime.install('platformer.collect',{key:'first',config:{value:2}});
  const b=runtime.install('platformer.collect',{key:'second'});
  a.command({type:'collect',id:'a'});a.command({type:'collect',id:'a'});
  assert.equal(a.state().balance,2);assert.equal(b.state().balance,0);
  const copied=a.state();copied.balance=999;assert.equal(a.state().balance,2);
  const snapshot=runtime.snapshot();a.reset();assert.equal(a.state().balance,0);runtime.restore(snapshot);assert.equal(a.state().balance,2);
  assert.throws(()=>runtime.restore({version:1,mods:[{id:a.id,key:'first',state:{}},{id:b.id,key:'bad',state:{}}]}));assert.equal(a.state().balance,2);
  assert.throws(()=>runtime.install('platformer.collect',{key:'third',config:{value:'bad'}}),/config type/);
  assert.throws(()=>runtime.install('platformer.collect',{key:'third',config:{notAConfig:2}}),/Unknown config/);
  assert.throws(()=>copyJson(JSON.parse('{"__proto__":{"polluted":true}}')),/Unsafe mod key/);
  assert.throws(()=>copyJson({get bad(){throw Error('getter invoked')}}),/accessors/);
  assert.throws(()=>copyJson({n:NaN}),/finite/);
  assert.throws(()=>copyJson({a:'x'.repeat(5000)}),/too long/);
  assert.throws(()=>runtime.install('made-up.mod'),/Unknown genre mod/);
});
test('shared state is host-only, replicated by the existing room protocol, and card mods remain local',()=>{
  const host={isHost:true,shared:{} as Record<string,any>},guest={isHost:false,shared:{} as Record<string,any>};
  const a=createGenreMods(host),b=createGenreMods(guest);
  const ah=a.install('platformer.collect',{scope:'shared'});
  const bh=b.install('platformer.collect',{scope:'shared'});
  assert.equal(bh.state(),undefined);
  assert.equal(bh.command({type:'collect',id:'spoof'}).ok,false);
  ah.command({type:'collect',id:'actual'});guest.shared=structuredClone(host.shared);
  assert.equal(bh.state().balance,1);assert.equal(bh.reset(),false);
  assert.equal(b.snapshot().mods.length,0);
  guest.isHost=true;bh.command({type:'collect',id:'second'});assert.equal(bh.state().balance,2);
  assert.throws(()=>a.install('cards.draw-shuffle',{scope:'shared'}),/local-only/);
  const c=a.install('rpg.cooldowns',{scope:'shared',autoTick:true});c.command({type:'cast'});a.step(.5);assert.equal(c.state().remaining,2.5);
  a.install('platformer.checkpoint',{scope:'shared'});a.install('rpg.leveling',{scope:'shared'});
  assert.throws(()=>a.install('rpg.inventory',{scope:'shared'}),/four shared/);
});
test('both Genie providers and planner see bounded real manifests with relevant base picks; no invented ids',async()=>{
  const r=relevantMods('Build a racing game with laps and checkpoints');
  assert.ok(r.length<=8&&r.some(m=>m.id==='racing.drive-controller')&&r.some(m=>m.id==='racing.track-checkpoints'));
  const guidance=genreModGuidance('Create a trading card game with a deck builder');assert.match(guidance,/cards.deck-builder/);assert.match(guidance,/Local scope is default/);
  assert.ok(Buffer.byteLength(guidance)<12000);
  assert.equal(genreModGuidance('Change the sky to purple'),'');
  const actual=wishPrompt({code:'export default {};',wish:'Make a platformer with wall jump and collectibles',history:[]});
  assert.match(actual,/platformer.wall-jump/);assert.match(actual,/platformer.collect/);
  let system='';await planSteps('Build a racing game',async(s)=>{system=s;return '["Playable course","Finish loop"]';});
  assert.match(system,/racing.drive-controller/);
  const c=publicGenreCatalog();assert.equal(c.mods.length,240);assert.equal(Object.keys(c.recipes).length,12);
});
test('actual world mod starter collects three crystals, refuses out-of-range claims, grades completion and resets with input',()=>{
  const issues:string[]=[];const w=createWorld({THREE,headless:true,onError:(e:Error)=>issues.push(e.message)});
  const advance=(frames=1)=>{for(let i=0;i<frames;i++)step(w,game,1/60)};
  const press=(key:string)=>{w.input.keyDown(key);advance();w.input.keyUp(key);advance();};
  game.setup(w);advance();assert.equal(w.mods.installed().length,3);assert.equal(w.shared.trailScore,0);
  w.send('modtrail:claim',{id:'azure'});assert.equal(w.shared.trailScore,0);
  press('KeyE');assert.equal(w.shared.trailScore,1);press('KeyE');assert.equal(w.shared.trailScore,1);
  const walk=(x:number,z:number)=>{
    let n=0;while(Math.hypot(w.me.pos.x-x,w.me.pos.z-z)>.6&&n++<700){
      const dx=x-w.me.pos.x,dz=z-w.me.pos.z;
      for(const [k,on] of [['KeyA',dx<-.25],['KeyD',dx>.25],['KeyW',dz<-.25],['KeyS',dz>.25]] as const)on?w.input.keyDown(k):w.input.keyUp(k);
      advance();
    }
    for(const k of ['KeyA','KeyD','KeyW','KeyS'])w.input.keyUp(k);
    advance();assert.ok(n<700);
  };
  walk(-4,-6);press('KeyE');assert.equal(w.shared.trailScore,2);
  walk(4,-10);press('KeyE');assert.equal(w.shared.trailScore,3);
  assert.equal(w.mods.get('rpg.quest-journal')?.state()?.quests.relay.done,true);
  assert.equal(w.mods.get('platformer.grading')?.state()?.complete,true);
  assert.match(w.hud.items.get('trail-goal')?.text,/RELAY COMPLETE/);
  press('KeyR');assert.equal(w.shared.trailScore,0);assert.deepEqual(issues,[]);
});
