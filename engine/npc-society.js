// Fictional, deterministic NPC societies. Host-owned gameplay, never an account,
// wallet, chat history, verified competition result or external/model service.
const MAX_ACTORS=8, MAX_SOCIETIES=2, MAX_MEMORY=7, MAX_PAIRS=4, MAX_TIME=50_000_000, MAX_BALANCE=100_000;
const SNAPSHOT_LIMIT=15*1024;
const KINDS=['help','harm','trade','work','rest','met','quest'];
const JOBS=['idle','work','rest','trade','social'];
const ID=/^[a-z][a-z0-9_-]{0,15}$/;
const isId=x=>typeof x==='string'&&ID.test(x)&&!['constructor','prototype'].includes(x);
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const finite=(x,limit=1e6)=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=limit;
const plain=x=>!!x&&typeof x==='object'&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
const own=(x,k)=>Object.hasOwn(x,k);
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const text=x=>JSON.stringify(x);
const bytes=x=>new TextEncoder().encode(text(x)).length;
const clone=x=>JSON.parse(text(x));
const point=x=>Array.isArray(x)&&x.length===3&&x.every(v=>finite(v));
const memoryKeys=Array.from({length:MAX_MEMORY},(_,i)=>'m'+i);
const fields=Object.freeze({...Object.fromEntries(memoryKeys.map(k=>[k,{type:'string',maxLength:80}])),
  rel:{type:'string',maxLength:128},rep:{type:'string',maxLength:128},stock:{type:'string',maxLength:128},
  quest:{type:'string',maxLength:128},affiliation:{type:'string',maxLength:16},mood:{type:'integer',min:-100,max:100},balance:{type:'integer',min:0,max:MAX_BALANCE},
  acted:{type:'integer',min:-1,max:MAX_TIME},serial:{type:'integer',min:0,max:MAX_TIME}});
const stateKeys=['x','y','z','yaw',...Object.keys(fields)];
// Compatibility marker, not cryptographic proof. Config changes require explicit migration.
const fingerprint=cfgs=>{let h=2166136261;for(const ch of text(cfgs))h=Math.imul(h^ch.charCodeAt(0),16777619);return (h>>>0).toString(16).padStart(8,'0');};
function json(s,check,fallback=null){
  if(typeof s!=='string'||s.length>128)return fallback;
  try{let out=JSON.parse(s);return check(out)?out:fallback;}catch{return fallback;}
}
function pairs(v,allowed,lo,hi){
  return Array.isArray(v)&&v.length<=MAX_PAIRS&&v.every((p,i)=>Array.isArray(p)&&p.length===2&&isId(p[0])&&allowed.has(p[0])&&int(p[1],lo,hi)&&v.findIndex(q=>q[0]===p[0])===i);
}
function setPair(arr,key,n,min,max){
  let out=arr.map(p=>[...p]),i=out.findIndex(p=>p[0]===key);
  if(i<0){if(out.length>=MAX_PAIRS)return null;out.push([key,clamp(n,min,max)]);}
  else out[i][1]=clamp(n,min,max);
  out.sort((a,b)=>a[0].localeCompare(b[0],'en'));return out;
}
const getPair=(a,key)=>a.find(p=>p[0]===key)?.[1]??0;
function config(raw){
  if(!plain(raw)||!isId(raw.id)||!isId(raw.faction)||!point(raw.at)||typeof raw.name!=='string'||raw.name.length>24||raw.name.length===0)throw Error('NPC requires bounded id, faction, name and at');
  const speed=raw.speed??2.2,balance=raw.balance??10;
  if(raw.manual===true&&raw.visual!==false)throw Error('Manual fictional actor requires visual:false');
  if(!finite(speed,8)||speed<=0||!int(balance,0,MAX_BALANCE))throw Error('Invalid NPC speed or fictional balance');
  const stock=Object.entries(raw.stock??{});
  if(!plain(raw.stock??{})||stock.length>MAX_PAIRS||stock.some(([k,v])=>!isId(k)||!int(v,0,999)))throw Error('Invalid NPC stock');
  const needs=raw.needs??[];
  if(!Array.isArray(needs)||needs.length>MAX_PAIRS||needs.some((n,i)=>!plain(n)||!isId(n.item)||!stock.some(([k])=>k===n.item)||!int(n.minimum,1,100)||!int(n.price,1,100)||needs.findIndex(q=>q.item===n.item)!==i))throw Error('Invalid NPC needs');
  const routine=raw.routine??[{at:0,kind:'idle',to:raw.at}];
  if(!Array.isArray(routine)||routine.length<1||routine.length>8)throw Error('NPC routine must have 1–8 slots');
  const slots=routine.map(r=>{
    if(!plain(r)||!int(r.at,0,1439)||!JOBS.includes(r.kind)||!point(r.to))throw Error('Invalid NPC routine slot');
    if(r.kind==='work'&&(!isId(r.item)||!stock.some(([k])=>k===r.item)||!int(r.quantity,1,100)))throw Error('Work needs declared item and quantity');
    if(r.kind==='trade'&&(!isId(r.with)||!isId(r.item)||!stock.some(([k])=>k===r.item)||!int(r.quantity,1,100)||!int(r.price,1,100)))throw Error('Trade needs fictional seller, declared item, quantity and price');
    if(r.kind==='social'&&!isId(r.with))throw Error('Social slot needs NPC id');
    return {at:r.at,kind:r.kind,to:[...r.to],...(r.kind==='work'?{item:r.item,quantity:r.quantity}:r.kind==='trade'?{with:r.with,item:r.item,quantity:r.quantity,price:r.price}:r.kind==='social'?{with:r.with}:{})};
  }).sort((a,b)=>a.at-b.at);
  if(slots.some((s,i)=>i>0&&s.at===slots[i-1].at))throw Error('Duplicate routine time');
  return {id:raw.id,name:raw.name,faction:raw.faction,at:[...raw.at],look:raw.look,speed,balance,stock,needs:needs.map(n=>({item:n.item,minimum:n.minimum,price:n.price})),slots,visual:raw.visual!==false,manual:raw.manual===true};
}
function initial(cfg){
  const s={x:cfg.at[0],y:cfg.at[1],z:cfg.at[2],yaw:0,affiliation:cfg.faction,rel:'[]',rep:'[]',stock:text(cfg.stock),quest:'[]',mood:0,balance:cfg.balance,acted:-1,serial:0};
  for(const k of memoryKeys)s[k]='[]';
  return s;
}
function decode(s,cfg,ids,factions,minute){
  if(!plain(s)||!stateKeys.every(k=>own(s,k))||!['x','y','z','yaw'].every(k=>finite(s[k]))||
    !factions.has(s.affiliation)||!int(s.balance,0,MAX_BALANCE)||!int(s.mood,-100,100)||!int(s.acted,-1,MAX_TIME)||s.acted>minute||!int(s.serial,0,MAX_TIME))return null;
  const rel=json(s.rel,v=>pairs(v,ids,-100,100));
  const rep=json(s.rep,v=>pairs(v,factions,-100,100));
  const items=new Set(cfg.stock.map(p=>p[0]));
  const stock=json(s.stock,v=>pairs(v,items,0,999));
  const q=json(s.quest,v=>Array.isArray(v)&&(v.length===0||v.length===5&&int(v[0],1,s.serial)&&items.has(v[1])&&int(v[2],1,100)&&int(v[3],1,100)&&int(v[4],0,MAX_TIME)&&cfg.needs.some(n=>n.item===v[1]&&n.price===v[3]&&n.minimum>=v[2])));
  if(!rel||!rep||!stock||stock.length!==items.size||!q)return null;
  let memories=[];
  for(const k of memoryKeys){
    let m=json(s[k],v=>Array.isArray(v)&&(v.length===0||v.length===3&&int(v[0],0,minute)&&KINDS.includes(v[1])&&ids.has(v[2])));
    if(!m)return null;
    if(m.length)memories.push(m);
  }
  return {rel,rep,stock,q,memories};
}
const emotion=mood=>mood>=40?'happy':mood<=-40?'upset':mood<0?'worried':'calm';
function activeSlot(cfg,minute){
  let day=minute%1440,slot=cfg.slots.findLast(s=>s.at<=day)??cfg.slots.at(-1);
  let when=minute-day+slot.at;
  if(when>minute)when-=1440;
  return {slot,when};
}
export function installNpcSocieties(world,path,blocked){
  const societies=new Map();
  function create({id,minutesPerSecond=1,startMinute=480}={}){
    if(!isId(id)||societies.has(id)||societies.size>=MAX_SOCIETIES||!finite(minutesPerSecond,60)||minutesPerSecond<=0||!int(startMinute,0,MAX_TIME))throw Error('Invalid or duplicate NPC society');
    const key='npc-society:'+id, clockKey=key+':clock';
    if(world.things.has(clockKey))throw Error('NPC society clock id collision');
    const clock=world.thing(clockKey,{fields:{minute:{type:'integer',min:0,max:MAX_TIME},fraction:{type:'number',min:0,max:1}},state:{minute:startMinute,fraction:0}});
    const entries=new Map(), factions=new Set();
    let dead=false,wasHost=false,planCursor=0,planDebt=0;
    const host=()=>!dead&&world.isHost&&!world.spectating;
    const minute=()=>clock.state.minute;
    const validClock=()=>int(minute(),0,MAX_TIME)&&finite(clock.state.fraction,1)&&clock.state.fraction>=0;
    const valid=e=>validClock()?decode(e.thing.state,e.cfg,entries,factions,minute()):null;
    const layout=()=>fingerprint([minutesPerSecond,[...entries.values()].map(({cfg:c})=>[c.id,c.faction,c.at,c.stock.map(p=>p[0]),c.needs,c.slots,c.speed,c.manual])]);
    const near=(a,b,r=2)=>Math.hypot(a.thing.state.x-b.thing.state.x,a.thing.state.y-b.thing.state.y,a.thing.state.z-b.thing.state.z)<=r;
    function memory(e,kind,subject,delta=0){
      if(!entries.has(subject)||!KINDS.includes(kind)||!valid(e))return false;
      const s=e.thing.state;
      for(let i=MAX_MEMORY-1;i>0;i--)s[memoryKeys[i]]=s[memoryKeys[i-1]];
      s.m0=text([minute(),kind,subject]);s.mood=clamp(s.mood+delta,-100,100);return true;
    }
    function adjust(e,target,amount,kind){
      const data=valid(e);if(!data||!int(amount,-100,100))return false;
      const labels=kind==='rel'?entries:factions;
      if(!labels.has(target)||(kind==='rel'&&target===e.cfg.id))return false;
      const next=setPair(data[kind],target,getPair(data[kind],target)+amount,-100,100);
      if(!next)return false;
      e.thing.state[kind]=text(next);return true;
    }
    function stockChange(e,item,change){
      const d=valid(e);if(!d||!d.stock.some(p=>p[0]===item))return null;
      const next=getPair(d.stock,item)+change;
      return int(next,0,999)?setPair(d.stock,item,next,0,999):null;
    }
    function transfer(buyer,seller,item,count,price){
      if(!host()||!buyer||!seller||buyer===seller||!int(count,1,100)||!int(price,1,100)||!near(buyer,seller,3))return false;
      const b=buyer.thing.state,s=seller.thing.state,total=count*price;
      const bd=valid(buyer),sd=valid(seller);
      if(!bd||!sd||getPair(bd.rel,seller.cfg.id)<-50||getPair(sd.rel,buyer.cfg.id)<-50||getPair(bd.rep,s.affiliation)<-60||getPair(sd.rep,b.affiliation)<-60)return false;
      const take=stockChange(seller,item,-count),give=stockChange(buyer,item,count);
      if(!take||!give||b.balance<total||s.balance+total>MAX_BALANCE)return false;
      b.balance-=total;s.balance+=total;b.stock=text(give);s.stock=text(take);
      memory(buyer,'trade',seller.cfg.id,3);memory(seller,'trade',buyer.cfg.id,3);
      adjust(buyer,seller.cfg.id,2,'rel');adjust(seller,buyer.cfg.id,2,'rel');
      adjust(buyer,s.affiliation,1,'rep');adjust(seller,b.affiliation,1,'rep');
      return true;
    }
    function refreshQuest(e){
      const d=valid(e);if(!d)return;
      const s=e.thing.state,m=minute();
      if(d.q.length&&d.q[4]>m&&e.cfg.needs.some(n=>n.item===d.q[1]&&getPair(d.stock,n.item)<n.minimum))return;
      if(d.q.length)s.quest='[]';
      const need=e.cfg.needs.find(n=>getPair(d.stock,n.item)<n.minimum&&s.balance>=n.price);
      if(!need||s.serial>=MAX_TIME||m+1440>MAX_TIME)return;
      let quantity=Math.min(need.minimum-getPair(d.stock,need.item),Math.floor(s.balance/need.price));
      if(quantity>0)s.quest=text([++s.serial,need.item,quantity,need.price,m+1440]);
    }
    function view(e){
      const data=e&&valid(e);if(!data)return null;
      const s=e.thing.state,{slot}=activeSlot(e.cfg,minute());
      return {id:e.cfg.id,name:e.cfg.name,faction:s.affiliation,position:[s.x,s.y,s.z],activity:e.cfg.manual?'manual':slot.kind,minute:minute(),balance:s.balance,
        mood:s.mood,emotion:emotion(s.mood),memories:data.memories.map(([at,kind,subject])=>({at,kind,subject})),relationships:Object.fromEntries(data.rel),reputation:Object.fromEntries(data.rep),stock:Object.fromEntries(data.stock),
        quest:data.q.length&&data.q[4]>minute()?{id:data.q[0],kind:'restock',item:data.q[1],quantity:data.q[2],price:data.q[3],expiresAt:data.q[4]}:null};
    }
    const api={
      add(options){
        if(dead||entries.size>=MAX_ACTORS)throw Error('NPC society limit reached');
        const cfg=config(options),thingKey=key+':'+cfg.id;
        if(entries.has(cfg.id)||cfg.id==='clock'||world.things.has(thingKey))throw Error('Duplicate NPC id');
        const thing=world.thing(thingKey,{fields,state:initial(cfg),
          make:()=>cfg.visual?world.npcAvatar({name:cfg.name,at:cfg.at,look:cfg.look,add:false}):null,
          draw(t,dt){const rig=t.object?.userData.rig;if(!rig)return;const e=entries.get(cfg.id);if(!e)return;
            const p=t.object.position,moving=e.last&&Math.hypot(p.x-e.last[0],p.z-e.last[1])>0.002;
            e.last=[p.x,p.z];rig.update(dt,moving?{walk:1}:{idle:1},{speed:moving?cfg.speed:0});}});
        entries.set(cfg.id,{cfg,thing,route:[],last:null,plannedFor:null,plannedAt:-1});
        factions.add(cfg.faction);return view(entries.get(cfg.id));
      },
      get(npc){return view(entries.get(npc));},
      list(){return [...entries.values()].map(view).filter(Boolean);},
      get minute(){return minute();},
      remember(npc,kind,subject){const e=entries.get(npc);return !!(host()&&e&&memory(e,kind,subject,kind==='help'?10:kind==='harm'?-15:0));},
      relationship(npc,other,delta){const e=entries.get(npc);return !!(host()&&e&&adjust(e,other,delta,'rel'));},
      reputation(npc,faction,delta){const e=entries.get(npc);return !!(host()&&e&&adjust(e,faction,delta,'rep'));},
      joinFaction(npc,faction){const e=entries.get(npc);if(!host()||!e||!valid(e)||!factions.has(faction))return false;e.thing.state.affiliation=faction;return true;},
      setPosition(npc,at){const e=entries.get(npc);if(!host()||!e?.cfg.manual||!valid(e)||!point(at))return false;[e.thing.state.x,e.thing.state.y,e.thing.state.z]=at;return true;},
      stockDelta(npc,item,delta){const e=entries.get(npc);if(!host()||!e||!int(delta,-999,999))return false;const stock=stockChange(e,item,delta);if(!stock)return false;e.thing.state.stock=text(stock);return true;},
      trade(buyer,seller,item,quantity,price){return transfer(entries.get(buyer),entries.get(seller),item,quantity,price);},
      fulfill(issuer,questId,supplier){
        if(!host())return false;
        const a=entries.get(issuer),b=entries.get(supplier),d=a&&valid(a);
        if(!d?.q.length||d.q[0]!==questId||d.q[4]<=minute()||!transfer(a,b,d.q[1],d.q[2],d.q[3]))return false;
        a.thing.state.quest='[]';memory(a,'quest',supplier,10);adjust(a,supplier,5,'rel');return true;
      },
      snapshot(){
        if(dead)throw Error('NPC society is disposed');
        if(!validClock())throw Error('NPC society has an invalid clock; restore a validated snapshot');
        const actors=[];
        for(const [id,e] of entries){if(!valid(e))throw Error('NPC snapshot has invalid state');actors.push([id,Object.fromEntries(stateKeys.map(k=>[k,e.thing.state[k]]))]);}
        const out={v:1,id,layout:layout(),minute:minute(),fraction:clock.state.fraction,actors};
        if(bytes(out)>SNAPSHOT_LIMIT)throw Error('NPC snapshot exceeds save budget');return clone(out);
      },
      restore(snapshot){
        if(!host()||!plain(snapshot)||snapshot.v!==1||snapshot.id!==id||snapshot.layout!==layout()||!int(snapshot.minute,0,MAX_TIME)||!finite(snapshot.fraction,1)||snapshot.fraction<0||snapshot.fraction>=1||
          !Array.isArray(snapshot.actors)||snapshot.actors.length!==entries.size)return false;
        const ids=new Set(entries.keys()),staged=new Map();
        for(const a of snapshot.actors){
          if(!Array.isArray(a)||a.length!==2||!ids.has(a[0])||staged.has(a[0])||!plain(a[1])||Object.keys(a[1]).length!==stateKeys.length||
            !decode(a[1],entries.get(a[0]).cfg,ids,factions,snapshot.minute))return false;
          staged.set(a[0],Object.fromEntries(stateKeys.map(k=>[k,a[1][k]])));
        }
        const safe={v:1,id,layout:layout(),minute:snapshot.minute,fraction:snapshot.fraction,actors:[...staged]};
        if(bytes(safe)>SNAPSHOT_LIMIT)return false;
        clock.state.minute=safe.minute;clock.state.fraction=safe.fraction;
        for(const [id,s] of staged){const e=entries.get(id);Object.assign(e.thing.state,s);e.route=[];e.plannedFor=null;e.plannedAt=-1;}
        return true;
      },
      dispose(){if(dead)return;dead=true;for(const e of entries.values()){e.thing.object?.userData.dispose?.();world.removeThing(e.thing.id);}world.removeThing(clockKey);entries.clear();societies.delete(id);}
    };
    function step(dt){
      if(!host()){wasHost=false;return;}
      if(!wasHost){wasHost=true;for(const e of entries.values()){e.route=[];e.plannedFor=null;e.plannedAt=-1;}}
      if(!finite(dt,1)||dt<0||!validClock())return;
      const total=clock.state.fraction+dt*minutesPerSecond;
      const advance=Math.floor(total+1e-9);
      clock.state.minute=Math.min(MAX_TIME,minute()+advance);clock.state.fraction=clamp(total-advance,0,0.999999);
      const m=minute(), all=[...entries.values()];
      // At most one path search each 0.15s per society (256 node budget); move along the actual terrain.
      planDebt=Math.min(.3,planDebt+dt);
      for(let n=0;n<all.length&&planDebt>=.15;n++){
        const e=all[(planCursor+n)%all.length];if(e.cfg.manual||!valid(e))continue;
        const {slot,when}=activeSlot(e.cfg,m),s=e.thing.state;
        if(Math.hypot(slot.to[0]-s.x,slot.to[2]-s.z)<=.7)continue;
        if((e.plannedFor===when&&e.route.length)||(e.plannedFor===when&&world.time-e.plannedAt<1))continue;
        const dx=slot.to[0]-s.x,dz=slot.to[2]-s.z,dist=Math.hypot(dx,dz),scale=Math.min(1,6/dist);
        e.route=path({x:s.x,z:s.z},{x:s.x+dx*scale,z:s.z+dz*scale},{cell:.5,limit:256})??[];
        e.plannedFor=when;e.plannedAt=world.time;planCursor=(planCursor+n+1)%all.length;planDebt-=.15;break;
      }
      for(const e of all){
        if(!valid(e))continue;
        const s=e.thing.state,{slot,when}=activeSlot(e.cfg,m);
        if(e.cfg.manual){if(advance&&Math.floor(m/60)!==Math.floor((m-advance)/60)&&s.mood!==0)s.mood-=Math.sign(s.mood);refreshQuest(e);continue;}
        if(e.plannedFor!==when)e.route=[];
        let left=e.cfg.speed*dt;
        while(left>0&&e.route.length){
          const next=e.route[0],dx=next.x-s.x,dz=next.z-s.z,d=Math.hypot(dx,dz);
          if(d<.001){e.route.shift();continue;}
          const travel=Math.min(d,left),k=travel/d, x=s.x+dx*k,z=s.z+dz*k,y=world.groundAt(x,z);
          // A changed obstacle invalidates a stale route; never walk through a newly closed door.
          const obstructed=!finite(y)||blocked(x,z,.45);
          if(obstructed){e.route=[];e.plannedFor=null;break;}
          s.x=x;s.z=z;s.y=y;s.yaw=Math.atan2(-dx,-dz);left-=travel;if(k===1)e.route.shift();
        }
        if(Math.hypot(slot.to[0]-s.x,slot.to[2]-s.z)<=.7&&when>=0&&s.acted!==when){
          if(slot.kind==='work'){const stock=stockChange(e,slot.item,slot.quantity);if(stock){s.stock=text(stock);memory(e,'work',e.cfg.id,2);s.acted=when;}}
          else if(slot.kind==='trade'){const seller=entries.get(slot.with);if(transfer(e,seller,slot.item,slot.quantity,slot.price))s.acted=when;}
          else if(slot.kind==='social'){const other=entries.get(slot.with);if(other&&other!==e&&near(e,other)){memory(e,'met',slot.with,4);adjust(e,slot.with,4,'rel');s.acted=when;}}
          else{if(slot.kind==='rest')memory(e,'rest',e.cfg.id,10);s.acted=when;}
        }
        // Decay emotional intensity over elapsed fictional hours, not render frames.
        if(advance&&Math.floor(m/60)!==Math.floor((m-advance)/60)&&s.mood!==0)s.mood-=Math.sign(s.mood);
        refreshQuest(e);
      }
    }
    societies.set(id,{api,step});return api;
  }
  return {create,step(dt){for(const s of societies.values())s.step(dt);},dispose(){for(const s of [...societies.values()])s.api.dispose();}};
}
