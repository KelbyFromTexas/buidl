import { useEffect, useRef, useState, type FormEvent } from 'react';
import { socialRequest } from '../api.ts';
import { auth, Cancelled, requireUser } from '../auth.ts';
import './creator-community.css';

type Status = 'open'|'planned'|'in-progress'|'released'|'declined';
const STATUS: Record<Status,string> = {open:'Open',planned:'Planned','in-progress':'In progress',released:'Released',declined:'Not planned'};
type Feedback = {id:string;name:string;text:string;at:number;votes:number;voted:boolean;canVote:boolean;status:Status};
type Announcement = {id:string;title:string;body:string;at:number};
type Community = {listed:boolean;remixAllowed:boolean;feedback:Feedback[];announcements:Announcement[];releases:{version:number;at?:number}[]};
const date = (at:number) => new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(at);

/** Public game-specific creator/player board. No direct messages or private-draft history. */
export function CreatorCommunity({gameId,owner}: {gameId:string;owner:boolean}) {
  const {user,session}=auth.use();
  const identity=`${gameId}:${session}:${user?.id??'anon'}`;
  const latest=useRef(identity); latest.current=identity;
  const serial=useRef(0);
  const [board,setBoard]=useState<{key:string;data:Community}|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState('');
  const [title,setTitle]=useState('');
  const [announcement,setAnnouncement]=useState('');
  const endpoint=`creator/${encodeURIComponent(gameId)}`;
  const data=board?.key===identity?board.data:null;
  async function load(key=latest.current) {
    const request=++serial.current;
    try {
      const result=await socialRequest<Community>(endpoint);
      if(latest.current===key && request===serial.current) {setBoard({key,data:result});setError('');}
    } catch(e) {
      if(latest.current===key && request===serial.current) setError(e instanceof Error?e.message:'Community unavailable');
    }
  }
  useEffect(()=>{
    setFeedback('');setTitle('');setAnnouncement('');setError('');setBusy(false);
    void load(identity);
    return ()=>{serial.current++;};
  },[identity]);

  async function act(path:string,body:unknown={},method='POST',done?:()=>void) {
    if (busy) return;
    const game=gameId, startingSession=session;
    setBusy(true);setError('');
    try {
      await requireUser();
      // Authentication may open a sign-in modal. Do not send the user's
      // pending action on another game or a replacement signed-in session.
      const now=auth.get();
      if (!latest.current.startsWith(game+':') || (user && now.session!==startingSession)) return;
      await socialRequest<unknown>(endpoint+path,body,method);
      if(latest.current.startsWith(game+':')){done?.();await load(latest.current);}
    } catch(e) {
      if (!(e instanceof Cancelled) && latest.current.startsWith(game+':')) setError(e instanceof Error? e.message:'Action failed');
    } finally { if(latest.current.startsWith(game+':')) setBusy(false); }
  }
  const pitch=(e:FormEvent)=>{e.preventDefault();if(feedback.trim())void act('/feedback',{text:feedback.trim()},'POST',()=>setFeedback(''));};
  const post=(e:FormEvent)=>{e.preventDefault();if(title.trim()&&announcement.trim())void act('/announcements',{title:title.trim(),body:announcement.trim()},'POST',()=>{setTitle('');setAnnouncement('');});};
  return <section className="creator-community" aria-label="Creator and player community">
    <header className="cc-head"><div><h3>Creator updates</h3><p>Feedback, roadmap and public releases.</p></div><button type="button" disabled={busy} onClick={()=>void load()}>Refresh</button></header>
    {error&&<p className="cc-error" role="alert">{error}</p>}
    {!data&&!error&&<p role="status">Loading community…</p>}
    {data&&<>
      {owner&&<div className="cc-box">
        <h4>Remix permission</h4>
        <p>{data.remixAllowed?'Other players may copy your published game into their own projects.':'Other players cannot remix your game. You can still copy your own project.'} Changes do not remove copies already made.</p>
        <label className="cc-toggle"><input type="checkbox" checked={data.remixAllowed} disabled={busy} onChange={e=>void act('/remix',{allowed:e.target.checked},'PUT')}/> Allow players to remix</label>
      </div>}
      {!data.listed?<p className="cc-box">Publish and list this game to open its player feedback board and public announcements.</p>:<>
        <div className="cc-box">
          <h4>Announcements</h4>
          {owner&&<form className="cc-form" onSubmit={post}>
            <label>Title<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={100} required/></label>
            <label>Public update<textarea rows={3} value={announcement} onChange={e=>setAnnouncement(e.target.value)} maxLength={1200} required/></label>
            <p className="cc-note">Only post information you want every player to see.</p>
            <button disabled={busy||!title.trim()||!announcement.trim()}>Post announcement</button>
          </form>}
          {data.announcements.length===0?<p>No announcements yet.</p>:<ul className="cc-list">{data.announcements.map(a=><li key={a.id}>
            <h5>{a.title}</h5><time dateTime={new Date(a.at).toISOString()}>{date(a.at)}</time><p className="cc-content">{a.body}</p>
            {owner&&<button type="button" disabled={busy} onClick={()=>{if(window.confirm('Remove this public announcement?'))void act('/announcements/'+a.id,{},'DELETE');}}>Remove</button>}
          </li>)}</ul>}
        </div>
        <div className="cc-box">
          <h4>Player feedback & roadmap</h4>
          <p>Vote once per suggestion. Status is set by the creator, not a guaranteed delivery date.</p>
          <form className="cc-form" onSubmit={pitch}>
            <label>Suggest an improvement<textarea rows={2} value={feedback} onChange={e=>setFeedback(e.target.value)} maxLength={500} required/></label>
            <button disabled={busy||!feedback.trim()}>Post feedback</button>
          </form>
          {data.feedback.length===0?<p>No feedback yet. Be the first.</p>:<ul className="cc-list">{data.feedback.map(f=><li key={f.id}>
            <div className="cc-feedback-row"><button type="button" aria-label={`Vote, ${f.votes} votes so far`} aria-pressed={f.voted} disabled={busy||f.voted||f.canVote===false||f.status==='released'} onClick={()=>void act('/feedback/'+f.id+'/vote')}>▲ {f.votes}</button><span className="cc-status" data-status={f.status}>{STATUS[f.status]}</span></div>
            <p className="cc-content">{f.text}</p><small>{f.name} · {date(f.at)}</small>
            {owner&&<label className="cc-status-edit">Roadmap status<select aria-label="Roadmap status" value={f.status} disabled={busy} onChange={e=>void act('/feedback/'+f.id+'/status',{status:e.target.value},'PUT')}>{Object.entries(STATUS).map(([k,label])=><option value={k} key={k}>{label}</option>)}</select></label>}
          </li>)}</ul>}
        </div>
        <div className="cc-box"><h4>Public release history</h4><p>Only versions that were actually listed for players. Private revisions are not included.</p>
          {data.releases.length===0?<p>No listed releases yet.</p>:<ol className="cc-list cc-releases">{data.releases.map((r,i)=><li key={r.version+':'+i}><b>Release v{r.version}</b>{i===0&&<span className="cc-status" data-status="released">Current</span>}<span>{r.at===undefined?'Original release date unavailable':date(r.at)}</span></li>)}</ol>}
        </div>
      </>}
    </>}
  </section>;
}
