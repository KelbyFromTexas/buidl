import {useEffect,useMemo,useState} from 'react';
import {api,type GenreCatalog} from './api.ts';
import {Link} from './router.tsx';
import {modStarterPath,modStarterWish} from './mod-launch.ts';
import './genre-mods.css';

export function GenreModsCatalog({standalone=false,packShelf=false}:{standalone?:boolean;packShelf?:boolean}={}){
  const [catalog,setCatalog]=useState<GenreCatalog|null>(null);
  const [error,setError]=useState(''),[retry,setRetry]=useState(0);
  const [genre,setGenre]=useState(standalone?'all':'platformer'),[query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const [selected,setSelected]=useState<string[]>([]),[status,setStatus]=useState('');
  useEffect(()=>{
    let live=true;setError('');
    void api.genreMods().then(c=>{if(live)setCatalog(c)},e=>{if(live)setError(e instanceof Error?e.message:String(e))});
    return()=>{live=false};
  },[retry]);
  const rows=useMemo(()=>catalog?.mods.filter(m=>(genre==='all'||m.genre===genre)&&
    (m.id+' '+m.title+' '+m.summary).toLowerCase().includes(query.trim().toLowerCase()))??[],[catalog,genre,query]);
  const picked=catalog?.mods.filter(m=>selected.includes(m.id))??[];
  const wish=modStarterWish(picked.map(m=>m.id));
  const pageCount=Math.max(1,Math.ceil(rows.length/24)),activePage=Math.min(page,pageCount-1);
  const visible=standalone?rows.slice(activePage*24,(activePage+1)*24):rows;
  const chooseGenre=(id:string)=>{setGenre(id);setPage(0);};
  const toggle=(id:string)=>{setStatus('');setSelected(prev=>prev.includes(id)?prev.filter(x=>x!==id):prev.length>=8?prev:[...prev,id]);};
  async function copy(text:string,message:string){
    try{if(!navigator.clipboard)throw new Error('Clipboard unavailable');await navigator.clipboard.writeText(text);setStatus(message);}
    catch{setStatus('Automatic copying is unavailable here. Select and copy the text directly.');}
  }
  return <section className="genre-mods" aria-label="Built-in genre mods">
    <div className="genre-mods-intro"><p className="genre-mods-kicker">PUMP ENGINE / GAMEPLAY FOUNDATIONS</p>
      <h3>{packShelf ? "Official gameplay packs" : "Start from proven building blocks"}</h3><p>Combine rule modules with your own models, controls, level design and UI. These are reusable game-state systems, not full games or a ranked backend.</p></div>
    {error&&<p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
    {!catalog&&!error&&<p role="status">Loading built-in mod catalog…</p>}
    {catalog&&<>
      {packShelf&&<div className="genre-pack-shelf" aria-label="Official genre packs">
        {Object.entries(catalog.genres).map(([id,title])=><button key={id} type="button" aria-pressed={genre===id} onClick={()=>{chooseGenre(id);setQuery('');}}>
          <span className="genre-pack-icon" aria-hidden="true">{({platformer:'↗',shooter:'◎',fighting:'✦',racing:'»',rpg:'⚔',survival:'△',strategy:'▦',tycoon:'▥',cards:'♠',puzzle:'◇',sports:'◉',roguelike:'⟳'} as Record<string,string>)[id]??'◇'}</span>
          <span className="genre-pack-title">{title} pack</span><small>{catalog.mods.filter(m=>m.genre===id).length} mods · Built-in</small>
        </button>)}
      </div>}
      {standalone&&!packShelf&&<div className="genre-mods-quick" aria-label="Filter by genre">{[['all','All genres'],...Object.entries(catalog.genres)].map(([id,title])=><button key={id} type="button" aria-pressed={genre===id} onClick={()=>chooseGenre(id!)}>{title}<small>{id==='all'?catalog.mods.length:catalog.mods.filter(m=>m.genre===id).length}</small></button>)}</div>}
      <div className="genre-mods-toolbar">
        <label>Genre <select aria-label="Genre" value={genre} onChange={e=>chooseGenre(e.target.value)}><option value="all">All genres</option>{Object.entries(catalog.genres).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
        <label>{packShelf?"Search built-in mods":"Search"} <input type="search" aria-label={packShelf?"Search built-in mods":"Search"} value={query} maxLength={100} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="Search mechanics or IDs"/></label>
        <span className="genre-mods-count" role="status">{standalone&&rows.length>24?String(activePage*24+1)+'–'+String(Math.min(rows.length,(activePage+1)*24))+' of '+rows.length:rows.length+' displayed'} · {catalog.mods.length} available</span>
      </div>
      <div className="genre-mods-selection">
        <strong>{picked.length}/8 mods selected</strong>
        {genre!=='all'&&catalog.recipes[genre]&&<div className="row wrap"><button type="button" onClick={()=>{setSelected(catalog.recipes[genre]!.slice(0,8));setStatus('Recommended starter selected.')}}>Select recommended genre starter</button></div>}
        {picked.length>0&&<><p>{picked.map(m=>m.title).join(' · ')}</p><textarea aria-label="Starter wish" value={wish} readOnly rows={3}/><div className="row wrap"><Link className="button primary" href={modStarterPath(picked.map(m=>m.id))}>Use in new game</Link><button type="button" onClick={()=>void copy(wish,'Starter wish copied. Paste it into Genie.')}>Copy starter wish</button><button type="button" onClick={()=>{setSelected([]);setStatus('Selection cleared.')}}>Clear selection</button></div></>}
        {!picked.length&&<p>Choose up to eight mechanics for one playable slice. Copy the starter wish into Genie when you're ready.</p>}
        {status&&<p role="status">{status}</p>}
      </div>
      {!rows.length&&<p>No mods match this search.</p>}
      <ul className="genre-mods-grid">{visible.map(m=>{
        const chosen=selected.includes(m.id);
        return <li key={m.id} className="genre-mods-card">
          {standalone&&<small>Built-in · {catalog.genres[m.genre]}</small>}<code>{m.id}</code><h4>{m.title}</h4><p>{m.summary}</p>
          <button type="button" disabled={!chosen&&selected.length>=8} aria-pressed={chosen} onClick={()=>toggle(m.id)}>{chosen?'Remove from starter':'Add to starter'}</button>
          <details><summary>Configuration &amp; commands</summary>
            <pre>{JSON.stringify(m.defaults,null,2)}</pre>
            <dl>{Object.entries(m.commands).map(([cmd,desc])=><div key={cmd}><dt>{cmd}</dt><dd>{desc}</dd></div>)}</dl>
            {m.requires.length>0&&<p>Requires: {m.requires.join(', ')}</p>}
            {m.incompatible.length>0&&<p>Incompatible: {m.incompatible.join(', ')}</p>}
            <pre>{'const mod = world.mods.install('+JSON.stringify(m.id)+');\nconst state = mod.state();'}</pre>
          </details>
        </li>;
      })}</ul>
      {standalone&&pageCount>1&&<nav className="genre-mods-pages" aria-label="Mod catalog pages"><button disabled={activePage===0} onClick={()=>setPage(activePage-1)}>Previous</button><span>Page {activePage+1} of {pageCount}</span><button disabled={activePage===pageCount-1} onClick={()=>setPage(activePage+1)}>Next</button></nav>}
    </>}
  </section>;
}
