// Deterministic, presentation-independent strategy rules for fictional board units.
const id=x=>typeof x==='string' && /^[a-zA-Z0-9_-]{1,40}$/.test(x)
const n=(x,a=0,b=1000000)=>Number.isSafeInteger(x)&&x>=a&&x<=b
const pos=(x,w=32)=>n(x,0,w-1), xy=(e,w)=>pos(e.x,w)&&pos(e.y,w)
const list=(a,max=64)=>Array.isArray(a)&&a.length<=max&&a.every(id)&&new Set(a).size===a.length
const dt=x=>Number.isFinite(x)&&x>0&&x<=1
function mod(slug,title,summary,defaults,init,ops) {
 const cfg=c=>Object.fromEntries(Object.entries(defaults).map(([k,v])=>[k,n(c?.[k],1,10000)?c[k]:v]))
 return {id:'strategy.'+slug,title,summary,defaults,requires:[],incompatible:[],
 commands:Object.fromEntries(Object.entries(ops).map(([k,[doc]])=>[k,doc])),initial:(c)=>init(cfg(c)),
 reduce:(s,e,c)=>{if(e&&typeof e.type==='string'&&Object.hasOwn(ops,e.type))ops[e.type][1](s,e,cfg(c));return s}}
}
const empty=()=>({items:[]})
const distance=(a,b)=>Math.abs(a.x-b.x)+Math.abs(a.y-b.y)
const roles=['spark','moss','tide']
export const mods=[
mod('camera-selection','Strategic camera and selection','Pan the board and replace the active selection.',{size:32},()=>({x:0,y:0,selected:[]}),{
 pan:['{x,y}: center on a valid board tile.',(s,e,c)=>{if(xy(e,c.size)){s.x=e.x;s.y=e.y}}],
 select:['{ids}: select up to 64 distinct owned unit IDs supplied by the host.',(s,e)=>{if(list(e.ids))s.selected=[...e.ids]}]}),
mod('formations','Formation movement','Assign ordered units distinct line or column destinations.',{size:32},()=>({slots:[]}),{
 form:['{ids,x,y,shape:"line"|"column"}: set destinations from anchor.',(s,e,c)=>{if(!list(e.ids)||!xy(e,c.size)||!['line','column'].includes(e.shape))return;const slots=e.ids.map((id,i)=>({id,x:e.x+(e.shape==='line'?i:0),y:e.y+(e.shape==='column'?i:0)}));if(slots.every(p=>xy(p,c.size)))s.slots=slots}]}),
mod('pathfinding','Grid routing and avoidance','Find a deterministic shortest four-way route around occupied tiles.',{size:16},()=>({path:[],reachable:false}),{
 route:['{x,y,toX,toY,blocked:[{x,y}]}: route around blocked tiles, excluding the starting tile.',(s,e,c)=>{let w=Math.min(22,c.size);if(!xy(e,w)||!pos(e.toX,w)||!pos(e.toY,w)||!Array.isArray(e.blocked)||e.blocked.length>w*w||!e.blocked.every(p=>p&&xy(p,w)))return;let start=e.y*w+e.x,end=e.toY*w+e.toX,blocked=new Set(e.blocked.map(p=>p.y*w+p.x)),q=blocked.has(start)?[]:[start],prev=new Map(q.map(k=>[k,-1]));for(let i=0;i<q.length&&!prev.has(end);i++){let k=q[i],x=k%w,y=Math.floor(k/w);for(let [a,b] of [[x+1,y],[x,y+1],[x-1,y],[x,y-1]]){let t=b*w+a;if(pos(a,w)&&pos(b,w)&&!prev.has(t)&&!blocked.has(t)){prev.set(t,k);q.push(t)}}}s.reachable=prev.has(end);s.path=[];if(s.reachable)for(let k=end;k!==start;k=prev.get(k))s.path.unshift({x:k%w,y:Math.floor(k/w)})}]}),
mod('command-queue','Unit command queue','Queue and consume orders in first-in first-out order.',{capacity:16},()=>({queue:[],last:null}),{
 order:['{unit,action}: enqueue an abstract order.',(s,e,c)=>{if(id(e.unit)&&id(e.action)&&s.queue.length<Math.min(100,c.capacity))s.queue.push({unit:e.unit,action:e.action})}],
 execute:['{}: consume the oldest order.',s=>{if(s.queue.length)s.last=s.queue.shift()}]}),
mod('resource-economy','Resource economy','Gather capped resources and pay costs without overdrawing.',{cap:100},()=>({stock:0}),{
 gather:['{amount}: collect positive integer resources.',(s,e,c)=>{if(n(e.amount,1))s.stock=Math.min(c.cap,s.stock+e.amount)}],
 spend:['{amount}: debit only when affordable.',(s,e)=>{if(n(e.amount,1,s.stock))s.stock-=e.amount}]}),
mod('building-placement','Building placement','Reserve nonoverlapping rectangular footprints on a tile board.',{size:32},empty,{
 place:['{id,x,y,w,h}: place an unoccupied footprint.',(s,e,c)=>{if(!id(e.id)||!xy(e,c.size)||!n(e.w,1,c.size-e.x)||!n(e.h,1,c.size-e.y)||s.items.length>=128||s.items.some(a=>a.id===e.id||(a.x<e.x+e.w&&e.x<a.x+a.w&&a.y<e.y+e.h&&e.y<a.y+a.h)))return;s.items.push({id:e.id,x:e.x,y:e.y,w:e.w,h:e.h})}]}),
mod('construction','Construction timers','Build projects in parallel; completed projects remain available.',{seconds:8},empty,{
 start:['{id}: start a distinct construction timer.',(s,e,c)=>{if(id(e.id)&&s.items.length<128&&!s.items.some(a=>a.id===e.id))s.items.push({id:e.id,remaining:c.seconds,complete:false})}],
 tick:['{dt}: advance projects by up to one second.',(s,e)=>{if(dt(e.dt))for(const a of s.items){a.remaining=Math.max(0,a.remaining-e.dt);a.complete=!a.remaining}}]}),
mod('unit-production','Unit production','Train queued units sequentially with elapsed time carried between jobs.',{seconds:5},()=>({queue:[],ready:[]}),{
 train:['{id}: queue a uniquely identified unit.',(s,e,c)=>{if(id(e.id)&&s.ready.length+s.queue.length<128&&!s.ready.includes(e.id)&&!s.queue.some(a=>a.id===e.id))s.queue.push({id:e.id,left:c.seconds})}],
 tick:['{dt}: progress training and emit finished units to ready.',(s,e)=>{if(!dt(e.dt))return;let t=e.dt;while(t>0&&s.queue.length){let a=s.queue[0],used=Math.min(t,a.left);a.left-=used;t-=used;if(!a.left)s.ready.push(s.queue.shift().id)}}]}),
mod('tech-tree','Technology tree','Unlock technologies after every supplied prerequisite is owned.',{limit:64},()=>({unlocked:[]}),{
 research:['{id,prerequisites:[id]}: unlock a new tech after its prerequisites.',(s,e,c)=>{if(id(e.id)&&list(e.prerequisites)&&s.unlocked.length<Math.min(250,c.limit)&&!s.unlocked.includes(e.id)&&e.prerequisites.every(x=>s.unlocked.includes(x)))s.unlocked.push(e.id)}]}),
mod('fog-of-war','Fog of war','Track present visibility and persistent explored cells around a scout.',{size:22,radius:2},()=>({visible:[],explored:[]}),{
 scout:['{x,y}: reveal a Manhattan-radius area around the scout.',(s,e,c)=>{let w=Math.min(22,c.size),r=Math.min(16,c.radius);if(!xy(e,w))return;let seen=new Set(s.explored),v=[];for(let y=Math.max(0,e.y-r);y<=Math.min(w-1,e.y+r);y++)for(let x=Math.max(0,e.x-r);x<=Math.min(w-1,e.x+r);x++)if(distance(e,{x,y})<=r){let k=y*w+x;v.push(k);seen.add(k)}s.visible=v;s.explored=[...seen].sort((a,b)=>a-b)}]}),
mod('territory','Territory control','Accumulate consecutive uncontested holds before flipping a tile.',{threshold:3},empty,{
 hold:['{tile,team}: grant one capture point to a team.',(s,e,c)=>{if(!id(e.tile)||!id(e.team))return;let a=s.items.find(t=>t.tile===e.tile);if(!a){if(s.items.length>=128)return;a={tile:e.tile,owner:null,team:null,count:0};s.items.push(a)}if(a.team!==e.team){a.team=e.team;a.count=0}a.count=Math.min(c.threshold,a.count+1);if(a.count===c.threshold)a.owner=e.team}]}),
mod('unit-roles','Cyclic unit roles','Resolve spark, moss and tide role advantage in a three-way cycle.',{base:4},()=>({power:0}),{
 matchup:['{role,opponent}: compute equal, favored or resisted game power.',(s,e,c)=>{let i=roles.indexOf(e.role),j=roles.indexOf(e.opponent);if(i>=0&&j>=0)s.power=i===j?c.base:(i+1)%3===j?2*c.base:Math.max(1,Math.floor(c.base/2))}]}),
mod('unit-targeting','Board encounters','Resolve an adjacent encounter against the nearest opposing board token.',{points:3},()=>({last:null}),{
 encounter:['{x,y,team,tokens:[{id,x,y,team,hp}]}: affect the nearest adjacent rival; ties use ID.',(s,e,c)=>{if(!xy(e)||!id(e.team)||!Array.isArray(e.tokens)||e.tokens.length>64||!e.tokens.every(a=>a&&xy(a)&&id(a.id)&&id(a.team)&&n(a.hp,1)))return;let a=e.tokens.filter(a=>a.team!==e.team&&distance(a,e)<=1).sort((a,b)=>distance(a,e)-distance(b,e)||(a.id<b.id?-1:a.id>b.id?1:0))[0];if(a)s.last={id:a.id,hp:Math.max(0,a.hp-c.points)}}]}),
mod('defensive-towers','Ward towers','An arcade ward tags an approaching token within its tile aura and then rests.',{radius:2,rest:3},()=>({cooldown:0,tag:null}),{
 pulse:['{x,y,token:{id,x,y}}: tag one token inside the ward aura if ready.',(s,e,c)=>{if(!s.cooldown&&xy(e)&&e.token&&id(e.token.id)&&xy(e.token)&&distance(e,e.token)<=c.radius){s.tag=e.token.id;s.cooldown=c.rest}}],
 tick:['{dt}: recharge the ward.',(s,e)=>{if(dt(e.dt))s.cooldown=Math.max(0,s.cooldown-e.dt)}]}),
mod('wave-director','Wave director','Start escalating arcade waves only after every previous token has cleared.',{base:3},()=>({wave:0,remaining:0}),{
 next:['{}: begin the next wave when the board is clear.',(s,e,c)=>{if(!s.remaining&&s.wave<10000)s.remaining=c.base+(s.wave++)}],
 clear:['{count}: clear up to the number of remaining tokens.',(s,e)=>{if(n(e.count,1,s.remaining))s.remaining-=e.count}]}),
mod('rally-points','Rally points','Remember each base destination and route newly released units there.',{size:32},()=>({bases:[],last:null}),{
 mark:['{base,x,y}: set a base destination.',(s,e,c)=>{if(!id(e.base)||!xy(e,c.size))return;let a=s.bases.find(a=>a.base===e.base);if(a)Object.assign(a,{x:e.x,y:e.y});else if(s.bases.length<64)s.bases.push({base:e.base,x:e.x,y:e.y})}],
 dispatch:['{base,unit}: route a unit to its registered destination.',(s,e)=>{let a=s.bases.find(a=>a.base===e.base);if(a&&id(e.unit))s.last={unit:e.unit,x:a.x,y:a.y}}]}),
mod('opponent-strategy','Opponent strategy','Select an economy, guard or expansion plan from board pressure.',{reserve:20},()=>({plan:'gather'}),{
 assess:['{stock,pressure,units}: choose a deterministic next plan.',(s,e,c)=>{if([e.stock,e.pressure,e.units].every(v=>n(v)))s.plan=e.pressure>e.units?'guard':e.stock<c.reserve?'gather':'expand'}]}),
mod('factions','Asymmetric factions','Choose either a fast courier or sturdy keeper faction and expose roster stats.',{base:4},()=>({faction:null,speed:0,guard:0}),{
 choose:['{faction:"couriers"|"keepers"}: lock asymmetric base stats.',(s,e,c)=>{if(s.faction||!['couriers','keepers'].includes(e.faction))return;s.faction=e.faction;s.speed=c.base+(e.faction==='couriers'?2:0);s.guard=c.base+(e.faction==='keepers'?2:0)}]}),
mod('victory','Victory conditions','Award the match to the first team reaching its score target.',{target:10},()=>({scores:[],winner:null}),{
 score:['{team,points}: award positive objective points until a winner is set.',(s,e,c)=>{if(s.winner||!id(e.team)||!n(e.points,1))return;let a=s.scores.find(a=>a.team===e.team);if(!a){if(s.scores.length>=32)return;a={team:e.team,points:0};s.scores.push(a)}a.points=Math.min(c.target,a.points+e.points);if(a.points===c.target)s.winner=e.team}]}),
mod('battle-reports','Battle report and replay','Keep an ordered, bounded event timeline and replay cursor.',{capacity:96},()=>({events:[],cursor:-1}),{
 record:['{tick,kind,actor}: record a chronologically ordered board event.',(s,e,c)=>{if(!n(e.tick)||!id(e.kind)||!id(e.actor)||e.tick<(s.events.at(-1)?.tick??0))return;s.events.push({tick:e.tick,kind:e.kind,actor:e.actor});if(s.events.length>Math.min(96,c.capacity)){s.events.shift();s.cursor=Math.max(-1,s.cursor-1)}}],
 seek:['{index}: select an existing event for playback.',(s,e)=>{if(n(e.index,0,s.events.length-1))s.cursor=e.index}]}),
]
