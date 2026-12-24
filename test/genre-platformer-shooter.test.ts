import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mods as platforms} from '../engine/genre-mods/platformer.js';
import {mods as shooters} from '../engine/genre-mods/shooter.js';

// Each row exercises a positive path followed by a blocked/negative case.
// Event types are explicit via the descriptor's single-command protocol.
type Case=[string,Record<string,unknown>[],Record<string,unknown>,Record<string,unknown>[],Record<string,unknown>];
const cases: Case[]=[
['movement',[{axis:1,dt:.2}],{v:6},[{axis:1,dt:-1}],{v:0,x:0}],
['jump-buffer',[{grounded:true},{dt:.05,pressed:true}],{jumped:true},[{grounded:true},{dt:.2,pressed:true}],{jumped:false}],
['wall-jump',[{side:-1,jump:true}],{vx:6,vy:6},[{side:0,jump:true}],{vx:0,vy:0}],
['air-dash',[{direction:1}],{spent:1,x:4},[{direction:1},{direction:1}],{spent:1,x:4}],
['ledge',[{action:'grab',gap:.2},{action:'climb'}],{y:1,hanging:false},[{action:'grab',gap:3},{action:'climb'}],{y:0,hanging:false}],
['moving-platform',[{riding:true,dt:1}],{x:2,riderDelta:2},[{riding:false,dt:1}],{x:2,riderDelta:0}],
['collapse',[{standing:true,dt:.5}],{phase:'absent'},[{standing:false,dt:.5}],{phase:'solid'}],
['conveyor',[{contact:true,direction:-1,dt:1}],{x:-3},[{contact:false,direction:1,dt:1}],{x:0}],
['hazard',[{touching:true,dt:.2}],{hurt:true},[{touching:true,dt:1}],{hurt:false}],
['patrol',[{dt:1}],{x:2},[{dt:1,paused:true}],{x:0}],
['melee',[{pressed:true,distance:.5}],{hits:1},[{pressed:true,distance:3},{pressed:true,distance:1}],{hits:0}],
['collect',[{id:'gem'}],{balance:1},[{id:'gem'},{id:'gem'}],{balance:1}],
['checkpoint',[{action:'save',x:3,y:4},{action:'respawn'}],{position:[3,4]},[{action:'respawn'}],{position:null}],
['ability-door',[{action:'learn',id:'glide'},{action:'open',id:'cliff'}],{doors:['cliff']},[{action:'open',id:'cliff'}],{doors:[]}],
['rooms',[{to:'hall'},{to:'tower'}],{room:'tower',previous:'hall'},[{to:'tower'}],{room:'start'}],
['minimap',[{action:'hint',room:'loft'},{action:'visit',room:'loft'}],{hinted:[],seen:['loft']},[{action:'visit',room:'loft'},{action:'hint',room:'loft'}],{hinted:[]}],
['boss',[{action:'start'},{action:'hit',damage:70}],{phase:'enraged',health:30},[{action:'hit',damage:99}],{phase:'idle',health:100}],
['secrets',[{id:'rune'},{id:'lamp'}],{revealed:true},[{id:'rune'},{id:'rune'}],{revealed:false}],
['time-trial',[{action:'start'},{action:'step',dt:.5,x:1},{action:'finish'}],{best:.5,ghost:[[.5,1]]},[{action:'step',dt:1,x:5},{action:'finish'}],{best:null}],
['grading',[{objectives:3,seconds:75}],{grade:'B',complete:true},[{objectives:2,seconds:5}],{grade:null,complete:false}],
['controller',[{axisX:1,dt:.2,view:'third'}],{x:1,z:0,view:'third'},[{dt:Infinity,axisX:1,view:'invalid'}],{x:0,view:'first'}],
['aim',[{dx:-4,dy:180}],{yaw:358,pitch:80},[{dx:Infinity,dy:NaN}],{yaw:0,pitch:0}],
['loadout',[{slot:'support',item:'ward'}],{support:'ward'},[{slot:'primary',item:'prism'},{slot:'support',item:'prism'}],{support:null}],
['hit',[{id:'a',distance:.5},{id:'a',distance:.5}],{health:90},[{id:'a',distance:2}],{health:100}],
['trace',[{action:'orb',obstacle:4},{action:'step',dt:1}],{active:false,x:4,hit:true},[{action:'ray',obstacle:25}],{active:false,x:20,hit:false}],
['reload',[{action:'reload'},{action:'fire'}],{loaded:5,reserve:18},[{action:'fire'}],{loaded:0,reserve:24}],
['switch',[{item:'pulse'},{dt:.5}],{item:'pulse',pending:null},[{item:'blink',dt:1}],{item:'prism',pending:null}],
['shields',[{action:'recharge',amount:50},{action:'hurt',amount:70}],{hp:80,shield:0},[{action:'hurt',amount:-10}],{hp:100,shield:0}],
['navigation',[{dt:1}],{x:2,index:1},[{dt:1,blocked:true}],{x:0,index:0}],
['squad',[{action:'assign',member:'a',objective:'gate'}],{members:[{member:'a',objective:'gate'}]},[{action:'assign',member:'a',objective:''}],{members:[]}],
['cover',[{action:'enter',distance:1},{action:'peek'}],{mode:'peeking'},[{action:'enter',distance:4},{action:'peek'}],{mode:'free'}],
['mobility',[{action:'sprint'},{action:'slide'}],{mode:'slide'},[{action:'slide'},{action:'vault',height:4}],{mode:'walk'}],
['zone',[1,2,3].map(()=>({red:1,dt:1})),{owner:'red'},[{red:1,blue:1,dt:1}],{owner:null,progress:0}],
['team-score',[{team:'red',victimTeam:'blue'}],{red:1},[{team:'red',victimTeam:'red'}],{red:0}],
['flag',[{team:'red',player:'a',action:'take'},{team:'red',player:'a',action:'score'}],{redScore:1,blue:null},[{team:'red',player:'a',action:'take'},{team:'blue',player:'b',action:'take'},{team:'red',player:'a',action:'score'}],{redScore:0,blue:'a'}],
['rounds',[{action:'down'},...[1,2,3].map(()=>({action:'step',dt:1}))],{alive:true,respawn:0},[{action:'down'},{action:'step',dt:1}],{alive:false,respawn:2}],
['scoreboard',[{action:'add',player:'a',points:10},{action:'watch',player:'a'}],{watch:'a',rows:[{player:'a',score:10}]},[{action:'watch',player:'a'}],{watch:null}],
['pickups',[{action:'place',id:'orb'},{action:'take',id:'orb'}],{bag:['orb'],ground:[]},[{action:'take',id:'orb'}],{bag:[]}],
['training',[{target:'sun'},{target:'moon'}],{hits:2,index:2},[{target:'moon'}],{hits:0,index:0,attempts:1}],
['results',[{rows:[{player:'c',score:1},{player:'b',score:3},{player:'a',score:3}]}],{placements:[{player:'a',score:3,rank:1},{player:'b',score:3,rank:1},{player:'c',score:1,rank:3}],final:true},[{rows:[{player:'a',score:0},{player:'a',score:1}]}],{placements:[],final:false}]
];
for(const [id,yes,positive,no,negative] of cases){
const m=[...platforms,...shooters].find(m=>m.id.endsWith('.'+id))!;
test(m.id+' executes and rejects blocked transitions',()=>{
  const run=(events:Record<string,unknown>[])=>events.reduce((s,event)=>m.reduce(structuredClone(s),{...event,type:Object.keys(m.commands)[0]},m.defaults),m.initial(m.defaults));
  for(const [events,expected] of [[yes,positive],[no,negative]] as const){const s=run(events);for(const [k,v] of Object.entries(expected))assert.deepEqual(s[k],v)}
});
}

test('all platformer and shooter rules run through the public installation and command API', async()=>{
  const {createGenreMods}=await import('../engine/genre-mods/runtime.js');
  for(const [id,events,expected] of cases){
    const descriptor=[...platforms,...shooters].find(m=>m.id.endsWith('.'+id))!;
    const api=createGenreMods({shared:{},isHost:true});
    const handle=api.install(descriptor.id);
    for(const event of events)assert.equal(handle.command({type:Object.keys(descriptor.commands)[0],...event}).ok,true);
    for(const [field,value] of Object.entries(expected))assert.deepEqual(handle.state()[field],value);
    assert.equal(handle.command({type:'not-a-command'}).ok,false);
  }
});

test('early jump press survives until landing but never produces a second jump while airborne',()=>{
  const m=platforms.find(m=>m.id==='platformer.jump-buffer')!;
  let s=m.initial(m.defaults);
  const step=(event:Record<string,unknown>)=>s=m.reduce(structuredClone(s),{type:'step',...event},m.defaults);
  assert.equal(step({dt:.016,pressed:true}).jumped,false);
  assert.equal(step({dt:.016,grounded:true}).jumped,true);
  assert.equal(step({dt:.016,pressed:true}).jumped,false);
});
test('returning moving platform carries the rider backward',()=>{
 const m=platforms.find(m=>m.id==='platformer.moving-platform')!;
 let s=m.initial(m.defaults);
 for(let i=0;i<5;i++)s=m.reduce(s,{type:'step',riding:true,dt:1},m.defaults);
 assert.equal(s.x,6);assert.equal(s.riderDelta,-2);
});
test('a late respawn cannot outlast the round',()=>{
 const m=shooters.find(m=>m.id==='shooter.rounds')!;
 const c={duration:2,delay:3};let s=m.initial(c);
 for(const a of ['down','step','step','step'])s=m.reduce(s,{type:'round',action:a,dt:1},c);
 assert.equal(s.alive,false);assert.equal(s.over,true);assert.equal(s.time,2);
});
test('mod configuration rejects unsafe sizes and malformed route data before play',()=>{
 const m=shooters.find(m=>m.id==='shooter.navigation')!;
 assert.throws(()=>m.initial({speed:NaN,route:[0]}),RangeError);
 assert.throws(()=>m.initial({speed:1,route:[null]}),RangeError);
 const p=platforms.find(m=>m.id==='platformer.rooms')!;
 assert.throws(()=>p.initial({edges:[['start',12]]}),RangeError);
});
