import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mods as rpg} from '../engine/genre-mods/rpg.js'
import {mods as survival} from '../engine/genre-mods/survival.js'
const E=(type:string,fields:Record<string,unknown>={})=>({type,...fields})
type Scenario=[string,ReturnType<typeof E>[],Record<string,unknown>,ReturnType<typeof E>]
const cases:Scenario[]=[
['classes',[E('choose',{role:'guardian'})],{health:130,role:'guardian'},E('choose',{role:'scout'})],
['attributes',[E('allocate',{stat:'might',amount:2})],{power:7,points:3},E('allocate',{stat:'might',amount:4})],
['leveling',[E('award',{amount:310})],{xp:10,level:3},E('award',{amount:-1})],
['skill-trees',[E('learn',{skill:'focus'})],{learned:['focus'],points:2},E('learn',{skill:'surge'})],
['equipment',[E('equip',{slot:'hand',item:'rod'})],{equipped:{hand:'rod'}},E('equip',{slot:'toString',item:'rod'})],
['inventory',[E('add',{item:'ore',amount:90})],{items:{ore:90}},E('add',{item:'ore',amount:10})],
['loot',[E('roll',{roll:14})],{rare:1,last:'rare'},E('roll',{roll:100})],
['enemy-scaling',[E('encounter',{level:2,elite:true})],{health:96,power:8},E('encounter',{level:101})],
['cooldowns',[E('cast'),E('tick',{dt:1})],{remaining:2,casts:1},E('cast')],
['status-effects',[E('apply',{effect:'slow',seconds:4}),E('tick',{dt:2})],{effects:{slow:2}},E('apply',{effect:'slow',seconds:121})],
['dialogue',[E('reply',{option:'help'}),E('reply',{option:'accept'})],{node:'end',reward:5},E('reply',{option:'accept'})],
['quest-journal',[E('accept',{quest:'beacon'}),...Array(3).fill(E('progress',{quest:'beacon'}))],{quests:{beacon:{count:3,target:3,done:true}}},E('progress',{quest:'beacon'})],
['merchant',[E('buy',{quantity:2}),E('sell',{quantity:1})],{gold:12,owned:1,stock:7},E('buy',{quantity:3})],
['craft-upgrade',[E('forge'),E('forge'),E('forge')],{rank:3,ore:0},E('forge')],
['dungeons',[E('generate',{seed:11}),E('advance')],{at:1},E('generate',{seed:0})],
['boss-phases',[E('hit',{amount:68})],{phase:3,health:32},E('hit',{amount:-10})],
['parties',[E('join',{member:'kai'}),E('assist',{member:'kai'})],{members:['kai'],steps:1},E('assist',{member:'ash'})],
['factions',[E('pledge',{guild:'fox'}),E('favor',{amount:12})],{rank:'officer',guild:'fox'},E('pledge',{guild:'owl'})],
['fast-travel',[E('discover',{region:'ridge'}),E('travel',{region:'ridge'})],{region:'ridge'},E('travel',{region:'sky'})],
['character-save',[E('advance',{level:3,coins:20}),E('save'),E('advance',{level:5,coins:100}),E('restore')],{level:3,coins:20},E('advance',{level:2,coins:22})],
['hunger-thirst',[E('tick',{dt:2}),E('consume',{kind:'food',amount:1})],{food:99,water:97},E('tick',{dt:Infinity})],
['exposure',[E('climate',{temperature:-10}),E('tick',{dt:3})],{exposure:3},E('climate',{temperature:-99})],
['injury',[E('hurt',{amount:30}),E('treat')],{injured:false,health:70},E('hurt',{amount:-1})],
['harvesting',[E('gather',{amount:4})],{bag:4,remaining:6},E('gather',{amount:7})],
['crafting',[E('craft',{recipe:'axe'}),E('craft',{recipe:'fire'})],{tools:1,fires:1,wood:3,stone:1},E('craft',{recipe:'axe'})],
['building',[E('place',{x:0,y:1,piece:'floor'}),E('place',{x:0,y:1,piece:'wall'})],{materials:10,grid:{'0,1':'wall'}},E('place',{x:0,y:2,piece:'wall'})],
['shelter',[E('claim',{actor:'kai'}),E('invite',{actor:'kai',guest:'ash'})],{owner:'kai',guests:['ash']},E('invite',{actor:'ash',guest:'other'})],
['farming',[E('plant'),E('water'),E('tick',{dt:10}),E('harvest')],{crop:1,planted:false,growth:0},E('harvest')],
['durability',[E('use',{wear:17}),E('repair',{amount:1})],{condition:4},E('use',{wear:5})],
['carry-weight',[E('pick',{item:'ore',weight:7}),E('pick',{item:'ore',weight:7}),E('drop',{item:'ore'})],{load:7,items:{ore:{weight:7,count:1}}},E('pick',{item:'ore',weight:1})],
['weather',[E('tick',{dt:65})],{weather:'rain',elapsed:5},E('tick',{dt:NaN})],
['day-night',[E('tick',{dt:180})],{day:2,phase:60,night:true},E('tick',{dt:-3})],
['wildlife',[E('sense',{distance:4,startled:true})],{mode:'flee'},E('sense',{distance:-10})],
['threat',[E('noise',{amount:25}),E('clear')],{waves:1,pressure:5},E('noise',{amount:0})],
['containers',[E('open'),E('take',{amount:4})],{remaining:1,taken:4},E('take',{amount:2})],
['world-events',[E('trigger',{roll:13}),E('tick',{dt:3})],{event:'supply-drop',remaining:27},E('trigger',{roll:20})],
['extraction',[E('enter'),E('tick',{dt:2}),E('leave'),E('enter'),E('tick',{dt:5})],{extracted:true,held:5,inside:false},E('enter')],
['insurance',[E('withdraw',{amount:8}),E('insure',{amount:3}),E('loss')],{stash:5,carried:0,insured:0},E('withdraw',{amount:6})],
['base-defense',[E('fortify'),E('raid',{strength:12})],{walls:0,health:98,supplies:4},E('raid',{strength:-4})],
['respawn',[E('earn',{amount:21}),E('die'),E('respawn')],{alive:true,xp:10,lives:2},E('respawn')]
]
const list=[...rpg,...survival]
test('genre inventory exactly matches tested scenarios',()=>assert.deepEqual(list.map(m=>m.id.split('.')[1]),cases.map(c=>c[0])))
for(const [i,[slug,events,want,reject]] of cases.entries())test('genre mechanic: '+slug,()=>{
 const m=list[i], run=(s:any,e:any)=>m.reduce(structuredClone(s),e,structuredClone(m.defaults))
 const start=m.initial(m.defaults),state=events.reduce(run,start)
 for(const [key,v] of Object.entries(want))assert.deepEqual(state[key],v,key)
 assert.deepEqual(run(state,reject),state,'refused invalid or ineligible event')
 assert.deepEqual(run(state,E('unknown')),state)
 assert.deepEqual(events.reduce(run,JSON.parse(JSON.stringify(start))),JSON.parse(JSON.stringify(state)))
})
