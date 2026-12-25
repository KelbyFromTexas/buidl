// Account-scoped chat with bounded storage; no WebSocket fanout or public DM metadata.
// The common app database owns durability. Every paid/external service is absent.
import {randomUUID} from 'node:crypto';
import type {User} from '../auth.ts';
import {HttpError} from '../errors.ts';
import {isId} from '../files.ts';
import {findProfile} from '../players.ts';
import type {SocialDeps, SocialService} from './contracts.ts';
import {is,me,ok,publicGame,ownedGame,text,missing} from './util.ts';

const MESSAGE_TTL=30*24*3600_000;
const REPORT_TTL=90*24*3600_000;
export const CHAT_RETENTION_SWEEP_MS=60_000;
const MAX_SCOPE_MESSAGES=250, MAX_MESSAGES=50_000, MAX_REPORTS=10_000, MAX_OWN_REPORTS=100;
const MAX_RESPONSE=100, MAX_CONVERSATIONS=100, MAX_RATE_EVENTS=100_000;
const RATE_WINDOW=60_000;
const REASONS=['harassment','spam','threat','sexual','privacy','other'] as const;
type Reason=typeof REASONS[number];
type MessageRow={seq:number;id:string;kind:'game'|'private';scope:string;game:string|null;sender:string;recipient:string|null;name:string;content:string;at:number;hidden:number};
type ReportRow={seq:number;id:string;message_id:string;kind:'game'|'private';game:string|null;reporter:string;sender:string;name:string;content:string;reason:Reason;at:number;status:'recorded'|'open'|'hidden'|'dismissed'};

const playerCode=(raw:unknown)=>{
  if(typeof raw!=='string'||!/^[A-Za-z0-9_.:-]{1,128}$/.test(raw))throw new HttpError(400,'Invalid player code');
  return raw;
};
const messageId=(raw:unknown)=>{
  if(typeof raw!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw))throw new HttpError(404,'No such message');
  return raw;
};
const pairKey=(a:string,b:string)=>JSON.stringify([a,b].sort());
const displayName=(u:User)=>String(u.name??'Player').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu,' ').trim().slice(0,40)||'Player';
const pubMessage=(row:MessageRow,viewer:string)=>({id:row.id,author:{id:row.sender,name:row.name},text:row.content,at:row.at,mine:row.sender===viewer});
const pubReport=(row:ReportRow)=>({id:row.id,messageId:row.message_id,kind:row.kind,reason:row.reason,at:row.at,status:row.status});
const exact=(body:Record<string,unknown>,fields:readonly string[])=>{
  if(Object.keys(body).length!==fields.length||!fields.every(k=>Object.hasOwn(body,k)))throw new HttpError(400,'Invalid request fields');
};

export function createChat(deps:SocialDeps):SocialService & {pruneExpired():void} {
  const db=deps.db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_chat_messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('game','private')),
      scope TEXT NOT NULL, game TEXT, sender TEXT NOT NULL, recipient TEXT,
      name TEXT NOT NULL, content TEXT NOT NULL, at INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1)),
      CHECK ((kind='game' AND game IS NOT NULL AND recipient IS NULL) OR (kind='private' AND game IS NULL AND recipient IS NOT NULL AND sender<>recipient))
    );
    CREATE INDEX IF NOT EXISTS social_chat_scope ON social_chat_messages(kind,scope,seq DESC);
    CREATE INDEX IF NOT EXISTS social_chat_sender ON social_chat_messages(kind,sender,at);
    CREATE INDEX IF NOT EXISTS social_chat_recipient ON social_chat_messages(kind,recipient,at);
    CREATE INDEX IF NOT EXISTS social_chat_pair_sender ON social_chat_messages(kind,scope,sender,seq DESC);
    CREATE INDEX IF NOT EXISTS social_chat_age ON social_chat_messages(at);
    CREATE TABLE IF NOT EXISTS social_chat_reports (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      message_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('game','private')),
      game TEXT, reporter TEXT NOT NULL, sender TEXT NOT NULL, name TEXT NOT NULL,
      content TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('recorded','open','hidden','dismissed')),
      UNIQUE(message_id,reporter),
      CHECK((kind='game' AND game IS NOT NULL) OR (kind='private' AND game IS NULL))
    );
    CREATE INDEX IF NOT EXISTS social_chat_reports_game ON social_chat_reports(game,status,seq DESC);
    CREATE INDEX IF NOT EXISTS social_chat_reports_reporter ON social_chat_reports(reporter,seq DESC);
    CREATE INDEX IF NOT EXISTS social_chat_report_age ON social_chat_reports(at);
    CREATE TABLE IF NOT EXISTS social_chat_rates (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS social_chat_rates_account ON social_chat_rates(account,kind,at);
    CREATE INDEX IF NOT EXISTS social_chat_rates_age ON social_chat_rates(at);
  `);
  const tx=<T>(fn:()=>T):T=>{
    // No awaits or service calls outside synchronous DB work inside this transaction.
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}
  };
  const deleteMessagesBefore=db.prepare('DELETE FROM social_chat_messages WHERE at<=?');
  const deleteReportsBefore=db.prepare('DELETE FROM social_chat_reports WHERE at<=?');
  const deleteRatesBefore=db.prepare('DELETE FROM social_chat_rates WHERE at<?');
  // Expire each store independently: a report is a separate moderation receipt
  // and can retain its message snapshot for up to 90 days from the report.
  // Startup and idle sweeps do not depend on subsequent chat/report writes.
  function pruneExpired(){
    const now=Date.now();
    tx(()=>{
      deleteMessagesBefore.run(now-MESSAGE_TTL);
      deleteReportsBefore.run(now-REPORT_TTL);
      deleteRatesBefore.run(now-RATE_WINDOW);
    });
  }
  pruneExpired();
  const rateCount=db.prepare('SELECT COUNT(*) n FROM social_chat_rates WHERE account=? AND kind=? AND at>=?');
  function takeRate(account:string,kind:'message'|'report',now:number){
    deleteRatesBefore.run(now-RATE_WINDOW);
    const total=Number(db.prepare('SELECT COUNT(*) n FROM social_chat_rates').get()?.n??0);
    const minute=Number(rateCount.get(account,kind,now-RATE_WINDOW)?.n??0);
    const short=Number(rateCount.get(account,kind,now-5000)?.n??0);
    if(total>=MAX_RATE_EVENTS||minute>=(kind==='message'?10:5)||short>=(kind==='message'?4:3)){
      throw new HttpError(429,'Slow down. Try again in a moment.');
    }
    db.prepare('INSERT INTO social_chat_rates(account,kind,at) VALUES(?,?,?)').run(account,kind,now);
  }
  const getMessage=db.prepare('SELECT * FROM social_chat_messages WHERE id=?');
  function recentMessage(id:string):MessageRow{
    const row=getMessage.get(id) as MessageRow|undefined;
    if(!row||row.at<=Date.now()-MESSAGE_TTL||row.hidden)throw new HttpError(404,'No such message');
    return row;
  }
  const scopedHistory=db.prepare('SELECT * FROM social_chat_messages WHERE kind=? AND scope=? AND hidden=0 AND at>? ORDER BY seq DESC LIMIT ?');
  function history(kind:'game'|'private',scope:string,viewer:string){
    const rows=scopedHistory.all(kind,scope,Date.now()-MESSAGE_TTL,MAX_SCOPE_MESSAGES) as MessageRow[];
    return rows.filter(row=>row.sender===viewer||!deps.blocked(viewer,row.sender)).slice(0,MAX_RESPONSE).reverse().map(row=>pubMessage(row,viewer));
  }
  function insert(kind:'game'|'private',scope:string,game:string|null,u:User,peer:string|null,content:string){
    const now=Date.now(),id=randomUUID(),name=displayName(u);
    return tx(()=>{
      if(peer&&(deps.blocked(u.id,peer)||!deps.contactable(peer)))throw new HttpError(404,'This player is not available for private messages');
      takeRate(u.id,'message',now);
      const result=db.prepare('INSERT INTO social_chat_messages(id,kind,scope,game,sender,recipient,name,content,at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id,kind,scope,game,u.id,peer,name,content,now);
      const seq=Number(result.lastInsertRowid);
      db.prepare('DELETE FROM social_chat_messages WHERE at<=? OR seq<=?').run(now-MESSAGE_TTL,seq-MAX_MESSAGES);
      db.prepare('DELETE FROM social_chat_messages WHERE kind=? AND scope=? AND seq<=COALESCE((SELECT seq FROM social_chat_messages WHERE kind=? AND scope=? ORDER BY seq DESC LIMIT 1 OFFSET ?),0)')
        .run(kind,scope,kind,scope,MAX_SCOPE_MESSAGES);
      return {seq,id,kind,scope,game,sender:u.id,recipient:peer,name,content,at:now,hidden:0} as MessageRow;
    });
  }
  function existingPair(a:string,b:string){
    return !!db.prepare("SELECT 1 FROM social_chat_messages WHERE kind='private' AND scope=? AND at>? LIMIT 1")
      .get(pairKey(a,b),Date.now()-MESSAGE_TTL);
  }
  function ensurePrivate(viewer:string,peer:string,write:boolean,profileExists:boolean){
    if(viewer===peer||deps.blocked(viewer,peer))throw new HttpError(404,'This player is not available for private messages');
    // Reading previous correspondence is allowed after opt-out, provided the
    // authenticated user is a participant and neither account has blocked the other.
    const contactable=profileExists&&deps.contactable(peer);
    if(!contactable&&(write||!existingPair(viewer,peer)))throw new HttpError(404,'This player is not available for private messages');
    return contactable;
  }

  const recentPeers=db.prepare(`
    SELECT peer, MAX(at) AS at, MAX(seq) AS newest FROM
      (SELECT recipient AS peer, at,seq FROM social_chat_messages WHERE kind='private' AND sender=? AND at>?
       UNION ALL SELECT sender AS peer, at,seq FROM social_chat_messages WHERE kind='private' AND recipient=? AND at>?)
    GROUP BY peer ORDER BY newest DESC LIMIT 250
  `);
  const peerName=db.prepare("SELECT name FROM social_chat_messages WHERE kind='private' AND scope=? AND sender=? AND at>? ORDER BY seq DESC LIMIT 1");
  function conversations(viewer:string){
    const cutoff=Date.now()-MESSAGE_TTL;
    const peers=recentPeers.all(viewer,cutoff,viewer,cutoff) as {peer:string;at:number;newest:number}[];
    return peers.filter(r=>!deps.blocked(viewer,r.peer)).slice(0,MAX_CONVERSATIONS).map(r=>({
      playerId:r.peer,name:(peerName.get(pairKey(viewer,r.peer),r.peer,cutoff)?.name as string|undefined)??null,
      at:r.at,canSend:deps.contactable(r.peer),
    }));
  }
  function addReport(row:MessageRow,reporter:string,reason:Reason){
    const now=Date.now();
    return tx(()=>{
      // A public-game check may have awaited storage between message lookup
      // and this write. Never create a report from a newly expired/hidden row.
      row=recentMessage(row.id);
      const existing=db.prepare('SELECT * FROM social_chat_reports WHERE message_id=? AND reporter=?').get(row.id,reporter) as ReportRow|undefined;
      if(existing&&existing.at>now-REPORT_TTL)return pubReport(existing);
      if(existing)db.prepare('DELETE FROM social_chat_reports WHERE id=?').run(existing.id);
      takeRate(reporter,'report',now);
      const id=randomUUID(),status=row.kind==='game'?'open':'recorded';
      const result=db.prepare('INSERT INTO social_chat_reports(id,message_id,kind,game,reporter,sender,name,content,reason,at,status) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(id,row.id,row.kind,row.game,reporter,row.sender,row.name,row.content,reason,now,status);
      const seq=Number(result.lastInsertRowid);
      db.prepare('DELETE FROM social_chat_reports WHERE at<=? OR seq<=?').run(now-REPORT_TTL,seq-MAX_REPORTS);
      db.prepare('DELETE FROM social_chat_reports WHERE reporter=? AND seq<=COALESCE((SELECT seq FROM social_chat_reports WHERE reporter=? ORDER BY seq DESC LIMIT 1 OFFSET ?),0)')
        .run(reporter,reporter,MAX_OWN_REPORTS);
      return pubReport({seq,id,message_id:row.id,kind:row.kind,game:row.game,reporter,sender:row.sender,name:row.name,content:row.content,reason,at:now,status});
    });
  }
  const ownReports=db.prepare('SELECT * FROM social_chat_reports WHERE reporter=? AND at>? ORDER BY seq DESC LIMIT 50');
  const openReports=db.prepare("SELECT * FROM social_chat_reports WHERE game=? AND kind='game' AND status='open' AND at>? ORDER BY seq DESC LIMIT 100");
  function moderation(gameId:string){
    return (openReports.all(gameId,Date.now()-REPORT_TTL) as ReportRow[]).map(row=>({
      ...pubReport(row),message:{id:row.message_id,author:{id:row.sender,name:row.name},text:row.content},
    }));
  }
  function moderate(gameId:string,reportId:string,action:'hide'|'dismiss'){
    return tx(()=>{
      const row=db.prepare("SELECT * FROM social_chat_reports WHERE id=? AND game=? AND kind='game'").get(reportId,gameId) as ReportRow|undefined;
      if(!row||row.at<=Date.now()-REPORT_TTL)throw new HttpError(404,'No such report');
      if(row.status!=='open')return pubReport(row);
      const status=action==='hide'?'hidden':'dismissed';
      if(action==='hide'){
        db.prepare("UPDATE social_chat_messages SET hidden=1 WHERE id=? AND game=? AND kind='game'").run(row.message_id,gameId);
        db.prepare("UPDATE social_chat_reports SET status='hidden' WHERE message_id=? AND game=? AND kind='game' AND status='open'").run(row.message_id,gameId);
      }else db.prepare('UPDATE social_chat_reports SET status=? WHERE id=?').run(status,row.id);
      return pubReport({...row,status});
    });
  }

  return {
    pruneExpired,
    async handle(req){
      const u=me(req);playerCode(u.id);
      if(is(req,'GET','game/:')||is(req,'POST','game/:')){
        const id=req.parts[1];
        if(!isId(id))throw new HttpError(404,'No public game');
        if(req.method==='GET'){
          const game=await publicGame(deps,id);
          return ok({messages:history('game',id,u.id),canSend:true,canModerate:game.ownerId===u.id,title:game.title});
        }
        const body=await req.body();exact(body,['text']);const content=text(body.text,500,'Message');
        await publicGame(deps,id); // verify current listed publication after reading the body
        const row=insert('game',id,id,u,null,content);
        // A committed message is not retried if ancillary activity recording fails.
        try{deps.recordActivity(id,u.id,'chat');}catch(error){console.error('Public chat activity could not be recorded');}
        return ok({message:pubMessage(row,u.id)},201);
      }
      if(is(req,'GET','private'))return ok({conversations:conversations(u.id)});
      if(is(req,'GET','private/:')||is(req,'POST','private/:')){
        const peer=playerCode(req.parts[1]);
        if(req.method==='GET'){
          // Opt-in rows never substitute for an actual player profile.
          const optedIn=ensurePrivate(u.id,peer,false,true);
          const profile=optedIn?await findProfile(peer):null;
          const canSend=ensurePrivate(u.id,peer,false,profile?.id===peer);
          return ok({messages:history('private',pairKey(u.id,peer),u.id),canSend});
        }
        const body=await req.body();exact(body,['text']);const content=text(body.text,500,'Message');
        ensurePrivate(u.id,peer,true,true);
        const profile=await findProfile(peer);ensurePrivate(u.id,peer,true,profile?.id===peer);
        const row=insert('private',pairKey(u.id,peer),null,u,peer,content);
        return ok({message:pubMessage(row,u.id)},201);
      }
      if(is(req,'GET','reports'))return ok({reports:(ownReports.all(u.id,Date.now()-REPORT_TTL) as ReportRow[]).map(pubReport)});
      if(is(req,'POST','report/:')){
        const id=messageId(req.parts[1]),body=await req.body();exact(body,['reason']);
        if(typeof body.reason!=='string'||!REASONS.includes(body.reason as Reason))throw new HttpError(400,'Choose a report reason');
        const row=recentMessage(id);
        if(row.sender===u.id)throw new HttpError(404,'No such message');
        if(row.kind==='private'){
          // Recipient may report even after blocking, without exposing content or
          // confirming any private message to an outsider who guesses an id.
          if(row.recipient!==u.id)throw new HttpError(404,'No such message');
        }else{
          if(!row.game)throw new HttpError(404,'No such message');
          await publicGame(deps,row.game);
        }
        return ok({report:addReport(row,u.id,body.reason as Reason)},201);
      }
      if(is(req,'GET','moderation/:')||is(req,'POST','moderation/:/:' )){
        const id=req.parts[1];
        if(!isId(id))throw new HttpError(404,'No such game');
        if(req.method==='GET'){await ownedGame(deps,id,u.id);return ok({reports:moderation(id)});}
        const reportId=messageId(req.parts[2]),body=await req.body();exact(body,['action']);
        if(body.action!=='hide'&&body.action!=='dismiss')throw new HttpError(400,'Invalid moderation action');
        await ownedGame(deps,id,u.id); // owner can resolve old public reports after unpublishing
        return ok({report:moderate(id,reportId,body.action)});
      }
      return missing();
    },
  };
}
