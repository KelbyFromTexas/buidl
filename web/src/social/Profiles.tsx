import { useEffect, useRef, useState } from 'react';
import { socialRequest, type Avatar } from '../api.ts';
import { auth, requireUser } from '../auth.ts';
import { Link, navigate, useSearch } from '../router.tsx';
import { AvatarPreview, avatarHex } from '../profile/AvatarPreview.tsx';
import { ProfileAppearance } from '../profile/ProfileCustomization.tsx';
import type { ProfileAppearanceData } from '../../../sdk/profile-customization.ts';
import { ProfileAchievements } from '../profile/ProfileAchievements.tsx';
import { ProfileShowcase } from '../profile/ProfileShowcase.tsx';
import { ProfileTeams } from '../profile/ProfileTeams.tsx';
import './profiles.css';

type Privacy={public:boolean;discoverable:boolean;achievements:boolean;allowContact:boolean};
type Player={id:string;name:string;avatar:Avatar;contactable:boolean};
type Relation='none'|'incoming'|'outgoing'|'ally';
type Own={id:string;name:string;avatar:Avatar;privacy:Privacy;blocks:string[]};
type Detail=Player&{showAchievements:boolean;achievements:{gameId:string;gameTitle:string;items:{id:string;title:string;at:number}[]}[];relation:Relation};
type Relationship={player:Player;relation:Exclude<Relation,'none'>;at:number};
type Action='request'|'accept'|'decline'|'remove';
const defaultPrivacy:Privacy={public:false,discoverable:false,achievements:false,allowContact:false};
const msg=(e:unknown)=>e instanceof Error?e.message:String(e);
const playerLink=(id:string)=>'/players?code='+encodeURIComponent(id);
const lookup=(id:string)=>socialRequest<Detail>('profiles/player?code='+encodeURIComponent(id));

function PlayerMark({player}:{player:{name:string;avatar:Avatar}}){
  return <span className="sp-avatar" aria-hidden="true" style={{borderColor:avatarHex(player.avatar.color,0x547c8a)}}><AvatarPreview avatar={player.avatar}/></span>;
}
function PlayerCard({player}: {player:Player}){
  return <Link href={playerLink(player.id)} className="sp-player-card">
    <PlayerMark player={player}/>
    <div><strong>{player.name}</strong><small>{player.contactable?'Open to allies & invitations':'Public profile'}</small></div>
    <span aria-hidden="true">→</span>
  </Link>;
}
function RelationActions({relation,onAction,disabled}:{relation:Relation;onAction:(action:Action)=>void;disabled:boolean}){
  if(relation==='incoming')return <div className="sp-actions"><button className="primary" type="button" disabled={disabled} onClick={()=>onAction('accept')}>Accept ally request</button><button type="button" disabled={disabled} onClick={()=>onAction('decline')}>Decline</button></div>;
  if(relation==='outgoing')return <div className="sp-actions"><span className="sp-badge">Request pending</span><button type="button" disabled={disabled} onClick={()=>onAction('remove')}>Cancel request</button></div>;
  if(relation==='ally')return <div className="sp-actions"><span className="sp-badge">Mutual ally</span><button type="button" disabled={disabled} onClick={()=>onAction('remove')}>Remove ally</button></div>;
  return <button className="primary" type="button" disabled={disabled} onClick={()=>onAction('request')}>Request ally</button>;
}

/** Public directory and individual opt-in cards; authenticated users have a
 * separate settings panel. No private account/profile state crosses sessions. */
export function SocialProfiles(){
  const {user,session,restoring}=auth.use();
  // Remount on account change so prior-session directory results, selected
  // private data and notices are never painted during the next session.
  return <PlayerDirectory key={session+':'+(user?.id??'signed-out')+':'+restoring}/>;
}
function PlayerDirectory(){
  const {user,session,restoring}=auth.use();
  const [own,setOwn]=useState<Own|null>(null), [prefs,setPrefs]=useState<Privacy>(defaultPrivacy);
  const [players,setPlayers]=useState<Player[]>([]), [relationships,setRelationships]=useState<Relationship[]>([]);
  const [detail,setDetail]=useState<Detail|null>(null);
  const [appearance,setAppearance]=useState<{id:string;value:ProfileAppearanceData}|null>(null);
  const [search,setSearch]=useState(''), [searchTerm,setSearchTerm]=useState(''), [lookupCode,setLookupCode]=useState('');
  const [blockCode,setBlockCode]=useState('');
  const [notice,setNotice]=useState(''), [error,setError]=useState(''), [directoryError,setDirectoryError]=useState(''), [detailError,setDetailError]=useState('');
  const [busy,setBusy]=useState(false), [directoryLoading,setDirectoryLoading]=useState(true);
  const [change,setChange]=useState(0);
  const query=useSearch(), selected=new URLSearchParams(query).get('code')??'';
  const life=useRef(0);
  const current=(s:number,turn:number)=>auth.get().session===s&&life.current===turn;
  useEffect(()=>{document.title='Players · Pump Engine';},[]);
  useEffect(()=>{
    const turn=++life.current;
    setOwn(null);setPrefs(defaultPrivacy);setRelationships([]);setPlayers([]);setDetail(null);setNotice('');setError('');setBusy(false);
    if(!user||restoring)return;
    const uid=user.id;
    Promise.all([socialRequest<Own>('profiles/me'),socialRequest<{relationships:Relationship[]}>('profiles/allies')]).then(([m,list])=>{
      if(current(session,turn)&&auth.get().user?.id===uid){setOwn(m);setPrefs(m.privacy);setRelationships(list.relationships);}
    },e=>{if(current(session,turn))setError(msg(e));});
    return ()=>{if(life.current===turn)life.current++;};
  },[session,user?.id,restoring]);
  useEffect(()=>{
    let live=true;
    const turn=life.current;
    setDirectoryLoading(true);setDirectoryError('');
    socialRequest<{players:Player[]}>('profiles?search='+encodeURIComponent(searchTerm)).then(result=>{
      if(live&&current(session,turn)){setPlayers(result.players);setDirectoryLoading(false);}
    },e=>{if(live&&current(session,turn)){setDirectoryError(msg(e));setDirectoryLoading(false);}});
    return()=>{live=false;};
  },[session,user?.id,restoring,searchTerm,change]);
  useEffect(()=>{
    let live=true;
    const turn=life.current;
    setDetail(null);setAppearance(null);setDetailError('');
    if(!selected)return;
    if(selected.length>256){setDetailError('Invalid player code');return;}
    lookup(selected).then(result=>{
      if(!live||!current(session,turn))return;
      setDetail(result);
      // Fetch the public identity projection only after the guarded profile
      // request. Hidden games/teams/achievements must not generate child calls.
      void socialRequest<ProfileAppearanceData>('profiles/player/customization?code='+encodeURIComponent(result.id)).then(value=>{
        if(live&&current(session,turn))setAppearance({id:result.id,value});
      },()=>{if(live&&current(session,turn))setAppearance(null);});
    },e=>{if(live&&current(session,turn))setDetailError(msg(e));});
    return()=>{live=false;};
  },[session,user?.id,restoring,selected,change]);
  const dirty=own&&JSON.stringify(prefs)!==JSON.stringify(own.privacy);
  const enabled=!!own?.privacy.public&&!!own.privacy.allowContact;
  const setPref=(key:keyof Privacy,checked:boolean)=>{
    setNotice('');setPrefs(prev=>key==='public'&&!checked?{...defaultPrivacy}:{...prev,[key]:checked});
  };
  async function task(work:(valid:()=>boolean)=>Promise<string>){
    const turn=life.current,s=session;
    if(busy||!user)return;
    setBusy(true);setError('');setNotice('');
    const valid=()=>current(s,turn);
    try{const done=await work(valid);if(valid()){setNotice(done);setChange(v=>v+1);}}
    catch(e){if(valid())setError(msg(e));}
    finally{if(valid())setBusy(false);}
  }
  async function refreshRelationships(valid:()=>boolean){
    const result=await socialRequest<{relationships:Relationship[]}>('profiles/allies');
    if(valid())setRelationships(result.relationships);
  }
  function savePrefs(){void task(async valid=>{
    const result=await socialRequest<Own>('profiles/me',prefs,'PUT');
    if(valid()){setOwn(result);setPrefs(result.privacy);}
    await refreshRelationships(valid);
    return result.privacy.public?'Your public profile preferences are saved.':'Your public profile is private.';
  });}
  const act=(target:string,action:Action)=>void task(async valid=>{
    const result=await socialRequest<{relationships:Relationship[]}>('profiles/allies',{target,action});
    if(valid())setRelationships(result.relationships);
    return action==='request'?'Ally request sent. Acceptance is a separate step.':action==='accept'?'You are now mutual allies.':'Relationship removed.';
  });
  const block=(target:string,on:boolean)=>void task(async valid=>{
    const result=await socialRequest<{blocks:string[]}>('profiles/block',{target},on?'POST':'DELETE');
    if(valid()){setOwn(m=>m?{...m,blocks:result.blocks}:m);setBlockCode('');if(on)setDetail(d=>d?.id===target?null:d);}
    await refreshRelationships(valid);
    return on?'Player blocked. Ally connections with this code were removed.':'Block removed. Previous connections were not restored.';
  });
  const openCode=(value:string)=>{const trimmed=value.trim();if(trimmed)navigate(playerLink(trimmed),false,false);};
  async function copyOwn(){
    if(!own||!own.privacy.public)return;
    try{await navigator.clipboard.writeText(location.origin+playerLink(own.id));setNotice('Public profile link copied.');}
    catch{setNotice('Copy is unavailable. Select and share your public player code instead.');}
  }

  // A changed URL can render before its lookup effect runs. Never mount the
  // previous player's V2 cards on that render.
  const shownDetail=detail?.id===selected?detail:null;
  const shownAppearance=shownDetail&&appearance?.id===shownDetail.id?appearance.value:null;
  return <main className="sp-page sp-v2" aria-labelledby="sp-title">
    <header className="sp-hero">
      <div><p className="sp-kicker">Pump Engine · Community</p><h1 id="sp-title">Players.</h1><p>Meet the people making and playing worlds. Public identity and connections are yours to choose.</p><div className="sp-hero-actions"><Link className="button" href="/me">Your player profile →</Link><a className="button" href="#sp-discover">Discover players</a></div></div>
      <span className="sp-hero-seal">Private<br/>by default</span>
    </header>
    <div className="sp-layout">
      <div className="sp-main">
        {selected&&<section className="sp-panel sp-profile-feature" aria-labelledby="sp-detail">
          <div className="sp-heading"><h2 id="sp-detail">Player profile</h2><Link href="/players">Close profile</Link></div>
          {detailError?<p className="sp-error" role="alert">{detailError}</p>:!shownDetail?<p role="status">Opening public profile…</p>:<>
            <div className="sp-player-feature"><div className="sp-profile-portrait"><AvatarPreview avatar={shownDetail.avatar}/></div><div><p className="sp-kicker">Public player / Identity</p><h3>{shownDetail.name}</h3><p>Public player code <code>{shownDetail.id}</code></p></div><span className="sp-badge">Opted in</span></div>
            {user&&shownDetail.id!==user.id&&<div className="sp-interactions">
              {shownDetail.relation==='none'&&(!shownDetail.contactable||!enabled)?<p>Ally requests require both players to opt in to contact.</p>:
                <RelationActions relation={shownDetail.relation} disabled={busy||((shownDetail.relation==='none'||shownDetail.relation==='incoming')&&(!enabled||!shownDetail.contactable))} onAction={action=>act(shownDetail.id,action)}/>}
              {enabled&&shownDetail.contactable&&<Link href={'/chat?player='+encodeURIComponent(shownDetail.id)}>Send private message →</Link>}
              <button type="button" disabled={busy} onClick={()=>block(shownDetail.id,true)}>Block player</button>
              <p className="sp-note">Blocking prevents contact in either direction and removes mutual ally relationships.</p>
            </div>}
            <nav className="sp-profile-nav" aria-label="Public profile sections"><a href="#sp-public-identity">Identity</a>{shownAppearance?.showGames&&<a href="#sp-public-games">Games</a>}{shownDetail.showAchievements&&<a href="#sp-public-awards">Awards</a>}{shownAppearance?.showTeams&&<a href="#sp-public-teams">Teams</a>}</nav>
            <div className="sp-public-modules" key={session+':'+shownDetail.id}>
              <div id="sp-public-identity">{shownAppearance?<ProfileAppearance appearance={shownAppearance}/>:<p className="sp-note">Public appearance unavailable.</p>}</div>
              {shownAppearance?.showGames&&<div id="sp-public-games"><ProfileShowcase id={shownDetail.id} editable={false}/></div>}
              {shownDetail.showAchievements?<div id="sp-public-awards"><ProfileAchievements id={shownDetail.id} editable={false}/></div>:<p className="sp-empty">This player keeps their achievements private.</p>}
              {shownAppearance?.showTeams&&<div id="sp-public-teams"><ProfileTeams id={shownDetail.id} editable={false}/></div>}
            </div>
          </>}
        </section>}


        <section className="sp-panel" aria-labelledby="sp-discover">
          <div className="sp-heading"><div><p className="sp-kicker">Find your people</p><h2 id="sp-discover">Public player directory</h2></div><span className="sp-badge">Opt-in</span></div>
          <p>Search only players who chose to appear in the directory, or open a public profile using its exact player code.</p>
          <form className="sp-search" onSubmit={e=>{e.preventDefault();setSearchTerm(search.trim());}}>
            <label htmlFor="sp-search">Search by display name</label><div><input id="sp-search" type="search" maxLength={80} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Player name"/><button className="primary" type="submit">Search</button></div>
          </form>
          <form className="sp-search" onSubmit={e=>{e.preventDefault();openCode(lookupCode);}}>
            <label htmlFor="sp-code">Exact player code</label><div><input id="sp-code" maxLength={256} value={lookupCode} onChange={e=>setLookupCode(e.target.value)} placeholder="Paste public player code"/><button disabled={!lookupCode.trim()} type="submit">Open</button></div>
          </form>
          {directoryError?<p className="sp-error" role="alert">{directoryError}</p>:directoryLoading?<p role="status">Loading directory…</p>:players.length?
            <div className="sp-grid">{players.map(player=><PlayerCard key={player.id} player={player}/>)}</div>:
            <p className="sp-empty">No opted-in players match{searchTerm?' this search':' yet'}.</p>}
          <p className="sp-note">Up to 24 matching public profiles are shown at a time.</p>
        </section>


        {!!user&&<section className="sp-panel" aria-labelledby="sp-allies">
          <div className="sp-heading"><div><p className="sp-kicker">Mutual connection</p><h2 id="sp-allies">Allies and requests</h2></div><span className="sp-badge">{relationships.filter(r=>r.relation==='ally').length} allies</span></div>
          <p>Requests need deliberate acceptance. Legacy personal friends are separate and do not imply a mutual connection.</p>
          {relationships.length?relationships.map(r=><article className="sp-relation" key={r.player.id}>
            {r.player.name==='Private player'?<p>{r.player.name} <code>{r.player.id}</code></p>:<PlayerCard player={r.player}/>}
            <RelationActions relation={r.relation} disabled={busy||(r.relation==='incoming'&&(!enabled||!r.player.contactable))} onAction={action=>act(r.player.id,action)}/>
          </article>):<p className="sp-empty">No allies or pending requests.</p>}
        </section>}
      </div>

      <aside className="sp-side">
        <section className="sp-panel" aria-labelledby="sp-privacy">
          <p className="sp-kicker">Your identity</p><h2 id="sp-privacy">Profile privacy</h2>
          <p>Only your explicit choices make your public profile available. Public profiles can be viewed by signed-out visitors; blocked signed-in players cannot contact or look each other up.</p>
          {error&&<p className="sp-error" role="alert">{error}</p>}
          {notice&&<p className="sp-status" role="status">{notice}</p>}
          {!user?<button className="primary" type="button" disabled={restoring} onClick={()=>void requireUser().catch(e=>setError(msg(e)))}>Sign in to manage privacy</button>:!own?<p role="status">Loading your profile settings…</p>:<>
            <div className="sp-own"><PlayerMark player={own}/><div><strong>{own.name}</strong><small>{own.privacy.public?'Public profile enabled':'Private profile'}</small></div></div>
            <fieldset className="sp-settings" disabled={busy}>
              <legend>Visibility choices</legend>
              <label><input type="checkbox" checked={prefs.public} onChange={e=>setPref('public',e.target.checked)}/><span><strong>Enable public profile</strong><small>Your existing player code, display name and avatar can be viewed by exact code.</small></span></label>
              <label><input type="checkbox" disabled={!prefs.public} checked={prefs.discoverable} onChange={e=>setPref('discoverable',e.target.checked)}/><span><strong>Show in directory search</strong><small>Let people find your public profile by name.</small></span></label>
              <label><input type="checkbox" disabled={!prefs.public} checked={prefs.achievements} onChange={e=>setPref('achievements',e.target.checked)}/><span><strong>Share public game achievements</strong><small>Only achievements from currently published, listed games. Private and unlisted worlds stay hidden.</small></span></label>
              <label><input type="checkbox" disabled={!prefs.public} checked={prefs.allowContact} onChange={e=>setPref('allowContact',e.target.checked)}/><span><strong>Allow contact</strong><small>Enable ally requests, invitations and private messages from eligible players. Turning this off clears pending ally requests.</small></span></label>
            </fieldset>
            <button className="primary sp-wide" type="button" disabled={busy||!dirty} onClick={savePrefs}>Save privacy choices</button>
            {own.privacy.public&&<div className="sp-code"><small>Public player code</small><code>{own.id}</code><button type="button" onClick={()=>void copyOwn()}>Copy public profile link</button></div>}
            <p><Link href="/me">Manage your avatar and private account →</Link></p>
          </>}
        </section>

        {!!own&&<section className="sp-panel" aria-labelledby="sp-block">
          <h2 id="sp-block">Blocked players</h2>
          <p className="sp-note">Add an exact code to block contact, even if the profile is currently private. Unblocking does not restore removed ally requests.</p>
          <form className="sp-search" onSubmit={e=>{e.preventDefault();if(blockCode.trim())block(blockCode.trim(),true);}}>
            <label htmlFor="sp-block-code">Player code to block</label><input id="sp-block-code" value={blockCode} maxLength={256} onChange={e=>setBlockCode(e.target.value)}/><button type="submit" disabled={busy||!blockCode.trim()}>Block code</button>
          </form>
          {own.blocks.length?<ul className="sp-blocks">{own.blocks.map(id=><li key={id}><code>{id}</code><button type="button" disabled={busy} onClick={()=>block(id,false)}>Unblock</button></li>)}</ul>:<p className="sp-empty">Nobody blocked.</p>}
        </section>}
      </aside>
    </div>
  </main>;
}
