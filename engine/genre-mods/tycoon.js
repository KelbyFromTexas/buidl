// All balances represent fictional, nonredeemable game points.
const id=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,40}$/.test(x)
const n=(x,a=0,b=1000000)=>Number.isSafeInteger(x)&&x>=a&&x<=b
const dt=x=>Number.isFinite(x)&&x>0&&x<=1
const fit=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
function mod(slug,title,summary,defaults,init,ops){
 const cfg=c=>Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,n(c?.[k],1,10000)?c[k]:v]))
 return {id:'tycoon.'+slug,title,summary,defaults,requires:[],incompatible:[],commands:Object.fromEntries(Object.entries(ops).map(([k,[doc]])=>[k,doc])),initial:c=>init(cfg(c)),reduce:(s,e,c)=>{if(e&&typeof e.type==='string'&&Object.hasOwn(ops,e.type))ops[e.type][1](s,e,cfg(c));return s}}
}
export const mods=[
mod('ledger','Business ledger','Track game credits and recent signed transactions without allowing overdrafts.',{opening:100},c=>({balance:c.opening,entries:[]}),{
 post:['{label,delta}: record nonzero signed credits within the balance limit.',(s,e)=>{if(!id(e.label)||!n(e.delta,-1000000)||!e.delta||!n(s.balance+e.delta,0,1000000000))return;s.balance+=e.delta;s.entries.push({label:e.label,delta:e.delta});if(s.entries.length>128)s.entries.shift()}]}),
mod('supply-demand','Supply and demand','Translate simulated stock and customer interest into a bounded price index.',{base:100},c=>({index:c.base,shortage:0}),{
 sample:['{supply,demand}: compute shortage and a 25–400 percent price band.',(s,e,c)=>{if(n(e.supply)&&n(e.demand)){s.shortage=e.demand-e.supply;s.index=fit(Math.round(c.base*(1+e.demand)/(1+e.supply)),Math.max(1,Math.floor(c.base/4)),4*c.base)}}]}),
mod('customers','Customer behavior','Admit customers to a queue, serve the oldest, or lose impatient customers.',{patience:12},()=>({queue:[],served:0,lost:0}),{
 arrive:['{id}: admit one distinct waiting customer.',(s,e,c)=>{if(id(e.id)&&s.queue.length<64&&!s.queue.some(a=>a.id===e.id))s.queue.push({id:e.id,left:c.patience})}],
 serve:['{}: serve first customer.',s=>{if(s.queue.length){s.queue.shift();s.served=Math.min(1e9,s.served+1)}}],
 tick:['{dt}: decrease patience and remove expired customers.',(s,e)=>{if(!dt(e.dt))return;for(const a of s.queue)a.left=Math.max(0,a.left-e.dt);s.lost=Math.min(1e9,s.lost+s.queue.filter(a=>!a.left).length);s.queue=s.queue.filter(a=>a.left)}]}),
mod('staff','Staff scheduling','Hire staff and assign nonoverlapping hourly shifts per employee.',{capacity:12},()=>({staff:[]}),{
 hire:['{id}: hire a new employee.',(s,e,c)=>{if(id(e.id)&&s.staff.length<Math.min(64,c.capacity)&&!s.staff.some(a=>a.id===e.id))s.staff.push({id:e.id,shifts:[]})}],
 schedule:['{id,start,end}: book a nonoverlapping shift, in hours 0–24.',(s,e)=>{let a=s.staff.find(a=>a.id===e.id);if(a&&n(e.start,0,23)&&n(e.end,e.start+1,24)&&s.staff.reduce((sum,a)=>sum+a.shifts.length,0)<256&&!a.shifts.some(b=>b.start<e.end&&e.start<b.end))a.shifts.push({start:e.start,end:e.end})}]}),
mod('production-chains','Production chains','Convert raw units to components, then products, using two recipes.',{rawPerPart:2,partsPerProduct:2},()=>({raw:0,parts:0,products:0}),{
 supply:['{amount}: add raw materials up to capacity.',(s,e)=>{if(n(e.amount,1)&&s.raw+e.amount<=1e6)s.raw+=e.amount}],
 craft:['{recipe:"part"|"product"}: run one recipe when inputs exist.',(s,e,c)=>{if(e.recipe==='part'&&s.raw>=c.rawPerPart&&s.parts<1e6){s.raw-=c.rawPerPart;s.parts++}else if(e.recipe==='product'&&s.parts>=c.partsPerProduct&&s.products<1e6){s.parts-=c.partsPerProduct;s.products++}}]}),
mod('warehouse','Inventory and warehouse','Enforce a shared capacity across distinct stock keeping units.',{capacity:100},()=>({items:[],used:0}),{
 move:['{item,delta}: transfer signed units in/out without overflow or underflow.',(s,e,c)=>{if(!id(e.item)||!n(e.delta,-1e6)||!e.delta||!n(s.used+e.delta,0,c.capacity))return;let a=s.items.find(a=>a.item===e.item);if(!n((a?.units??0)+e.delta))return;if(!a){if(s.items.length>=160)return;a={item:e.item,units:0};s.items.push(a)}a.units+=e.delta;s.used+=e.delta;if(!a.units)s.items=s.items.filter(x=>x!==a)}]}),
mod('pricing','Pricing controls','Quote unit prices and bounded promotion discounts for game shops.',{price:10},c=>({price:c.price,discount:0,quote:c.price}),{
 set:['{price,discount}: set positive base price and 0–90 percent discount.',(s,e)=>{if(n(e.price,1)&&n(e.discount,0,90)){s.price=e.price;s.discount=e.discount;s.quote=Math.max(1,Math.floor(e.price*(100-e.discount)/100))}}]}),
mod('operating-costs','Operating costs','Accrue base and staffing expenses once per simulated operating day.',{rent:10,wage:3},()=>({day:0,total:0,last:0}),{
 close:['{day,staff}: charge the next sequential day.',(s,e,c)=>{if(e.day===s.day+1&&n(e.day)&&n(e.staff,0,1000)&&s.total+c.rent+e.staff*c.wage<=1e9){s.day=e.day;s.last=c.rent+e.staff*c.wage;s.total+=s.last}}]}),
mod('upgrades','Facility upgrades','Spend game credits on progressively more expensive facility levels.',{credits:100,cost:10},c=>({level:0,credits:c.credits}),{
 upgrade:['{}: buy the next level at cost × next level.',(s,e,c)=>{let price=c.cost*(s.level+1);if(s.credits>=price){s.credits-=price;s.level++}}]}),
mod('facility-expansion','Modular facility expansion','Extend the starting floor plan one edge-connected room at a time.',{size:16},()=>({rooms:[{x:0,y:0}]}),{
 extend:['{x,y}: occupy an empty tile sharing an edge with the building.',(s,e,c)=>{if(!n(e.x,0,c.size-1)||!n(e.y,0,c.size-1)||s.rooms.length>=256||s.rooms.some(a=>a.x===e.x&&a.y===e.y)||!s.rooms.some(a=>Math.abs(a.x-e.x)+Math.abs(a.y-e.y)===1))return;s.rooms.push({x:e.x,y:e.y})}]}),
mod('automated-workers','Automated workers','Produce whole units on a timed work cycle and retain fractional progress.',{seconds:5},()=>({active:false,elapsed:0,units:0}),{
 activate:['{on:boolean}: enable or pause production.',(s,e)=>{if(typeof e.on==='boolean')s.active=e.on}],
 tick:['{dt}: advance enabled workers.',(s,e,c)=>{if(dt(e.dt)&&s.active){let t=s.elapsed+e.dt;s.units=Math.min(1e6,s.units+Math.floor(t/c.seconds));s.elapsed=t%c.seconds}}]}),
mod('maintenance','Maintenance and breakdowns','Use machine durability; broken machines require a repair before working again.',{durability:10},c=>({health:c.durability,broken:false,jobs:0}),{
 work:['{wear}: finish a job, incurring positive wear.',(s,e)=>{if(!s.broken&&n(e.wear,1)){s.health=Math.max(0,s.health-e.wear);s.broken=!s.health;s.jobs=Math.min(1e6,s.jobs+1)}}],
 repair:['{}: restore machine durability.',(s,e,c)=>{s.health=c.durability;s.broken=false}]}),
mod('reputation','Reputation and satisfaction','Track rolling customer ratings and derive a normalized satisfaction score.',{window:20},()=>({ratings:[],score:0}),{
 rate:['{stars}: record a 1–5 star review.',(s,e,c)=>{if(n(e.stars,1,5)){s.ratings.push(e.stars);if(s.ratings.length>Math.min(512,c.window))s.ratings.shift();s.score=Math.round(20*s.ratings.reduce((a,b)=>a+b,0)/s.ratings.length)}}]}),
mod('time-speed','Time acceleration','Advance a simulated clock at a selectable speed, including pause.',{secondsPerDay:120},()=>({speed:1,day:0,elapsed:0}),{
 speed:['{value}: select 0, 1, 2 or 4 times speed.',(s,e)=>{if([0,1,2,4].includes(e.value))s.speed=e.value}],
 tick:['{dt}: advance clock using selected speed and retain day remainder.',(s,e,c)=>{if(dt(e.dt)){let t=s.elapsed+e.dt*s.speed;s.day=Math.min(1e9,s.day+Math.floor(t/c.secondsPerDay));s.elapsed=t%c.secondsPerDay}}]}),
mod('daily-reports','Daily financial reports','Aggregate game receipts and costs, then archive the day with net earnings.',{history:30},()=>({day:1,income:0,cost:0,reports:[]}),{
 book:['{kind:"income"|"cost",amount}: aggregate a positive game transaction.',(s,e)=>{if(['income','cost'].includes(e.kind)&&n(e.amount,1)&&s[e.kind]+e.amount<=1e9)s[e.kind]+=e.amount}],
 close:['{}: archive the day and reset its totals.',(s,e,c)=>{if(s.day>=1e9)return;s.reports.push({day:s.day++,income:s.income,cost:s.cost,net:s.income-s.cost});if(s.reports.length>Math.min(128,c.history))s.reports.shift();s.income=0;s.cost=0}]}),
mod('business-events','Business event deck','Draw reproducible fictional shop events using a seeded deterministic sequence.',{seed:73},c=>({seed:c.seed,day:0,event:null,demandBonus:0}),{
 draw:['{day}: draw once for each new sequential day.',(s,e)=>{if(!n(e.day,1)||e.day!==s.day+1)return;s.day=e.day;s.seed=(Math.imul(s.seed,1664525)+1013904223)>>>0;let i=(s.seed>>>12)%4;s.event=['festival','rain','delivery','quiet'][i];s.demandBonus=[3,-2,1,0][i]}]}),
mod('rival-shops','Rival shop AI','A fictional rival adjusts its price one step toward demand-driven competition.',{opening:10},c=>({price:c.opening,stance:'hold'}),{
 react:['{localPrice,waiting}: choose premium, match or discount pricing.',(s,e)=>{if(!n(e.localPrice,1)||!n(e.waiting))return;let target=fit(e.localPrice+(e.waiting>=8?2:e.waiting===0?-2:0),1,1e6),d=Math.sign(target-s.price);s.price+=d;s.stance=['discount','hold','premium'][d+1]}]}),
mod('purchase-orders','Contracts and purchase orders','Accept jobs, deliver in batches, and issue game credits only once on completion.',{capacity:12},()=>({orders:[],earned:0}),{
 accept:['{id,quantity,reward}: register a unique order.',(s,e,c)=>{if(id(e.id)&&n(e.quantity,1)&&n(e.reward,1)&&s.orders.length<Math.min(128,c.capacity)&&!s.orders.some(a=>a.id===e.id))s.orders.push({id:e.id,left:e.quantity,reward:e.reward})}],
 deliver:['{id,amount}: fulfill outstanding units and settle completed order.',(s,e)=>{let a=s.orders.find(a=>a.id===e.id);if(a&&n(e.amount,1,a.left)){a.left-=e.amount;if(!a.left)s.earned=Math.min(1e9,s.earned+a.reward)}}]}),
mod('milestones','Milestones and achievements','Award each tier once as lifetime output crosses increasing thresholds.',{step:10,tiers:5},()=>({output:0,awards:[]}),{
 produce:['{amount}: credit output and unlock all newly crossed tiers.',(s,e,c)=>{if(!n(e.amount,1))return;s.output=Math.min(1e9,s.output+e.amount);let tier=Math.min(512,c.tiers,Math.floor(s.output/c.step));while(s.awards.length<tier)s.awards.push(s.awards.length+1)}]}),
mod('prestige','Prestige and expansion','Exchange a completed run for permanent expansion levels and an output multiplier.',{target:100},()=>({output:0,level:0,multiplier:1}),{
 earn:['{amount}: add run output after applying the permanent multiplier.',(s,e)=>{if(n(e.amount,1))s.output=Math.min(1e9,s.output+e.amount*s.multiplier)}],
 expand:['{}: reset a qualifying run and raise its permanent multiplier.',(s,e,c)=>{if(s.level<1000&&s.output>=c.target*(s.level+1)){s.output=0;s.level++;s.multiplier=1+s.level}}]}),
]
