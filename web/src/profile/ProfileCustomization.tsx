import {useEffect,useId,useRef,useState,type CSSProperties,type FormEvent} from 'react';
import {auth} from '../auth.ts';
import {socialRequest} from '../api.ts';
import {
  defaultProfileCustomization,
  normalizeProfileCustomization,
  PROFILE_BANNERS,PROFILE_PATTERNS,PROFILE_THEMES,PROFILE_TEXT_LIMITS,
  type ProfileAppearanceData,type ProfileBanner,type ProfilePattern,type ProfileTheme,
} from '../../../sdk/profile-customization.ts';
import './profile-customization.css';

const message=(error:unknown)=>error instanceof Error?error.message:String(error);
const validHex=(value:string)=>/^#[0-9a-f]{6}$/i.test(value);
const matches=(a:ProfileAppearanceData,b:ProfileAppearanceData)=>JSON.stringify(a)===JSON.stringify(b);
const ownPath='profiles/me/customization';

/** Pure presentation for profile headers that already have an authorized
 * appearance projection. No network, HTML or arbitrary CSS from a player. */
export function ProfileAppearance({appearance,label='Profile appearance'}:{appearance:ProfileAppearanceData;label?:string}){
  let safe:ProfileAppearanceData;
  try{safe=normalizeProfileCustomization(appearance);}catch{safe=defaultProfileCustomization();}
  const style={'--pc-accent':safe.accent} as CSSProperties;
  return <section className="pc-appearance" aria-label={label} data-theme={safe.theme} style={style}>
    <div className="pc-banner" data-banner={safe.banner} data-pattern={safe.pattern}>
      <div className="pc-banner-shine" aria-hidden="true"/>
      <div className="pc-banner-copy"><span className="pc-banner-kicker">PUMP ENGINE · PLAYER</span>
        {safe.tagline&&<strong>{safe.tagline}</strong>}
        {safe.pronouns&&<span className="pc-pronouns">{safe.pronouns}</span>}
      </div>
      <span className="pc-accent-strip" aria-hidden="true"/>
    </div>
    {safe.bio&&<div className="pc-bio"><span className="pc-overline">About</span><p>{safe.bio}</p></div>}
  </section>;
}

/** Personal appearance is locally editable, separately persisted from public
 * profile privacy. All fields are revealed only through the server-authorized
 * public profile API; showcase opt-ins do not make the player public. */
export function ProfileCustomization({id,editable}:{id:string;editable:boolean}){
  const {session,user,restoring}=auth.use();
  const canEdit=editable&&user?.id===id;
  const path=canEdit?ownPath:'profiles/player/customization?code='+encodeURIComponent(id);
  const [saved,setSaved]=useState<ProfileAppearanceData|null>(null);
  const [draft,setDraft]=useState<ProfileAppearanceData|null>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [retry,setRetry]=useState(0);
  const [loadedKey,setLoadedKey]=useState('');
  const key=JSON.stringify([session,id,canEdit]);
  const alive=useRef(0),lock=useRef(false);
  const heading=useId(),bioHint=useId(),accentHint=useId(),privacyHint=useId();
  useEffect(()=>{
    const turn=++alive.current;lock.current=false;
    setSaved(null);setDraft(null);setLoadedKey('');setError('');setNotice('');setBusy(false);setLoading(true);
    if(restoring||!id||editable&&!canEdit){setLoading(false);return;}
    socialRequest<ProfileAppearanceData>(path).then(value=>{
      const safe=normalizeProfileCustomization(value);
      if(alive.current===turn&&auth.get().session===session){setSaved(safe);setDraft(safe);setLoadedKey(key);setLoading(false);}
    }).catch(err=>{
      if(alive.current===turn&&auth.get().session===session){setError(message(err));setLoading(false);}
    });
    return()=>{if(alive.current===turn)alive.current++;};
  },[session,id,canEdit,editable,restoring,path,key,retry]);
  const visible=loadedKey===key;
  const update=<Field extends keyof ProfileAppearanceData>(field:Field,value:ProfileAppearanceData[Field])=>{
    setDraft(previous=>previous?{...previous,[field]:value}:previous);setNotice('');setError('');
  };
  let validation='';
  if(draft)try{normalizeProfileCustomization(draft);}catch(err){validation=message(err);}
  const formValid=!!draft&&!validation;
  const dirty=!!saved&&!!draft&&!matches(saved,draft);
  async function save(event:FormEvent){
    event.preventDefault();
    if(!canEdit||!draft||!saved||!formValid||!dirty||lock.current||!visible)return;
    const turn=alive.current;
    const valid=()=>alive.current===turn&&auth.get().session===session&&auth.get().user?.id===id;
    if(!valid())return;
    try{
      const normalized=normalizeProfileCustomization(draft);
      lock.current=true;setBusy(true);setError('');setNotice('');
      const result=normalizeProfileCustomization(await socialRequest<ProfileAppearanceData>(ownPath,normalized,'PUT'));
      if(valid()){setSaved(result);setDraft(result);setNotice('Profile appearance saved.');}
    }catch(err){if(valid())setError(message(err));}
    finally{if(valid()){lock.current=false;setBusy(false);}}
  }
  if(!canEdit&&!editable){
    if(visible&&saved)return <ProfileAppearance appearance={saved}/>;
    // A denied or revoked public profile never displays a previous player.
    return null;
  }
  if(!canEdit)return null;
  if(!visible||!saved||!draft)return <section className="pc-editor" aria-labelledby={heading}><h2 id={heading}>Profile appearance</h2>
    {error&&!loading?<><p className="pc-error" role="alert">{error}</p><button type="button" onClick={()=>setRetry(n=>n+1)}>Retry appearance</button></>:<p role="status">Loading appearance…</p>}
  </section>;
  const preview=validHex(draft.accent)?draft:{...draft,accent:saved.accent};
  return <section className="pc-editor" aria-labelledby={heading}>
    <header className="pc-heading"><div><span className="pc-overline">Make it yours</span><h2 id={heading}>Profile appearance</h2><p>Give your player page a personal look without changing your game avatar.</p></div><span className={dirty?'pc-change pc-dirty':'pc-change'}>{dirty?'Unsaved changes':'Saved'}</span></header>
    <p id={privacyHint} className="pc-privacy">Your appearance and optional bio are visible to people who can open your public profile. Saving here does not enable public visibility. Edit your profile privacy separately.</p>
    <div className="pc-preview"><span className="pc-overline">Live preview</span><ProfileAppearance appearance={preview} label="Appearance preview"/></div>
    <form onSubmit={save} aria-describedby={privacyHint}>
      <fieldset className="pc-fields" disabled={busy}>
        <legend>Identity</legend>
        <label>Tagline (optional)<input maxLength={PROFILE_TEXT_LIMITS.tagline} value={draft.tagline} onChange={e=>update('tagline',e.target.value)} placeholder="A short line about your play style"/></label>
        <label>Pronouns (optional)<input maxLength={PROFILE_TEXT_LIMITS.pronouns} value={draft.pronouns} onChange={e=>update('pronouns',e.target.value)} placeholder="Your choice"/></label>
        <label>Bio (optional)<textarea rows={4} maxLength={PROFILE_TEXT_LIMITS.bio} value={draft.bio} onChange={e=>update('bio',e.target.value)} aria-describedby={bioHint} placeholder="What do you create, play, or explore?"/></label>
        <small id={bioHint}>{draft.bio.length} / {PROFILE_TEXT_LIMITS.bio} characters. Plain text only. Avoid sharing personal contact details.</small>
      </fieldset>
      <fieldset className="pc-fields" disabled={busy}><legend>Banner</legend>
        <div className="pc-swatches">{PROFILE_BANNERS.map(([value,label])=><label className="pc-banner-option" key={value}><input type="radio" name={heading+'-banner'} value={value} checked={draft.banner===value} onChange={()=>update('banner',value as ProfileBanner)}/><span><span className="pc-sample" data-banner={value} aria-hidden="true"/>{label}</span></label>)}</div>
        <label>Banner pattern<select aria-label="Banner pattern" value={draft.pattern} onChange={e=>update('pattern',e.target.value as ProfilePattern)}>{PROFILE_PATTERNS.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      </fieldset>
      <fieldset className="pc-fields" disabled={busy}><legend>Theme and accent</legend>
        <div className="pc-swatches pc-theme-swatches">{PROFILE_THEMES.map(([value,label,accent])=><label className="pc-theme-option" key={value}><input type="radio" name={heading+'-theme'} value={value} checked={draft.theme===value} onChange={()=>{setDraft(p=>p?{...p,theme:value as ProfileTheme,accent}:p);setNotice('');setError('');}}/><span><span className="pc-theme-sample" data-theme={value} style={{'--pc-accent':accent} as CSSProperties} aria-hidden="true"/>{label}</span></label>)}</div>
        <div className="pc-accent-inputs"><label>Accent picker<input type="color" value={validHex(draft.accent)?draft.accent:saved.accent} onChange={e=>update('accent',e.target.value)}/></label>
          <label>Accent hex<input value={draft.accent} maxLength={7} autoCapitalize="none" spellCheck={false} onChange={e=>update('accent',e.target.value)} placeholder="#35d6b0" aria-describedby={accentHint} aria-invalid={!validHex(draft.accent)}/></label></div>
        <small id={accentHint}>Selecting a theme sets its matching accent. You can also choose a custom six-digit hex color (#RRGGBB).</small>
      </fieldset>
      <fieldset className="pc-fields" disabled={busy}><legend>Public profile showcases</legend>
        <p>Both are off by default. These controls apply only when your profile is public. Private or unlisted projects stay hidden.</p>
        <label className="pc-check"><input type="checkbox" checked={draft.showGames} onChange={e=>update('showGames',e.target.checked)}/><span>Show my published games</span></label>
        <label className="pc-check"><input type="checkbox" checked={draft.showTeams} onChange={e=>update('showTeams',e.target.checked)}/><span>Show my public teams</span></label>
      </fieldset>
      <div className="pc-actions"><button type="submit" className="primary" disabled={busy||!dirty||!formValid}>{busy?'Saving…':'Save appearance'}</button>
        <button type="button" disabled={busy||matches(draft,defaultProfileCustomization())} onClick={()=>{setDraft(defaultProfileCustomization());setNotice('Defaults selected. Save appearance to apply.');setError('');}}>Reset to defaults</button>
        <button type="button" disabled={busy||!dirty} onClick={()=>{setDraft(saved);setNotice('Unsaved changes discarded.');setError('');}}>Discard changes</button></div>
      {(error||validation)&&<p className="pc-error" role="alert">{error||validation}</p>}
      {notice&&<p className="pc-notice" role="status">{notice}</p>}
    </form>
  </section>;
}
