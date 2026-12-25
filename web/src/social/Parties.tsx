import { useEffect, useRef, useState } from 'react';
import { api, socialRequest } from '../api.ts';
import { auth, requireUser } from '../auth.ts';
import { Link } from '../router.tsx';
import './parties.css';

type Member={id:string;name:string};
type State={party:null|{id:string;leader:string;members:Member[];memberCount:number;capacity:number;blocked:boolean;destination:null|{gameId:string;title:string;release:number;available:boolean}};invites:{id:string;leaderName:string;expires:number}[];refresh?:boolean};
type Game={id:string;title:string;maxPlayers:number};
export function SocialParties(){
  const {user,session,restoring}=auth.use();
  const [state,setState]=useState<State|null>(null), [games,setGames]=useState<Game[]>([]), [friends,setFriends]=useState<Member[]>([]);
  const [target,setTarget]=useState(''),[gameId,setGameId]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const generation=useRef(0), busyRef=useRef(false);
  useEffect(()=>{
    ++generation.current; busyRef.current=false;setBusy(false);setState(null);setGames([]);setFriends([]);setTarget('');setGameId('');setError('');
    if(!user||restoring)return;
    let active=true, loading=false;
    const refresh=async()=>{
      if(!active||loading||busyRef.current)return;
      loading=true; const my=generation.current;
      try {
        const next=await socialRequest<State>('parties');
        if(!active||my!==generation.current||busyRef.current)return;
        setState(next);
        if(next.party?.leader===user.id){
          const list=await socialRequest<{games:Game[]}>('parties/games');
          if(active&&my===generation.current&&!busyRef.current)setGames(list.games);
        }
      } catch(e){if(active&&my===generation.current&&!busyRef.current)setError((e as Error).message);}
      finally{loading=false;}
    };
    void refresh(); void api.me().then(v=>{if(active)setFriends(v.friends);},()=>{});
    const timer=setInterval(()=>{if(!document.hidden)void refresh();},7000);
    return ()=>{active=false;clearInterval(timer);++generation.current;};
  },[user?.id,session,restoring]);
  const act=async(action:string,body:Record<string,unknown>={})=>{
    if(busyRef.current)return;
    const my=++generation.current;
    // Mark previous refreshes stale, then let current effect resume polling using the
    // current account identity after this action. Session generation is separate below.
    const sessionId=auth.get().session, userId=auth.get().user?.id;
    const current=()=>my===generation.current&&auth.get().session===sessionId&&auth.get().user?.id===userId;
    busyRef.current=true;setBusy(true);setError('');
    try {
      if(action==='follow'){
        const result=await socialRequest<{path:string}>('parties/follow',{},'POST');
        if(current()&&/^\/p\/[A-Za-z0-9_%\-]+\?room=[a-f0-9]{12}&release=[1-9][0-9]{0,8}$/.test(result.path))location.assign(result.path);
        else if(current())throw new Error('Destination unavailable');
      } else {
        const next=await socialRequest<State>('parties/'+action,body,'POST');
        if(!current())return;
        setState(next);
        if(next.party?.leader===userId){ const list=await socialRequest<{games:Game[]}>('parties/games');if(current())setGames(list.games); }
        if(action==='invite'&&current())setTarget('');
      }
    }catch(e){if(current())setError((e as Error).message);}
    finally{if(current()){busyRef.current=false;setBusy(false);}}
  };
  const p=state?.party,leader=p?.leader===user?.id;
  return <main className="party-page">
    <header className="party-header"><p className="party-eyebrow">SOCIAL · PLAY TOGETHER</p><h1>Parties</h1><p>Keep your crew together as you explore published worlds. Your party persists when you leave a game or reload.</p></header>
    {!user&&!restoring?<section className="party-card"><h2>Bring your crew</h2><p>Sign in to start a private party or accept an invitation.</p><button className="primary" onClick={()=>void requireUser().catch(()=>{})}>Sign in</button></section>:restoring||!state?<p role="status">Loading your party…</p>:<>
      <div className="party-grid">
        <section className="party-card"><h2>{p?'Your party':'Start a party'}</h2>
          {!p?<><p>Invite up to seven other players, select a world, and each member can choose to follow.</p><button className="primary" onClick={()=>void act('create')} disabled={busy}>Create party</button></>:<>
            <p className="party-meta">{p.memberCount} / {p.capacity} members · Private</p>
            <ul className="party-roster">{p.members.map(m=><li key={m.id}><div><strong>{m.name}</strong><small>{m.id===user?.id?'You':''}{m.id===p.leader?(m.id===user?.id?' · Leader':'Leader'):''}</small></div>{leader&&m.id!==user?.id&&<div className="party-actions"><button disabled={busy} onClick={()=>void act('transfer',{userId:m.id})}>Make leader</button><button disabled={busy} onClick={()=>void act('kick',{userId:m.id})}>Remove</button></div>}</li>)}</ul>
            {p.blocked&&<div className="party-warning" role="status">A block prevents party travel. Resolve the conflict or leave.{leader&&<button disabled={busy} onClick={()=>void act('remove-blocked')}>Remove members blocked with you</button>}</div>}
            {leader&&<form className="party-form" onSubmit={e=>{e.preventDefault();void act('invite',{userId:target.trim()});}}><label htmlFor="party-target">Invite by player ID</label><input id="party-target" list="party-friends" maxLength={128} value={target} onChange={e=>setTarget(e.target.value)} placeholder="Choose a friend or enter player ID" /><datalist id="party-friends">{friends.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</datalist><button className="primary" disabled={busy||!target.trim()}>Send invitation</button><small>Only players who allow invitations can receive them.</small></form>}
            <button className="party-leave" disabled={busy} onClick={()=>void act('leave')}>Leave party</button>
          </>}
        </section>
        <section className="party-card"><h2>Destination</h2>
          {p?.destination?<><p className="party-destination">{p.destination.title}</p><p className="party-meta">Release {p.destination.release} · Private room</p>{!p.destination.available?<p role="status">This destination changed. Ask the leader to choose again.</p>:<button className="primary" disabled={busy||p.blocked} onClick={()=>void act('follow')}>Follow party into game</button>}</>:<p>{p?'The leader has not selected a world yet.':'Create or join a party to choose a world.'}</p>}
          {p&&leader&&<form className="party-form" onSubmit={e=>{e.preventDefault();void act('destination',{gameId});}}><label htmlFor="party-world">Choose a published world</label><select id="party-world" value={gameId} onChange={e=>setGameId(e.target.value)}><option value="">Select world…</option>{games.map(g=><option key={g.id} value={g.id}>{g.title} (up to {g.maxPlayers})</option>)}</select><button disabled={busy||!gameId||p.blocked}>Set new private destination</button></form>}
          <small>Following requires normal game access, including any token requirements. Rooms are not reserved; live room capacity still applies. Selecting a new destination does not move anyone automatically.</small>
        </section>
      </div>
      <section className="party-card party-invitations"><h2>Invitations</h2><p className="party-meta">Turning off contact in your profile cancels pending invitations.</p>{state.invites.length===0?<p>No pending invitations.</p>:state.invites.map(i=><article key={i.id}><div><strong>{i.leaderName} invited you</strong><small>Expires {new Date(i.expires).toLocaleString()}</small></div><div className="party-actions"><button className="primary" disabled={busy||!!p} onClick={()=>void act('accept',{inviteId:i.id})}>Accept</button><button disabled={busy} onClick={()=>void act('decline',{inviteId:i.id})}>Decline</button></div></article>)}</section>
    </>}
    {error&&<p role="alert" className="party-warning">{error}</p>}
    <footer><Link href="/games">Explore games</Link></footer>
  </main>;
}
