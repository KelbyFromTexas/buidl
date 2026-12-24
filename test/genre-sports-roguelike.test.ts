import test from 'node:test';
import assert from 'node:assert/strict';
import {mods as sports} from '../engine/genre-mods/sports.js';
import {mods as rogue} from '../engine/genre-mods/roguelike.js';
// Each row supplies a successful command sequence, an observable assertion,
// and an invalid/disallowed command on the resulting state.
const cases = [
['sports.movement',[{type:'move',axis:1,dt:1}],s=>s.x===8,{type:'move',axis:Infinity,dt:1}],
['sports.ball-physics',[{type:'impulse',value:10},{type:'tick',dt:1}],s=>s.x===10&&s.v===8,{type:'impulse',value:NaN}],
['sports.passing',[{type:'claim',player:'a'},{type:'pass',from:'a',to:'b',distance:5},{type:'receive',player:'b'}],s=>s.holder==='b'&&s.passes===1,{type:'pass',from:'a',to:'b',distance:5}],
['sports.shooting',[{type:'shoot',angle:30,power:.5}],s=>s.shots===1,{type:'shoot',angle:30,power:.5}],
['sports.tackling',[{type:'tackle',distance:1,exposed:true}],s=>s.turnovers===1,{type:'tackle',distance:100,exposed:true}],
['sports.boundaries',[{type:'observe',x:51,y:0}],s=>s.goals===1,{type:'observe',x:52,y:0}],
['sports.team-selection',[{type:'join',player:'a',team:'red'}],s=>s.red[0]==='a',{type:'join',player:'a',team:'blue'}],
['sports.formations',[{type:'set',slots:[{x:1,y:2}]}],s=>s.slots.length===1,{type:'set',slots:[{x:Infinity,y:0}]}],
['sports.team-positioning',[{type:'observe',ballX:10,homeX:0,possession:true}],s=>s.targetX===5,{type:'observe',ballX:Infinity,homeX:0,possession:true}],
['sports.fouls',[{type:'foul',illegal:true}],s=>s.fouls===1,{type:'foul',illegal:false}],
['sports.match-timer',[{type:'start'},{type:'tick',dt:1}],s=>s.remaining===299,{type:'tick',dt:Infinity}],
['sports.possession',[{type:'possess',player:'a',team:'red'},{type:'tick',dt:1}],s=>s.seconds===1,{type:'possess',player:'constructor',team:'red'}],
['sports.training',[{type:'attempt',hit:true}],s=>s.hits===1,{type:'attempt',hit:'true'}],
['sports.camera-modes',[{type:'select',mode:'overhead'}],s=>s.mode==='overhead',{type:'zoom',value:10}],
['sports.replays',[{type:'record',x:1,y:2},{type:'play'}],s=>s.playing&&s.frames.length===1,{type:'record',x:3,y:4}],
['sports.attributes',[{type:'upgrade',stat:'speed'}],s=>s.speed===2&&s.points===9,{type:'upgrade',stat:'constructor'}],
['sports.customization',[{type:'customize',name:'Wolves',color:'#abcdef',emblem:'shield'}],s=>s.name==='Wolves',{type:'customize',name:'Bad',color:'red',emblem:'shield'}],
['sports.league',[{type:'result',outcome:'win'}],s=>s.points===3,{type:'result',outcome:'invalid'}],
['sports.tournament',[{type:'start',players:['a','b']},{type:'win',player:'a'}],s=>s.champion==='a',{type:'win',player:'b'}],
['sports.statistics',[{type:'record',player:'a',goals:1,assists:0,saves:0}],s=>s.mvp==='a',{type:'record',player:'b',goals:NaN,assists:0,saves:0}],
['roguelike.rooms',[{type:'generate'}],s=>s.rooms.length===12,{type:'generate'}],
['roguelike.run-lifecycle',[{type:'start'},{type:'clear'}],s=>s.stage===2,{type:'finish',result:'other'}],
['roguelike.loadouts',[{type:'choose'}],s=>!!s.loadout,{type:'choose'}],
['roguelike.wave-director',[{type:'begin'},{type:'defeat'}],s=>s.alive===2,{type:'begin'}],
['roguelike.difficulty',[{type:'advance'}],s=>s.multiplier===1.1,{type:'bad'}],
['roguelike.elites',[{type:'spawn',id:'a'}],s=>s.enemies.length===1,{type:'spawn',id:'a'}],
['roguelike.boss-director',[{type:'enter'},{type:'damage',amount:210}],s=>s.phase===3,{type:'damage',amount:-5}],
['roguelike.telegraphs',[{type:'queue',id:'a',x:0,y:0},{type:'tick',dt:1},{type:'tick',dt:1}],s=>s.ready.length===1,{type:'queue',id:'a',x:0,y:0}],
['roguelike.experience',[{type:'collect',id:'a',amount:10}],s=>s.level===2,{type:'collect',id:'a',amount:10}],
['roguelike.upgrade-choice',[{type:'offer'}],s=>new Set(s.choices).size===3,{type:'choose',id:'invalid'}],
['roguelike.synergies',[{type:'learn',id:'spark'},{type:'learn',id:'orbit'}],s=>s.unlocked[0]==='storm',{type:'learn',id:'invalid'}],
['roguelike.rarity',[{type:'reward'}],s=>s.rewards.length===1,{type:'bad'}],
['roguelike.effects',[{type:'apply',id:'blessing'}],s=>s.multiplier===1.25,{type:'apply',id:'invalid'}],
['roguelike.stage-shop',[{type:'open'},{type:'buy',id:'shield'}],s=>s.coins===10,{type:'buy',id:'shield'}],
['roguelike.branching-paths',[{type:'choose',route:'elite'}],s=>s.risk===3&&s.reward===4,{type:'choose',route:'invalid'}],
['roguelike.challenges',[{type:'generate'}],s=>s.target>=5&&s.target<=20,{type:'progress',kind:'invalid',amount:1}],
['roguelike.run-modifiers',[{type:'toggle',id:'fragile'},{type:'lock'}],s=>s.healthMultiplier===.5,{type:'toggle',id:'swarm'}],
['roguelike.meta-progression',[{type:'claim',run:'a',amount:10},{type:'upgrade'}],s=>s.rank===1&&s.currency===0,{type:'claim',run:'a',amount:10}],
['roguelike.daily-challenge',[{type:'open',day:20},{type:'submit',score:42}],s=>s.score===42,{type:'submit',score:100}],
['roguelike.run-summary',[{type:'defeat'},{type:'finish'},{type:'restart'}],s=>s.kills===0&&s.best===1&&s.runs===1,{type:'restart'}],
];
const all=[...sports,...rogue];
test('both catalogs have exactly 20 distinct executable modules',()=>{assert.equal(sports.length,20);assert.equal(rogue.length,20);assert.equal(new Set(all.map(m=>m.id)).size,40);assert.equal(cases.length,40);});
for(const [id,events,check,invalid] of cases){
 const m=all.find(v=>v.id===id)!;
 test(`${id}: functional success and rejected command`,()=>{let s=m.initial(m.defaults);for(const e of events)s=m.reduce(structuredClone(s),e,m.defaults);assert.ok(check(s));const before=structuredClone(s);assert.deepEqual(m.reduce(s,invalid,m.defaults),before);assert.deepEqual(m.reduce(s,{type:'unknown'},m.defaults),before);assert.deepEqual(JSON.parse(JSON.stringify(s)),s);});
 test(`${id}: deterministic replay and malformed inputs`,()=>{const run=()=>events.reduce((s,e)=>m.reduce(s,e,m.defaults),m.initial(m.defaults));assert.deepEqual(run(),run());const s=m.initial(m.defaults);for(const e of [null,{}, {type:'tick',dt:NaN},{type:'tick',dt:-1},{type:'tick',dt:Infinity}])assert.deepEqual(m.reduce(structuredClone(s),e,m.defaults),s);});
}
test('seeded variants repeat across independent catalogs',()=>{for(const m of rogue.filter(m=>'seed' in m.defaults)){const e={type:Object.keys(m.commands)[0]};assert.deepEqual(m.reduce(m.initial({seed:93}),e,{seed:93}),m.reduce(m.initial({seed:93}),e,{seed:93}));}});
test('tournament progresses two rounds without accepting a foreign winner',()=>{const m=sports.find(m=>m.id==='sports.tournament')!;let s=m.reduce(m.initial(),{type:'start',players:['a','b','c','d']});for(const player of ['a','c','c'])s=m.reduce(s,{type:'win',player});assert.equal(s.champion,'c');assert.equal(s.round,2);});
test('bounded collection and effect expiry',()=>{const m=rogue.find(m=>m.id==='roguelike.elites')!;let s=m.initial();for(let i=0;i<100;i++)s=m.reduce(s,{type:'spawn',id:`e${i}`});assert.equal(s.enemies.length,64);const fx=rogue.find(m=>m.id==='roguelike.effects')!;let f=fx.reduce(fx.initial(),{type:'apply',id:'curse'},{duration:1});f=fx.reduce(f,{type:'tick',dt:1});assert.equal(f.multiplier,1);assert.equal(f.effects.length,0);});
test('procedural rooms are unique and cardinal-connected across 50 seeds',()=>{const m=rogue.find(m=>m.id==='roguelike.rooms')!;for(let seed=0;seed<50;seed++){const c={seed,count:100};const s=m.reduce(m.initial(c),{type:'generate'},c);assert.equal(s.rooms.length,100);assert.equal(new Set(s.rooms.map(r=>`${r.x},${r.y}`)).size,100);for(const r of s.rooms.slice(1)){const p=s.rooms[r.parent];assert.equal(Math.abs(r.x-p.x)+Math.abs(r.y-p.y),1);}}});
test('selection consumes offered choice, daily same-day reopen cannot reset scores',()=>{const m=rogue.find(m=>m.id==='roguelike.upgrade-choice')!;let s=m.reduce(m.initial(),{type:'offer'});const id=s.choices[0];s=m.reduce(s,{type:'choose',id});assert.deepEqual(s.chosen,[id]);assert.equal(s.choices.length,0);const daily=rogue.find(m=>m.id==='roguelike.daily-challenge')!;let d=daily.reduce(daily.initial(),{type:'open',day:100});d=daily.reduce(d,{type:'submit',score:7});assert.deepEqual(daily.reduce(structuredClone(d),{type:'open',day:100}),d);assert.deepEqual(daily.reduce(structuredClone(d),{type:'open',day:99}),d);});
test('match end, wave clear and foul ejection gates are enforced',()=>{const timer=sports.find(m=>m.id==='sports.match-timer')!;let t=timer.initial({duration:1});t=timer.reduce(t,{type:'start'});t=timer.reduce(t,{type:'tick',dt:1});assert.equal(t.ended,true);assert.equal(timer.reduce(t,{type:'start'}).running,false);const waves=rogue.find(m=>m.id==='roguelike.wave-director')!;let w=waves.reduce(waves.initial(),{type:'begin'},{baseCount:1});w=waves.reduce(w,{type:'defeat'});assert.equal(w.complete,true);w=waves.reduce(w,{type:'begin'},{baseCount:1});assert.equal(w.alive,2);const fouls=sports.find(m=>m.id==='sports.fouls')!;let f=fouls.initial();for(let i=0;i<10;i++)f=fouls.reduce(f,{type:'foul',illegal:true});assert.equal(f.fouls,3);assert.equal(f.ejected,true);});
