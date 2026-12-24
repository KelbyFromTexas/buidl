import { useEffect, useId, useRef, useState } from 'react';
import { socialRequest } from '../api.ts';
import { auth } from '../auth.ts';
import './profile-achievements.css';

type Achievement={key:string;title:string;description:string;source:'platform'|'game';verified:boolean;pinned:boolean;gameTitle?:string;at?:number};
type Showcase={items:Achievement[];pins:string[];maxPins:number};
type Filter='all'|'platform'|'game';
const PAGE=12;
const LABELS:Record<Filter,string>={all:'All',platform:'Platform milestones',game:'Game-reported'};
const date=(at:number)=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(at);

function Card({item,pinned,editable,onToggle,disabled}:{item:Achievement;pinned:boolean;editable:boolean;onToggle?:()=>void;disabled?:boolean}){
  const platform=item.source==='platform';
  return <article className={`pa-card ${platform?'pa-platform':'pa-game'}${pinned?' pa-pinned':''}`}>
    <div className="pa-card-head"><span className="pa-medal" aria-hidden="true">{platform?'✧':'◇'}</span>
      <span className="pa-source">{platform&&item.verified?'Platform-recorded':'Game-reported · unverified'}</span>
      {pinned&&<span className="pa-pin-label">Pinned</span>}</div>
    <h4>{item.title}</h4>
    {item.gameTitle&&<p className="pa-game-title">{item.gameTitle}</p>}
    <p className="pa-description">{item.description}</p>
    {item.at!==undefined&&Number.isFinite(item.at)&&<time dateTime={new Date(item.at).toISOString()}>{date(item.at)}</time>}
    {editable&&<button type="button" className="pa-pin" aria-pressed={pinned} aria-label={(pinned?'Unpin ':'Pin ')+item.title} disabled={disabled} onClick={onToggle}>{pinned?'Remove pin':'Pin to showcase'}</button>}
  </article>;
}

/** Current achievement records and explicitly chosen showcase pins.
 * The owning page controls profile visibility; public data is still
 * revalidated by the dedicated API on every read. */
export function ProfileAchievements({id,editable}:{id:string;editable:boolean}){
  const {user,session}=auth.use();
  const own=editable&&user?.id===id;
  const identity=JSON.stringify([id,editable,session,user?.id??null]);
  const endpoint=editable?'profiles/me/achievements':'profiles/player/achievements?code='+encodeURIComponent(id);
  const current=useRef(identity);current.current=identity;
  const sequence=useRef(0),heading=useId();
  const [result,setResult]=useState<{key:string;data:Showcase}|null>(null);
  const data=result?.key===identity?result.data:null;
  const [selected,setSelected]=useState<string[]>([]);
  const [filter,setFilter]=useState<Filter>('all');
  const [limit,setLimit]=useState(PAGE);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [note,setNote]=useState('');
  const dirty=!!data&&(selected.length!==data.pins.length||selected.some((key,i)=>key!==data.pins[i]));
  const pinnedKeys=own?selected:(data?.pins??[]);

  async function load(){
    const key=identity,request=++sequence.current;
    setBusy(true);setError('');setNote('');
    try{
      const value=await socialRequest<Showcase>(endpoint);
      if(current.current===key&&request===sequence.current){setResult({key,data:value});setSelected(value.pins);}
    }catch(e){
      if(current.current===key&&request===sequence.current){
        // Do not retain the last public result if visibility was revoked.
        setResult(null);setSelected([]);setError(e instanceof Error?e.message:'Achievements unavailable.');
      }
    }finally{if(current.current===key&&request===sequence.current)setBusy(false);}
  }
  useEffect(()=>{
    setSelected([]);setFilter('all');setLimit(PAGE);setError('');setNote('');setBusy(false);
    if(!editable||own)void load();
    return ()=>{sequence.current++;};
  },[identity,own]);

  function toggle(key:string){
    if(!own||!data||busy)return;
    setNote('');
    setSelected(old=>old.includes(key)?old.filter(k=>k!==key):old.length<data.maxPins?[...old,key]:old);
  }
  async function save(){
    if(!own||busy||!dirty)return;
    const key=identity,request=++sequence.current;
    setBusy(true);setNote('');setError('');
    try{
      const value=await socialRequest<Showcase>(endpoint,{pins:selected},'PUT');
      if(current.current===key&&sequence.current===request){
        setResult({key,data:value});setSelected(value.pins);setNote('Showcase saved.');
      }
    }catch(e){if(current.current===key&&sequence.current===request)setError(e instanceof Error?e.message:'Showcase could not be saved.');}
    finally{if(current.current===key&&sequence.current===request)setBusy(false);}
  }

  const filtered=(data?.items??[]).filter(item=>filter==='all'||item.source===filter);
  const pins=pinnedKeys.flatMap(key=>{const item=data?.items.find(x=>x.key===key);return item?[item]:[];});
  return <section className="pa-section" aria-labelledby={heading}>
    <header className="pa-header"><div><p className="pa-kicker">{own?'Your journey':'Player journey'}</p><h3 id={heading}>Achievements & milestones</h3>
      <p>Creator milestones come from current platform records. Game achievements are client-reported, not verified rankings, prizes or proof of performance.</p></div>
      {(!editable||own)&&<button type="button" disabled={busy||dirty} onClick={()=>void load()}>Refresh</button>}</header>
    {editable&&!own?<p className="pa-empty">Sign in to manage your achievement showcase.</p>:<>
      {error&&<p className="pa-message pa-error" role="alert">{error}</p>}
      {note&&<p className="pa-message" role="status">{note}</p>}
      {!data&&!error&&<p className="pa-empty" role="status">Loading achievements…</p>}
      {data&&<>
        <div className="pa-showcase">
          <div className="pa-showcase-title"><div><p className="pa-kicker">Highlight reel</p><h4>Pinned showcase</h4></div><span className="pa-counter">{pins.length} / {data.maxPins}</span></div>
          {own&&<p className="pa-note">Choose up to {data.maxPins} earned achievements. Pins only appear to other players if your profile shares achievements and the corresponding records are public.</p>}
          {pins.length? <div className="pa-showcase-grid">{pins.map(item=><Card key={item.key} item={item} pinned editable={false}/>)}</div>:
            <p className="pa-empty">{own?'Pin milestones or awards below to personalize your showcase.':'No public pins to show.'}</p>}
          {own&&<div className="pa-actions"><button type="button" className="primary" disabled={busy||!dirty} onClick={()=>void save()}>Save showcase</button><button type="button" disabled={busy||!dirty} onClick={()=>{setSelected(data.pins);setNote('Edits discarded.');setError('');}}>Discard edits</button></div>}
        </div>
        <div className="pa-library-head"><div><h4>Achievement library</h4><p className="pa-note">Showing {data.items.length} achievements from current records, including saved pins.</p></div>
          <div className="pa-filter" role="group" aria-label="Filter achievements">{(Object.keys(LABELS) as Filter[]).map(f=><button type="button" key={f} aria-pressed={filter===f} onClick={()=>{setFilter(f);setLimit(PAGE);}}>{LABELS[f]}</button>)}</div></div>
        {!filtered.length?<p className="pa-empty">{filter==='all'?'No achievements to show yet.':'No achievements in this category yet.'}</p>:
          <><div className="pa-grid">{filtered.slice(0,limit).map(item=><Card key={item.key} item={item} pinned={pinnedKeys.includes(item.key)} editable={own} disabled={busy||(!pinnedKeys.includes(item.key)&&pinnedKeys.length===data.maxPins)} onToggle={()=>toggle(item.key)}/>)}</div>
          {filtered.length>limit&&<button type="button" className="pa-more" onClick={()=>setLimit(n=>n+PAGE)}>Show more achievements ({filtered.length-limit} remaining)</button>}</>}
      </>}
    </>}
  </section>;
}
