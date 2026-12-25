import { useEffect, useRef, useState } from 'react';
import { api, type Avatar, type Me } from '../api.ts';
import { auth, requireUser } from '../auth.ts';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { Email, Wallets } from '../Wallets.tsx';
import { Cubes } from '../Cubes.tsx';
import { AVATAR_DEFAULTS, avatarHex, AvatarPreview } from '../profile/AvatarPreview.tsx';
import { ProfileCustomization } from '../profile/ProfileCustomization.tsx';
import { ProfileAchievements } from '../profile/ProfileAchievements.tsx';
import { ProfileShowcase } from '../profile/ProfileShowcase.tsx';
import { ProfileTeams } from '../profile/ProfileTeams.tsx';
import '../sitewide-account.css';

const CHOICES: { key: 'color' | 'skin' | 'hair' | 'pants'; label: string; colors: number[] }[] = [
  { key: 'color', label: 'Shirt', colors: [0xff5a6e,0xffb23e,0x3ecf8e,0x4aa8ff,0xa97bff,0xff7ac8,0x333944,0xf3f0dc] },
  { key: 'skin', label: 'Skin', colors: [0xffe0c4,0xffd2ac,0xf2b98a,0xc98a5e,0x8e5a3c,0x563a32] },
  { key: 'hair', label: 'Hair', colors: [0x2b2233,0x4a2e22,0x8a5230,0xf2b13c,0xd8562e,0xbcbcca,0x409c99] },
  { key: 'pants', label: 'Trousers', colors: [0x4a6fc4,0x3a3a4a,0x6b4f3a,0x3f8f5a,0x152535,0xd2c7a2] },
];
const HATS = ['straw', 'cap', 'bow', 'none'];
const PRESETS:{label:string;avatar:Avatar}[]=[
  {label:'Explorer',avatar:{color:0x42644f,pants:0x6b4f3a,hat:'straw'}},
  {label:'Midnight',avatar:{color:0x232c40,pants:0x152535,hat:'cap'}},
  {label:'Circuit',avatar:{color:0xa97bff,pants:0x3a3a4a,hat:'bow'}},
  {label:'Trailblazer',avatar:{color:0xffb23e,pants:0x4a6fc4,hat:'none'}},
];
const sameAvatar=(a:Avatar,b:Avatar)=>[...CHOICES.map(c=>c.key),'hat' as const].every(k=>a[k]===b[k]);

export function Profile({emailEnabled}:{emailEnabled:boolean}) {
  const {user,session,restoring}=auth.use();
  useEffect(()=>{document.title='Your profile · Pump Engine';},[]);
  if(!user)return (
    <main className="center account-entry">
      <section className="account-entry-card">
        <div className="account-entry-mark"><Cubes size={64}/></div><p className="account-kicker">Your account</p>
        <h1>Make it yours.</h1><Notice>Sign in to keep a profile, saves and friends.</Notice>
        <button className="primary" disabled={restoring} onClick={()=>void requireUser().catch(()=>{})}>Sign in</button>
      </section>
    </main>
  );
  // Key by auth session as well as identity: no previous account's details
  // survive the first render after signing out, swapping or relinking.
  return <SignedProfile key={session+':'+user.id} id={user.id} session={session} emailEnabled={emailEnabled}/>;
}

function SignedProfile({id,session,emailEnabled}:{id:string;session:number;emailEnabled:boolean}){
  const [me,setMe]=useState<Me|null>(null);
  const [draft,setDraft]=useState<Avatar>({});
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const alive=useRef(true), inFlight=useRef(false);
  const valid=()=>alive.current&&auth.get().session===session&&auth.get().user?.id===id;
  const fail=(e:unknown)=>{if(valid())setError(e instanceof Error?e.message:String(e));};
  useEffect(()=>{
    alive.current=true;
    let live=true;
    api.me().then(result=>{if(live&&valid()&&result.id===id){setMe(result);setDraft(result.avatar);}},e=>{if(live)fail(e);});
    return()=>{alive.current=false;live=false;};
  },[id,session]);
  async function run(work:()=>Promise<Me>,message:string,updateDraft=false){
    if(!valid()||inFlight.current)return;
    inFlight.current=true;setBusy(true);setError('');setStatus('');
    try {
      const result=await work();
      if(valid()&&result.id===id){setMe(result);if(updateDraft)setDraft(result.avatar);setStatus(message);}
    }catch(e){fail(e);}
    finally{inFlight.current=false;if(valid())setBusy(false);}
  }
  if(!me)return <main className="center account-entry"><section className="account-entry-card"><div className="account-entry-mark"><Cubes size={56}/></div><p className="account-kicker">Your account</p><h1>Profile</h1>{error?<Notice bad>{error}</Notice>:<p className="muted" role="status">Opening…</p>}</section></main>;
  const wear=(change:Avatar)=>setDraft(previous=>({...previous,...change}));
  const count=Object.values(me.achievements).reduce((total,list)=>total+Object.keys(list).length,0);
  const dirty=!sameAvatar(me.avatar,draft);
  async function copy(){try{await navigator.clipboard.writeText(me!.id);if(valid())setStatus('Friend code copied.');}catch{if(valid())setStatus('Copy unavailable. Select your friend code to share it.');}}
  return (
    <main className="profile account-profile profile-v2">
      <section className="account-profile-hero profile-v2-hero" aria-label="Profile overview">
        <div className="account-profile-intro">
          <div className="account-profile-mark profile-v2-hero-avatar"><AvatarPreview avatar={me.avatar}/></div>
          <div>
            <p className="account-kicker">Player headquarters / Private account</p>
            <h1>{me.name}</h1><p className="account-profile-description">Your identity, worlds, milestones and the people you play with. Make the next adventure yours.</p>
            <div className="profile-v2-hero-actions"><Link href="/players" className="button">Social profile &amp; privacy →</Link><a className="button" href="#profile-character">Edit character</a></div>
          </div>
        </div>
        <dl className="account-profile-stats"><div><dt>Friends</dt><dd>{me.friends.length}</dd></div><div><dt>Achievements</dt><dd>{count}</dd></div></dl>
      </section>
      <nav className="profile-v2-nav" aria-label="Profile sections">
        <a href="#profile-identity">Identity</a><a href="#profile-character">Character</a><a href="#profile-worlds">Games</a><a href="#profile-awards">Awards</a><a href="#profile-teams">Teams</a><a href="#profile-friends">Friends</a><a href="#profile-access">Account</a>
      </nav>
      {error&&<Notice bad>{error}</Notice>}{status&&<p className="profile-v2-status" role="status">{status}</p>}
      <div className="account-profile-grid profile-v2-grid">
        <section className="account-card profile-v2-section" id="profile-identity" aria-label="Profile customization"><ProfileCustomization id={id} editable={true}/></section>
        <section className="account-card account-character profile-v2-section" id="profile-character" aria-labelledby="profile-character-title">
          <p className="account-kicker">01 / Your look</p><h2 id="profile-character-title">Your character</h2>
          <p className="muted">Preview your colors before saving. Unchosen fields keep the game's model defaults; saved changes appear the next time you join a game.</p>
          <div className="profile-v2-avatar-editor">
            <div className="profile-v2-avatar-stage">
              <p className="account-kicker">{dirty?'Unsaved preview':'Current look'}</p><AvatarPreview avatar={draft} label="Character color preview"/>
              <small>Illustrated color preview</small>
            </div>
            <div className="profile-v2-presets"><p className="account-kicker">Style presets</p>
              {PRESETS.map(p=><button type="button" key={p.label} disabled={busy} onClick={()=>wear(p.avatar)} className="profile-v2-preset"><span aria-hidden="true" style={{background:avatarHex(p.avatar.color)}}/>{p.label}</button>)}
              <button type="button" disabled={busy} onClick={()=>setDraft({})}>Reset to default</button>
            </div>
          </div>
          {CHOICES.map(({key,label,colors})=><div className="swatches" key={key}>
              <span>{label}</span>
              {colors.map(c=><button type="button" key={c} aria-label={label+' '+avatarHex(c)} aria-pressed={draft[key]===c} disabled={busy} style={{background:avatarHex(c)}} onClick={()=>wear({[key]:c})}/>)}
              <label className="profile-v2-custom-color"><input type="color" aria-label={'Custom '+label.toLowerCase()+' color'} value={avatarHex(draft[key],AVATAR_DEFAULTS[key])} disabled={busy} onChange={e=>wear({[key]:parseInt(e.currentTarget.value.slice(1),16)})}/><span>Custom</span></label>
            </div>)}
          <div className="swatches"><span>Hat</span>{HATS.map(hat=><button key={hat} type="button" className="word" aria-pressed={draft.hat===hat} disabled={busy} onClick={()=>wear({hat})}>{hat}</button>)}</div>
          <div className="profile-v2-save"><button className="primary" type="button" disabled={!dirty||busy} onClick={()=>void run(()=>api.setAvatar(draft),'Character saved.',true)}>Save character</button><button type="button" disabled={!dirty||busy} onClick={()=>setDraft(me.avatar)}>Discard changes</button></div>
          <p className="muted"><small>Character: <a href="https://sketchfab.com/3d-models/anime-male-character-psx-style-2481e2e3fb094b4183bdd87fd00a9cba" target="_blank" rel="noreferrer">Anime male character - PSX style</a> by xym-biomech.{' '}The genie: <a href="https://sketchfab.com/3d-models/dancing-genie-4a782e717e924f1eaf5be4fba1c0ab7a" target="_blank" rel="noreferrer">Dancing Genie</a> by pierson3972.{' '}Both <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, adapted for this engine.</small></p>
        </section>
        <section className="account-card account-access profile-v2-section" id="profile-access" aria-label="Account access">
          <p className="account-kicker">Private account / Access</p>
          {emailEnabled&&<div className="account-subsection"><Email/></div>}<div className="account-subsection"><Wallets/></div>
        </section>
        <section className="profile-v2-section" id="profile-worlds" aria-label="Game showcase"><ProfileShowcase id={id} editable={true}/></section>
        <section className="profile-v2-section" id="profile-awards" aria-label="Achievement showcase"><ProfileAchievements id={id} editable={true}/></section>
        <section className="profile-v2-section" id="profile-teams" aria-label="Player teams"><ProfileTeams id={id} editable={true}/></section>
        <section className="account-card account-friends profile-v2-section" id="profile-friends">
          <p className="account-kicker">Connections</p><h2>Friends</h2><p className="muted">Share your friend code or add a friend with theirs. Mutual ally requests are managed on the social page.</p>
          <div className="account-friend-code"><div>Your friend code: <code>{me.id}</code></div><button type="button" onClick={()=>void copy()}>Copy</button></div>
          <form className="account-friend-form" onSubmit={e=>{e.preventDefault();if(code.trim()&&!busy){const target=code.trim();void run(()=>api.friend(target),'Friend added.');setCode('');}}}>
            <input aria-label="A friend's code" placeholder="A friend's code" value={code} maxLength={256} onChange={e=>setCode(e.target.value)}/><button disabled={!code.trim()||busy} type="submit">Add</button>
          </form>
          {!me.friends.length&&<p className="account-empty">No friends yet. Add someone with their friend code.</p>}
          <ul className="account-list">{me.friends.map(f=><li key={f.id}><div><strong>{f.name}</strong><span className="muted">{f.achievements} achievements</span></div><button className="quiet" type="button" disabled={busy} onClick={()=>void run(()=>api.friend(f.id,true),'Friend removed.')}>Remove</button></li>)}</ul>
          <Link href="/players">Manage mutual allies and blocks →</Link>
        </section>
        <section className="account-card account-tools"><div><p className="account-kicker">Extend your workflow</p><h2>Outside tools</h2><p className="muted">Work with your games using the tools you already use.</p></div><Link className="button" href="/tools">Outside tools: let Claude or another program work on your games</Link></section>
      </div>
    </main>
  );
}
