import { useEffect,useRef,useState,type FormEvent } from 'react';
import { socialRequest } from '../api.ts';
import { auth } from '../auth.ts';
import { Link } from '../router.tsx';
import './events.css';

type GameCard={id:string;title:string;href:string;inviteOnly:boolean};
type Jam={id:string;title:string;description:string;start:number;end:number;open:boolean;joined:boolean;members:number;mySubmission:string|null;submissions:GameCard[]};
type Session={id:string;title:string;description:string;start:number;end:number;capacity:number;cancelled:boolean;ended:boolean;available:boolean;unavailableReason:string|null;owned:boolean;rsvps:number;joined:boolean;game:GameCard|null};
type Calendar={now:number;jams:Jam[];sessions:Session[];history:Session[];historyNextOffset:number|null;games:GameCard[]};
const when=(n:number)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'}).format(n)+' UTC';
const localInput=(n:number)=>{const d=new Date(n);return new Date(n-d.getTimezoneOffset()*60_000).toISOString().slice(0,16);};
const range=(a:number,b:number)=>when(a)+' → '+when(b);

export function SocialEvents(){
  const {user,restoring}=auth.use();
  const [calendar,setCalendar]=useState<Calendar|null>(null);
  const [historyOffset,setHistoryOffset]=useState(0);
  const [issue,setIssue]=useState(''),[busy,setBusy]=useState(false);
  const [entry,setEntry]=useState('');
  const [game,setGame]=useState(''),[title,setTitle]=useState(''),[description,setDescription]=useState('');
  const [start,setStart]=useState(()=>localInput(Date.now()+3600_000)),[duration,setDuration]=useState(60),[capacity,setCapacity]=useState(8);
  const req=useRef(0),lock=useRef(false);
  const refresh=async()=>{
    const n=++req.current;
    try{const result=await socialRequest<Calendar>('events?'+new URLSearchParams({historyOffset:String(historyOffset)}));if(n===req.current){setCalendar(result);setIssue('');}}
    catch(e){if(n===req.current)setIssue(e instanceof Error?e.message:String(e));}
  };
  useEffect(()=>{setHistoryOffset(0);},[user?.id]);
  useEffect(()=>{setCalendar(null);if(!restoring)void refresh();const timer=window.setInterval(()=>{if(!document.hidden&&!restoring&&!lock.current)void refresh();},30_000);return()=>{clearInterval(timer);req.current++;};},[user?.id,restoring,historyOffset]);
  const act=async(path:string,body:Record<string,unknown>={},clear?:()=>void)=>{
    if(lock.current)return;lock.current=true;setBusy(true);setIssue('');
    try{await socialRequest(path,body,'POST');clear?.();await refresh();}
    catch(e){setIssue(e instanceof Error?e.message:String(e));}
    finally{lock.current=false;setBusy(false);}
  };
  const host=(e:FormEvent)=>{e.preventDefault();const from=new Date(start).getTime();if(!Number.isFinite(from)){setIssue('Choose a valid start time.');return;}void act('events/sessions',{game,title,description,start:from,end:from+duration*60_000,capacity},()=>{setTitle('');setDescription('');});};
  const sessionCard=(s:Session,now:number)=><article className="event-card" key={s.id}><div className="event-label">{s.cancelled?'CANCELLED':s.ended?'ENDED':!s.available?'UNAVAILABLE':s.start<=now?'IN PROGRESS':'UPCOMING'}</div><h3>{s.title}</h3><p>{s.description}</p><p className="event-muted">{range(s.start,s.end)}</p><p>{s.rsvps} / {s.capacity} RSVPs</p>
      {s.available&&s.game?<Link href={s.game.href}>Play {s.game.title}</Link>:<p className="event-muted" role="status">{s.unavailableReason||'Game unavailable.'}</p>}
      <div className="event-actions">{user&&(s.joined?<button disabled={busy} onClick={()=>void act('events/sessions/'+s.id+'/leave')}>Withdraw RSVP</button>:!s.ended&&!s.cancelled&&<button disabled={busy||!s.available||s.rsvps>=s.capacity} onClick={()=>void act('events/sessions/'+s.id+'/rsvp')}>RSVP</button>)}
      {s.owned&&!s.cancelled&&!s.ended&&<button disabled={busy} onClick={()=>{if(window.confirm('Cancel this public event?'))void act('events/sessions/'+s.id+'/cancel');}}>Cancel event</button>}</div>
    </article>;
  return <main className="social-events">
    <header className="event-hero"><p className="event-kicker">CREATE · PLAY · CONNECT</p><h1>Community events</h1><p>Build something together every week or schedule a multiplayer session with other players.</p><p className="event-muted">All event times are shown in UTC. RSVPs are intentions, not reserved seats or attendance.</p></header>
    {issue&&<p className="event-error" role="alert">{issue}</p>}
    {!calendar&&<p role="status">Loading event calendar…</p>}
    {!restoring&&!user&&<p className="event-note">Sign in from the site navigation to join a jam, submit your own published game or RSVP.</p>}
    {calendar&&<>
      <section aria-labelledby="jam-heading"><h2 id="jam-heading">Weekly game jam</h2><div className="event-grid">
        {calendar.jams.map(j=><article className="event-card" key={j.id}>
          <div className="event-label">{j.open?'OPEN FOR SUBMISSIONS':'LAST WEEK · CLOSED'}</div><h3>{j.title}</h3><p>{j.description}</p><p className="event-muted">{range(j.start,j.end)}</p><p>{j.members} signed up · {j.submissions.length} public submissions</p>
          {j.open&&user&&<div className="event-actions">
            {j.joined?<button disabled={busy} onClick={()=>{if(window.confirm('Leave this jam? Your submission will also be removed.'))void act('events/jams/'+j.id+'/leave');}}>Leave jam</button>:<button disabled={busy} onClick={()=>void act('events/jams/'+j.id+'/join')}>Join jam</button>}
            {j.joined&&<form onSubmit={e=>{e.preventDefault();void act('events/jams/'+j.id+'/submit',{game:entry});}}>
              <label>Submit or replace an entry<select value={entry} onChange={e=>setEntry(e.target.value)} required><option value="">Choose your listed published game</option>{calendar.games.map(g=><option key={g.id} value={g.id}>{g.title}</option>)}</select></label>
              <button disabled={busy||!entry}>{j.mySubmission?'Replace entry':'Submit game'}</button>
            </form>}
          </div>}
          <h4>Public submissions</h4>{j.submissions.length?<ul>{j.submissions.map(g=><li key={g.id}><Link href={g.href}>{g.title}</Link></li>)}</ul>:<p className="event-muted">No public entries yet.</p>}
        </article>)}
      </div><p className="event-muted">One entry per creator each week. Games must already be published and listed. No prizes, rankings or fees.</p></section>
      <section aria-labelledby="session-heading"><h2 id="session-heading">Multiplayer sessions</h2><p className="event-muted">Meet at the scheduled time using the normal game page. Events do not override access settings or guarantee that everyone joins the same room.</p>
      <div className="event-grid">{calendar.sessions.map(s=>sessionCard(s,calendar.now))}</div>{!calendar.sessions.length&&<p className="event-note">No upcoming public sessions yet.</p>}
      </section>
      {user&&((calendar.history?.length??0)>0||historyOffset>0||calendar.historyNextOffset!=null)&&<section aria-labelledby="history-heading"><h2 id="history-heading">Your cancelled and past sessions</h2><p className="event-muted">Only events you hosted or RSVP’d to. Cancelled sessions and sessions that ended in the past 90 days appear here. Upcoming sessions remain above.</p>
        <div className="event-grid">{(calendar.history??[]).map(s=>sessionCard(s,calendar.now))}</div>
        {!(calendar.history?.length??0)&&<p className="event-muted">No visible sessions on this page.</p>}
        <div className="event-actions"><button disabled={busy||historyOffset===0} onClick={()=>setHistoryOffset(n=>Math.max(0,n-25))}>Previous history</button><button disabled={busy||calendar.historyNextOffset==null} onClick={()=>setHistoryOffset(calendar.historyNextOffset??historyOffset)}>More history</button></div>
      </section>}
      {user&&<section aria-labelledby="host-heading" className="event-card event-host"><h2 id="host-heading">Host a multiplayer session</h2><p>Choose one of your published, listed games that allow public rooms. RSVP capacity is separate from room capacity.</p>
        <form onSubmit={host}><label>Game<select value={game} onChange={e=>setGame(e.target.value)} required><option value="">Choose game</option>{calendar.games.filter(g=>!g.inviteOnly).map(g=><option key={g.id} value={g.id}>{g.title}</option>)}</select></label>
        <label>Event title<input required maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></label>
        <label>Description<textarea maxLength={500} value={description} onChange={e=>setDescription(e.target.value)} rows={3}/></label>
        <label>Start time (your local time)<input type="datetime-local" required value={start} onChange={e=>setStart(e.target.value)}/></label>
        <label>Duration (minutes)<input type="number" min={15} max={480} step={1} required value={duration} onChange={e=>setDuration(Number(e.target.value))}/></label>
        <label>RSVP capacity<input type="number" min={2} max={32} step={1} required value={capacity} onChange={e=>setCapacity(Number(e.target.value))}/></label>
        <button disabled={busy||!game||!title.trim()}>Schedule public event</button></form>
      </section>}
    </>}
  </main>;
}
