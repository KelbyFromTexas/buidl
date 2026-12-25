// The only competitive rule currently implemented is a non-financial, server-owned
// three-round circles duel. It accepts choices, never client-reported scores.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
export const COMPETITIVE_ROUNDS=3;
const ROUND_MS=15_000, WAIT_MS=30_000;
const PLAYER=/^[a-f0-9]{12}$/;
const MATCH=/^[a-f0-9]{32}$/;
const SCOPE=/^[a-z0-9]{10}:[1-9][0-9]{0,8}$/;
export const CHOICES=['spark','wave','stone'] as const;
type Choice=typeof CHOICES[number];
type Result={players:[string,string];scores:[number,number];winner:string|null;rounds:number};
export type Receipt={v:1;rule:'circles-v1';scope:string;match:string;players:[string,string];scores:[number,number];winner:string|null;rounds:3;issuedAt:number;signature:string};
export function configuredCompetitiveGames(value:string|undefined):ReadonlySet<string> {
  const entries=(value??'').split(',').map(x=>x.trim()).filter(Boolean);
  if(entries.length>1000||entries.some(x=>!SCOPE.test(x)))throw new Error('COMPETITIVE_GAMES must list exact published gameId:revision pairs');
  return new Set(entries);
}
const choice=(v:unknown):v is Choice=>typeof v==='string'&&(CHOICES as readonly string[]).includes(v);
const rules=(a:Choice,b:Choice)=>a===b?0:((CHOICES.indexOf(a)-CHOICES.indexOf(b)+3)%3===1?1:-1);
function parsed(raw:unknown):Receipt|null {
  const r=raw as Receipt;
  if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==10||r.v!==1||r.rule!=='circles-v1'
    ||typeof r.scope!=='string'||!SCOPE.test(r.scope)||typeof r.match!=='string'||!MATCH.test(r.match)
    ||!Array.isArray(r.players)||r.players.length!==2||r.players.some(x=>typeof x!=='string'||!PLAYER.test(x))||r.players[0]===r.players[1]
    ||!Array.isArray(r.scores)||r.scores.length!==2||r.scores.some(x=>!Number.isInteger(x)||x<0||x>3)||r.scores[0]+r.scores[1]>3
    ||r.rounds!==3||!Number.isSafeInteger(r.issuedAt)||r.issuedAt<0||typeof r.signature!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(r.signature))return null;
  const expected=r.scores[0]===r.scores[1]?null:r.players[r.scores[0]>r.scores[1]?0:1];
  if(r.winner!==expected)return null;
  return {v:1,rule:'circles-v1',scope:r.scope,match:r.match,players:[...r.players],scores:[...r.scores],winner:r.winner,rounds:3,issuedAt:r.issuedAt,signature:r.signature};
}
export function createReceiptSigner(secret?:string) {
  if(secret!==undefined&&(typeof secret!=='string'||Buffer.byteLength(secret)<32||Buffer.byteLength(secret)>4096))throw new Error('COMPETITIVE_RECEIPT_SECRET must be 32 to 4096 bytes');
  const key=secret??randomBytes(32);
  const signature=(value:Omit<Receipt,'signature'>)=>createHmac('sha256',key).update(JSON.stringify(value)).digest('base64url');
  function sign(scope:string,match:string,result:Result):Receipt {
    const data:Omit<Receipt,'signature'>={v:1,rule:'circles-v1',scope,match,players:[...result.players],scores:[...result.scores],winner:result.winner,rounds:3,issuedAt:Date.now()};
    const receipt={...data,signature:signature(data)};
    if(!parsed(receipt)||result.rounds!==3)throw Error('Invalid server result');
    return receipt;
  }
  function verify(raw:unknown,scope?:string):Receipt|null {
    const receipt=parsed(raw);if(!receipt||(scope&&receipt.scope!==scope))return null;
    const {signature:sig,...value}=receipt;
    const actual=Buffer.from(sig,'base64url'), expected=Buffer.from(signature(value),'base64url');
    return actual.length===expected.length&&sig===actual.toString('base64url')&&timingSafeEqual(actual,expected)?receipt:null;
  }
  return {sign,verify};
}
type Match={id:string;players:[string,string];scores:[number,number];round:number;choices:Map<string,Choice>;deadline:number};
type Options={scope:string;signer:ReturnType<typeof createReceiptSigner>;send:(id:string,msg:object)=>void;present:(id:string)=>boolean;now?:()=>number;roundMs?:number;waitMs?:number};
export function createCompetitive(o:Options) {
  const now=o.now??(()=>performance.now());
  let waiting:string|null=null, waitDeadline=0, match:Match|null=null, timer:ReturnType<typeof setTimeout>|undefined, closed=false;
  const send=(id:string,status:string,extra:object={})=>o.send(id,{t:'competitive-status',rule:'circles-v1',status,...extra});
  function notify(m:Match,status:string,extra:object={}){
    for(const id of m.players)send(id,status,{match:m.id,players:[...m.players],round:m.round,scores:[...m.scores],...extra});
  }
  function clear(){clearTimeout(timer);timer=undefined;}
  function abort(reason:string){
    clear();const m=match;match=null;
    if(m)notify(m,'aborted',{reason});
    else if(waiting){const id=waiting;waiting=null;send(id,'aborted',{reason});}
  }
  function tick(){
    if(closed)return;
    if(match&&now()>=match.deadline)abort('round-timeout');
    if(waiting&&now()>=waitDeadline)abort('queue-timeout');
  }
  function schedule(deadline:number){
    clear();timer=setTimeout(()=>{tick();if(!closed&&(match||waiting)&&now()<deadline)schedule(deadline);},Math.max(1,Math.ceil(deadline-now())));timer.unref();
  }
  function beginRound(m:Match){
    m.choices.clear();m.deadline=now()+(o.roundMs??ROUND_MS);
    notify(m,'round',{timeMs:o.roundMs??ROUND_MS}); schedule(m.deadline);
  }
  function handle(id:string,raw:unknown) {
    if(closed||!PLAYER.test(id)||!o.present(id)||!raw||typeof raw!=='object'||Array.isArray(raw))return false;
    tick();
    const r=raw as Record<string,unknown>;
    if(r.t!=='competitive')return false;
    if(r.action==='join'&&Object.keys(r).length===2){
      if(match){if(match.players.includes(id))send(id,match.choices.has(id)?'locked':'round',{match:match.id,players:[...match.players],round:match.round,scores:[...match.scores],timeMs:Math.max(0,Math.ceil(match.deadline-now()))});else send(id,'busy');return true;}
      if(waiting===id){send(id,'waiting');return true;}
      if(waiting&&!o.present(waiting)){abort('left');}
      if(!waiting){waiting=id;waitDeadline=now()+(o.waitMs??WAIT_MS);send(id,'waiting');schedule(waitDeadline);return true;}
      const m:Match={id:randomBytes(16).toString('hex'),players:[waiting,id],scores:[0,0],round:1,choices:new Map(),deadline:0};waiting=null;match=m;beginRound(m);return true;
    }
    if(r.action==='leave'&&Object.keys(r).length===2){
      if(waiting===id||match?.players.includes(id))abort('left');return true;
    }
    if(r.action==='choose'&&Object.keys(r).length===5&&choice(r.choice)){
      const m=match;
      if(!m||r.match!==m.id||r.round!==m.round||!m.players.includes(id)||m.choices.has(id))return false;
      m.choices.set(id,r.choice);
      if(m.choices.size<2){send(id,'locked',{match:m.id,players:[...m.players],round:m.round,scores:[...m.scores]});return true;}
      const a=m.choices.get(m.players[0])!, b=m.choices.get(m.players[1])!;
      const won=rules(a,b);if(won!==0)m.scores[won===1?0:1]++;
      notify(m,'resolved',{choices:[a,b]});
      if(m.round===3){
        const winner=m.scores[0]===m.scores[1]?null:m.players[m.scores[0]>m.scores[1]?0:1];
        const receipt=o.signer.sign(o.scope,m.id,{players:m.players,scores:m.scores,winner,rounds:m.round});
        notify(m,'finished',{receipt});
        clear();match=null;
      }else{m.round++;beginRound(m);}
      return true;
    }
    return false;
  }
  function disconnected(id:string){if(waiting===id||match?.players.includes(id))abort('left');}
  function close(){closed=true;clear();waiting=null;match=null;}
  return {handle,disconnected,close};
}
