import {test} from 'node:test'
import {createGenreMods} from '../engine/genre-mods/runtime.js'
import assert from 'node:assert/strict'
import {mods as strategy} from '../engine/genre-mods/strategy.js'
import {mods as tycoon} from '../engine/genre-mods/tycoon.js'

const event=(type,p={})=>({type,...p})
// Each scenario exercises concrete consequences, then tries a disallowed action.
// Running the same serialized input twice must produce identical declarative state.
const scenarios=[
 ['strategy.camera-selection',[event('select',{ids:['a','b']}),event('pan',{x:3,y:5})],{selected:['a','b'],x:3,y:5},event('select',{ids:['a','a']})],
 ['strategy.formations',[event('form',{shape:'column',ids:['a','b'],x:2,y:2})],{slots:[{id:'a',x:2,y:2},{id:'b',x:2,y:3}]},event('form',{shape:'column',ids:['a','b'],x:0,y:31})],
 ['strategy.pathfinding',[event('route',{x:0,y:0,toX:2,toY:0,blocked:[{x:1,y:0}]})],{reachable:true,path:[{x:0,y:1},{x:1,y:1},{x:2,y:1},{x:2,y:0}]},event('route',{x:-1,y:0,toX:0,toY:0,blocked:[]})],
 ['strategy.command-queue',[event('order',{unit:'a',action:'walk'}),event('order',{unit:'b',action:'wait'}),event('execute')],{last:{unit:'a',action:'walk'},queue:[{unit:'b',action:'wait'}]},event('order',{unit:'bad name',action:'run'})],
 ['strategy.resource-economy',[event('gather',{amount:150}),event('spend',{amount:5})],{stock:95},event('spend',{amount:96})],
 ['strategy.building-placement',[event('place',{id:'a',x:0,y:0,w:2,h:2})],{items:[{id:'a',x:0,y:0,w:2,h:2}]},event('place',{id:'b',x:1,y:1,w:1,h:1})],
 ['strategy.construction',[event('start',{id:'hut'}),event('tick',{dt:1})],{items:[{id:'hut',remaining:0,complete:true}]},event('start',{id:'hut'}),{seconds:1}],
 ['strategy.unit-production',[event('train',{id:'a'}),event('train',{id:'b'}),event('tick',{dt:1})],{queue:[{id:'b',left:1}],ready:['a']},event('train',{id:'a'}),{seconds:1}],
 ['strategy.tech-tree',[event('research',{id:'root',prerequisites:[]}),event('research',{id:'leaf',prerequisites:['root']})],{unlocked:['root','leaf']},event('research',{id:'far',prerequisites:['missing']})],
 ['strategy.fog-of-war',[event('scout',{x:0,y:0}),event('scout',{x:2,y:0})],{visible:[1,2,5],explored:[0,1,2,3,5]},event('scout',{x:3,y:0}),{radius:1,size:3}],
 ['strategy.territory',[event('hold',{tile:'x',team:'red'}),event('hold',{tile:'x',team:'blue'}),event('hold',{tile:'x',team:'blue'})],{items:[{tile:'x',owner:'blue',team:'blue',count:2}]},event('hold',{tile:'',team:'red'}),{threshold:2}],
 ['strategy.unit-roles',[event('matchup',{role:'moss',opponent:'tide'})],{power:8},event('matchup',{role:'bogus',opponent:'spark'})],
 ['strategy.unit-targeting',[event('encounter',{x:1,y:1,team:'red',tokens:[{id:'b',team:'blue',x:1,y:2,hp:5},{id:'a',team:'blue',x:2,y:1,hp:6}]})],{last:{id:'a',hp:3}},event('encounter',{x:1,y:1,team:'red',tokens:[{id:'c',team:'red',x:1,y:1,hp:2}]})],
 ['strategy.defensive-towers',[event('pulse',{x:0,y:0,token:{id:'a',x:1,y:0}}),event('tick',{dt:1})],{cooldown:2,tag:'a'},event('pulse',{x:0,y:0,token:{id:'b',x:1,y:0}})],
 ['strategy.wave-director',[event('next'),event('clear',{count:3}),event('next')],{wave:2,remaining:4},event('next')],
 ['strategy.rally-points',[event('mark',{base:'camp',x:1,y:5}),event('dispatch',{base:'camp',unit:'a'})],{last:{unit:'a',x:1,y:5}},event('dispatch',{base:'unknown',unit:'b'})],
 ['strategy.opponent-strategy',[event('assess',{stock:2,pressure:10,units:4})],{plan:'guard'},event('assess',{stock:-2,pressure:0,units:3})],
 ['strategy.factions',[event('choose',{faction:'couriers'})],{faction:'couriers',speed:6,guard:4},event('choose',{faction:'keepers'})],
 ['strategy.victory',[event('score',{team:'red',points:14})],{scores:[{team:'red',points:10}],winner:'red'},event('score',{team:'blue',points:10})],
 ['strategy.battle-reports',[event('record',{tick:2,kind:'objective',actor:'a'}),event('seek',{index:0})],{cursor:0,events:[{tick:2,kind:'objective',actor:'a'}]},event('record',{tick:1,kind:'old',actor:'b'})],
 ['tycoon.ledger',[event('post',{label:'goods',delta:-20})],{balance:80,entries:[{label:'goods',delta:-20}]},event('post',{label:'more',delta:-81})],
 ['tycoon.supply-demand',[event('sample',{supply:1,demand:3})],{index:200,shortage:2},event('sample',{supply:-1,demand:1})],
 ['tycoon.customers',[event('arrive',{id:'a'}),event('arrive',{id:'b'}),event('serve'),event('tick',{dt:1})],{queue:[],served:1,lost:1},event('arrive',{id:' '}),{patience:1}],
 ['tycoon.staff',[event('hire',{id:'a'}),event('schedule',{id:'a',start:8,end:12})],{staff:[{id:'a',shifts:[{start:8,end:12}]}]},event('schedule',{id:'a',start:10,end:14})],
 ['tycoon.production-chains',[event('supply',{amount:4}),event('craft',{recipe:'part'}),event('craft',{recipe:'part'}),event('craft',{recipe:'product'})],{raw:0,parts:0,products:1},event('craft',{recipe:'product'})],
 ['tycoon.warehouse',[event('move',{item:'ink',delta:50}),event('move',{item:'ink',delta:-5})],{used:45,items:[{item:'ink',units:45}]},event('move',{item:'paper',delta:56})],
 ['tycoon.pricing',[event('set',{price:40,discount:25})],{price:40,discount:25,quote:30},event('set',{price:10,discount:100})],
 ['tycoon.operating-costs',[event('close',{day:1,staff:4})],{day:1,last:22,total:22},event('close',{day:1,staff:4})],
 ['tycoon.upgrades',[event('upgrade'),event('upgrade')],{credits:0,level:2},event('upgrade'),{credits:30}],
 ['tycoon.facility-expansion',[event('extend',{x:1,y:0})],{rooms:[{x:0,y:0},{x:1,y:0}]},event('extend',{x:2,y:2})],
 ['tycoon.automated-workers',[event('activate',{on:true}),event('tick',{dt:0.5}),event('tick',{dt:1})],{active:true,elapsed:0.5,units:1},event('tick',{dt:-1}),{seconds:1}],
 ['tycoon.maintenance',[event('work',{wear:12})],{health:0,broken:true,jobs:1},event('work',{wear:1})],
 ['tycoon.reputation',[event('rate',{stars:1}),event('rate',{stars:5}),event('rate',{stars:3})],{ratings:[5,3],score:80},event('rate',{stars:7}),{window:2}],
 ['tycoon.time-speed',[event('speed',{value:4}),event('tick',{dt:1})],{speed:4,day:1,elapsed:1},event('speed',{value:20}),{secondsPerDay:3}],
 ['tycoon.daily-reports',[event('book',{kind:'income',amount:40}),event('book',{kind:'cost',amount:12}),event('close')],{reports:[{day:1,income:40,cost:12,net:28}],income:0,cost:0,day:2},event('book',{kind:'debt',amount:20})],
 ['tycoon.business-events',[event('draw',{day:1})],{day:1,seed:(Math.imul(73,1664525)+1013904223)>>>0},event('draw',{day:1})],
 ['tycoon.rival-shops',[event('react',{localPrice:10,waiting:12})],{price:11,stance:'premium'},event('react',{localPrice:0,waiting:0})],
 ['tycoon.purchase-orders',[event('accept',{id:'a',quantity:3,reward:20}),event('deliver',{id:'a',amount:2}),event('deliver',{id:'a',amount:1})],{orders:[{id:'a',left:0,reward:20}],earned:20},event('deliver',{id:'a',amount:1})],
 ['tycoon.milestones',[event('produce',{amount:25})],{output:25,awards:[1,2]},event('produce',{amount:-5})],
 ['tycoon.prestige',[event('earn',{amount:100}),event('expand'),event('earn',{amount:4})],{output:8,level:1,multiplier:2},event('expand')],
] as const
const mods=[...strategy,...tycoon]
test('Each strategy and tycoon descriptor has its own scenario',()=>assert.deepEqual(mods.map(m=>m.id).sort(),scenarios.map(r=>r[0]).sort()))
for(const [id,events,expected,invalid,config={}] of scenarios) test(id,()=>{
 const m=mods.find(x=>x.id===id)!
 const run=()=>events.reduce((s,e)=>m.reduce(structuredClone(s),e,config),m.initial(config))
 const result=run()
 for(const [key,val] of Object.entries(expected)) assert.deepEqual(result[key],val,key)
 assert.deepEqual(m.reduce(structuredClone(result),invalid,config),result,'invalid command must not partially apply')
 assert.deepEqual(m.reduce(structuredClone(result),{type:'unknown'},config),result)
 assert.deepEqual(JSON.parse(JSON.stringify(run())),result)
 const runtime=createGenreMods({shared:{},isHost:true})
 const handle=runtime.install(id,{config})
 for(const e of events)assert.equal(handle.command(e).ok,true)
 assert.deepEqual(handle.state(),result)
 const snap=runtime.snapshot();handle.reset();runtime.restore(snap);assert.deepEqual(handle.state(),result)
})
