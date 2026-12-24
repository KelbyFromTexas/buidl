import { randomUUID } from 'node:crypto';
import { HttpError } from '../errors.ts';
import type { SocialDeps,SocialService } from './contracts.ts';
import { boundedId,is,me,missing,ok,publicGame,text } from './util.ts';

const DAY=86400000, WEEK=7*DAY, MONDAY=Date.UTC(1970,0,5), HISTORY_PAGE=25;
const THEMES=[
  ['One more step','Build a small world where moving changes what you can do.'],
  ['Borrowed time','Make time a meaningful resource, not just a clock.'],
  ['A world within','Explore a surprisingly deep space inside a familiar place.'],
  ['Together apart','Design an objective that benefits from different roles.'],
  ['The quiet signal','Use light, pattern or movement to guide discovery.'],
  ['Rules reversed','Change one familiar gameplay rule and explore the consequences.'],
  ['Tiny expedition','Create a memorable journey with a compact playable map.'],
  ['Second chances','Make recovering from a mistake an interesting choice.'],
] as const;
export function weeklyJam(now:number){
  const index=Math.floor((now-MONDAY)/WEEK),start=MONDAY+index*WEEK;
  const theme=THEMES[((index%THEMES.length)+THEMES.length)%THEMES.length]!;
  return {id:'jam-'+new Date(start).toISOString().slice(0,10),title:theme[0],description:theme[1],start,end:start+WEEK};
}
type Session={id:string;owner:string;game:string;title:string;description:string;start:number;end:number;capacity:number;cancelled:number;created:number};
type Submission={jam:string;user:string;game:string;created:number};
const fail=(status:number,message:string):never=>{throw new HttpError(status,message);};

export function createEvents(deps:SocialDeps, clock:()=>number=Date.now):SocialService{
  const {db}=deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_jams(id TEXT PRIMARY KEY,title TEXT NOT NULL,description TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS social_jam_members(jam TEXT NOT NULL,user TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(jam,user));
    CREATE TABLE IF NOT EXISTS social_jam_submissions(jam TEXT NOT NULL,user TEXT NOT NULL,game TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(jam,user),UNIQUE(jam,game));
    CREATE TABLE IF NOT EXISTS social_sessions(id TEXT PRIMARY KEY,owner TEXT NOT NULL,game TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,start INTEGER NOT NULL,end INTEGER NOT NULL,capacity INTEGER NOT NULL,cancelled INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS social_sessions_time ON social_sessions(end,start);
    CREATE INDEX IF NOT EXISTS social_sessions_owner ON social_sessions(owner,created);
    CREATE TABLE IF NOT EXISTS social_session_members(session TEXT NOT NULL,user TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(session,user));
    CREATE INDEX IF NOT EXISTS social_session_members_user ON social_session_members(user,session);
  `);
  const jam=(now:number)=>{
    const j=weeklyJam(now);
    db.prepare('INSERT OR IGNORE INTO social_jams VALUES(?,?,?,?,?)').run(j.id,j.title,j.description,j.start,j.end);
    return db.prepare('SELECT * FROM social_jams WHERE id=?').get(j.id) as typeof j;
  };
  const session=(id:string)=>db.prepare('SELECT * FROM social_sessions WHERE id=?').get(id) as Session|undefined;
  const count=(sql:string,...params:string[])=>Number((db.prepare(sql).get(...params) as {n:number}).n);
  const gameCard=(g:Awaited<ReturnType<SocialDeps['getGame']>>)=>g&&g.live!==null&&!g.unlisted?{id:g.id,title:g.title,href:g.slug?'/play/'+encodeURIComponent(g.slug):'/p/'+encodeURIComponent(g.id),inviteOnly:g.hosting?.access==='invite'}:null;
  const atomic=<T>(action:()=>T):T=>{db.exec('BEGIN IMMEDIATE');try{const result=action();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}};
  const joinJam=(id:string,user:string,now:number)=>{
    if(id!==jam(now).id)fail(409,'This weekly jam is closed');
    if(count('SELECT count(*) n FROM social_jam_members WHERE jam=? AND user=?',id,user))return;
    if(count('SELECT count(*) n FROM social_jam_members WHERE jam=?',id)>=500)fail(409,'This jam is full');
    db.prepare('INSERT INTO social_jam_members VALUES(?,?,?)').run(id,user,now);
  };
  const showSession=async(s:Session,now:number,viewer?:string)=>{
    if(viewer&&viewer!==s.owner&&deps.blocked(viewer,s.owner))return null;
    const g=await deps.getGame(s.game),card=gameCard(g);
    const latest=session(s.id);if(!latest)return null;s=latest;
    // A former public event is still visible to its host and RSVP holders so
    // they can see what happened, withdraw, or cancel. Never expose an
    // unlisted/removed game's title, ID or link in the event projection.
    if(viewer&&viewer!==s.owner&&deps.blocked(viewer,s.owner))return null;
    const owned=viewer===s.owner;
    const joined=!!viewer&&!!count('SELECT count(*) n FROM social_session_members WHERE session=? AND user=?',s.id,viewer);
    const publicCard=card&&g?.ownerId===s.owner?card:null;
    const unavailableReason=s.cancelled?'The host cancelled this event.':s.end<=now?'This event has ended.':!publicCard?'The event game is no longer publicly listed.':publicCard.inviteOnly?'The game now uses private rooms only; public sessions are unavailable.':null;
    if(unavailableReason&&!owned&&!joined)return null;
    return {id:s.id,title:s.title,description:s.description,start:s.start,end:s.end,capacity:s.capacity,game:publicCard,owned,cancelled:!!s.cancelled,ended:s.end<=now,available:unavailableReason===null,unavailableReason,rsvps:count('SELECT count(*) n FROM social_session_members WHERE session=?',s.id),joined};
  };
  return {async handle(req){
    const now=clock(),viewer=req.user?.id;
    if(is(req,'GET','')){
      const current=jam(now), past=jam(now-WEEK);
      const jams=await Promise.all([current,past].map(async j=>{
        const entries=db.prepare('SELECT * FROM social_jam_submissions WHERE jam=? ORDER BY created LIMIT 200').all(j.id) as unknown as Submission[];
        const submissions=(await Promise.all(entries.map(async e=>{
          if(viewer&&viewer!==e.user&&deps.blocked(viewer,e.user))return null;
          const g=await deps.getGame(e.game);
          return g?.ownerId===e.user?gameCard(g):null;
        }))).filter(Boolean);
        return {...j,open:j.start<=now&&now<j.end,joined:!!viewer&&!!count('SELECT count(*) n FROM social_jam_members WHERE jam=? AND user=?',j.id,viewer),mySubmission:viewer?(db.prepare('SELECT game FROM social_jam_submissions WHERE jam=? AND user=?').get(j.id,viewer) as {game:string}|undefined)?.game:null,members:count('SELECT count(*) n FROM social_jam_members WHERE jam=?',j.id),submissions};
      }));
      // Active sessions have their own bounded result set. Cancelled and ended
      // rows never consume the active limit or hide a host's upcoming controls.
      const rows=db.prepare('SELECT * FROM social_sessions WHERE end>? AND cancelled=0 ORDER BY start,id LIMIT 200').all(now) as unknown as Session[];
      const shown=(await Promise.all(rows.map(s=>showSession(s,now,viewer)))).flatMap(s=>s?[s]:[]);
      const sessions=shown.sort((a,b)=>Number(b.available)-Number(a.available)||a.start-b.start||a.id.localeCompare(b.id));
      const rawOffset=req.query.get('historyOffset')??'0';
      if(!/^\d{1,5}$/.test(rawOffset)||Number(rawOffset)>10_000)fail(400,'Invalid history offset');
      const historyOffset=Number(rawOffset);
      // Only an authenticated owner or attendee can see history. Filtered
      // blocked or unavailable entries cannot deliver private game metadata.
      const pastRows=viewer?db.prepare('WITH mine AS (SELECT id FROM social_sessions WHERE owner=? UNION SELECT session AS id FROM social_session_members WHERE user=?) SELECT s.* FROM mine JOIN social_sessions s ON s.id=mine.id WHERE s.end>? AND (s.cancelled=1 OR s.end<=?) ORDER BY s.start DESC,s.id LIMIT ? OFFSET ?').all(viewer,viewer,now-90*DAY,now,HISTORY_PAGE+1,historyOffset) as unknown as Session[]:[];
      const history=(await Promise.all(pastRows.slice(0,HISTORY_PAGE).map(s=>showSession(s,now,viewer)))).filter(Boolean);
      const historyNextOffset=pastRows.length>HISTORY_PAGE&&historyOffset+HISTORY_PAGE<=10_000?historyOffset+HISTORY_PAGE:null;
      const games=viewer?(await deps.listGames()).filter(g=>g.ownerId===viewer).map(gameCard).filter(Boolean).slice(0,200):[];
      return ok({now,jams,sessions,history,historyNextOffset,games});
    }
    if(is(req,'POST','jams/:/join')){
      const user=me(req).id,id=boundedId(req.parts[1]);atomic(()=>joinJam(id,user,clock()));return ok();
    }
    if(is(req,'POST','jams/:/leave')){
      const user=me(req).id,id=boundedId(req.parts[1]);
      atomic(()=>{if(id!==jam(clock()).id)fail(409,'This weekly jam is closed');db.prepare('DELETE FROM social_jam_submissions WHERE jam=? AND user=?').run(id,user);db.prepare('DELETE FROM social_jam_members WHERE jam=? AND user=?').run(id,user);});return ok();
    }
    if(is(req,'POST','jams/:/submit')){
      const user=me(req).id,id=boundedId(req.parts[1]),body=await req.body(),game=boundedId(body.game,'Game');
      const g=await publicGame(deps,game);if(g.ownerId!==user)fail(403,'Only the game owner can submit it');
      atomic(()=>{const at=clock();if(id!==jam(at).id)fail(409,'This weekly jam is closed');
        if(!count('SELECT count(*) n FROM social_jam_members WHERE jam=? AND user=?',id,user))fail(409,'Join the jam before submitting');
        if(!count('SELECT count(*) n FROM social_jam_submissions WHERE jam=? AND user=?',id,user)&&count('SELECT count(*) n FROM social_jam_submissions WHERE jam=?',id)>=200)fail(409,'Submission limit reached');
        if(count('SELECT count(*) n FROM social_jam_submissions WHERE jam=? AND game=? AND user<>?',id,game,user))fail(409,'Game already submitted');
        db.prepare('INSERT INTO social_jam_submissions VALUES(?,?,?,?) ON CONFLICT(jam,user) DO UPDATE SET game=excluded.game,created=excluded.created').run(id,user,game,at);
      });return ok();
    }
    if(is(req,'POST','sessions')){
      const user=me(req).id,body=await req.body(),game=boundedId(body.game,'Game');
      const g=await publicGame(deps,game);if(g.ownerId!==user)fail(403,'Only the game owner can host a session');
      if(g.hosting?.access==='invite')fail(400,'Public events require open game hosting');
      const title=text(body.title,100,'Event title'),description=text(body.description??'',500,'Description',0);
      const start=body.start,end=body.end,capacity=body.capacity;
      if(typeof start!=='number'||typeof end!=='number'||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||typeof capacity!=='number'||!Number.isInteger(capacity)||capacity<2||capacity>32)fail(400,'Invalid time or RSVP capacity');
      const id=randomUUID();
      atomic(()=>{const at=clock();
        if((start as number)<at+60_000||(start as number)>at+30*DAY||(end as number)-(start as number)<15*60_000||(end as number)-(start as number)>8*60*60_000)fail(400,'Schedule 1 minute to 30 days ahead, for 15 minutes to 8 hours');
        if(count('SELECT count(*) n FROM social_sessions WHERE end>? AND cancelled=0',String(at))>=200||count('SELECT count(*) n FROM social_sessions WHERE owner=? AND end>? AND cancelled=0',user,String(at))>=5)fail(409,'Active event limit reached');
        if(count('SELECT count(*) n FROM social_sessions WHERE created>?',String(at-DAY))>=1000||count('SELECT count(*) n FROM social_sessions WHERE owner=? AND created>?',user,String(at-DAY))>=10)fail(429,'Daily event creation limit reached');
        // Bound historic session rows; cancellations and RSVPs persist for 90 days.
        db.prepare('DELETE FROM social_session_members WHERE session IN (SELECT id FROM social_sessions WHERE end<?)').run(at-90*DAY);
        db.prepare('DELETE FROM social_sessions WHERE end<?').run(at-90*DAY);
        db.prepare('INSERT INTO social_sessions VALUES(?,?,?,?,?,?,?,?,0,?)').run(id,user,game,title,description,start as number,end as number,capacity as number,at);
      });return ok({id},201);
    }
    if(is(req,'POST','sessions/:/cancel')){
      const user=me(req).id,id=boundedId(req.parts[1]),s=session(id);
      if(!s||s.owner!==user)missing();
      db.prepare('UPDATE social_sessions SET cancelled=1 WHERE id=? AND owner=?').run(id,user);return ok();
    }
    if(is(req,'POST','sessions/:/leave')){
      const user=me(req).id,id=boundedId(req.parts[1]);
      db.prepare('DELETE FROM social_session_members WHERE session=? AND user=?').run(id,user);return ok();
    }
    if(is(req,'POST','sessions/:/rsvp')){
      const user=me(req).id,id=boundedId(req.parts[1]),s=session(id);
      if(!s||deps.blocked(user,s.owner))return missing();
      const g=await publicGame(deps,s.game);
      if(g.ownerId!==s.owner||g.hosting?.access==='invite')return missing();
      atomic(()=>{const latest=session(id);
        if(!latest||latest.cancelled||latest.end<=clock()||deps.blocked(user,latest.owner))fail(409,'This event is unavailable');
        if(count('SELECT count(*) n FROM social_session_members WHERE session=? AND user=?',id,user))return;
        if(count('SELECT count(*) n FROM social_session_members WHERE session=?',id)>=latest!.capacity)fail(409,'RSVP capacity reached');
        db.prepare('INSERT INTO social_session_members VALUES(?,?,?)').run(id,user,clock());
        deps.recordActivity(s.game,user,'rsvp');
      });return ok();
    }
    return missing();
  }};
}
