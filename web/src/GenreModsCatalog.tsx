import {useEffect,useMemo,useState} from 'react';
import {api,type GenreCatalog} from './api.ts';
import './genre-mods.css';

export function GenreModsCatalog(){
  const [catalog,setCatalog]=useState<GenreCatalog|null>(null);
  const [error,setError]=useState(''),[retry,setRetry]=useState(0);
  const [genre,setGenre]=useState('platformer'),[query,setQuery]=useState('');
  const [selected,setSelected]=useState<string[]>([]),[status,setStatus]=useState('');
  useEffect(()=>{
    let live=true;setError('');
    void api.genreMods().then(c=>{if(live)setCatalog(c)},e=>{if(live)setError(e instanceof Error?e.message:String(e))});
    return()=>{live=false};
  },[retry]);
  const rows=useMemo(()=>catalog?.mods.filter(m=>(genre==='all'||m.genre===genre)&&
    (m.id+' '+m.title+' '+m.summary).toLowerCase().includes(query.trim().toLowerCase()))??[],[catalog,genre,query]);
  const picked=catalog?.mods.filter(m=>selected.includes(m.id))??[];
  const wish=picked.length?'Use these built-in gameplay mods as foundations: '+picked.map(m=>m.id).join(', ')+'. Hook them to actual player input, a coherent scene and UI, implement the real objective loop, and test the result. Preserve existing mechanics when adding them.':'';
  const toggle=(id:string)=>{setStatus('');setSelected(prev=>prev.includes(id)?prev.filter(x=>x!==id):prev.length>=8?prev:[...prev,id]);};
  async function copy(text:string,message:string){
    try{if(!navigator.clipboard)throw new Error('Clipboard unavailable');await navigator.clipboard.writeText(text);setStatus(message);}
    catch{setStatus('Automatic copying is unavailable here. Select and copy the text directly.');}
  }
  return <section className="genre-mods" aria-label="Built-in genre mods">
    <div className="genre-mods-intro"><p className="genre-mods-kicker">PUMP ENGINE / GAMEPLAY FOUNDATIONS</p>
      <h3>Start from proven building blocks</h3><p>Combine rule modules with your own models, controls, level design and UI. These are reusable game-state systems, not full games or a ranked backend.</p></div>
    {error&&<p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
    {!catalog&&!error&&<p role="status">Loading built-in mod catalog…</p>}
    {catalog&&<>
      <div className="genre-mods-toolbar">
        <label>Genre <select aria-label="Genre" value={genre} onChange={e=>setGenre(e.target.value)}><option value="all">All genres</option>{Object.entries(catalog.genres).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
        <label>Search <input type="search" aria-label="Search" value={query} maxLength={100} onChange={e=>setQuery(e.target.value)} placeholder="Search mechanics or IDs"/></label>
        <span className="genre-mods-count" role="status">{rows.length} displayed · {catalog.mods.length} available</span>
      </div>
      <div className="genre-mods-selection">
        <strong>{picked.length}/8 mods selected</strong>
        {genre!=='all'&&catalog.recipes[genre]&&<div className="row wrap"><button type="button" onClick={()=>{setSelected(catalog.recipes[genre]!.slice(0,8));setStatus('Recommended starter selected.')}}>Select recommended genre starter</button></div>}
        {picked.length>0&&<><p>{picked.map(m=>m.title).join(' · ')}</p><textarea aria-label="Starter wish" value={wish} readOnly rows={3}/><div className="row wrap"><button type="button" onClick={()=>void copy(wish,'Starter wish copied. Paste it into Genie.')}>Copy starter wish</button><button type="button" onClick={()=>{setSelected([]);setStatus('Selection cleared.')}}>Clear selection</button></div></>}
        {!picked.length&&<p>Choose up to eight mechanics for one playable slice. Copy the starter wish into Genie when you're ready.</p>}
        {status&&<p role="status">{status}</p>}
      </div>
      {!rows.length&&<p>No mods match this search.</p>}
      <ul className="genre-mods-grid">{rows.map(m=>{
        const chosen=selected.includes(m.id);
        return <li key={m.id} className="genre-mods-card">
          <code>{m.id}</code><h4>{m.title}</h4><p>{m.summary}</p>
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
    </>}
  </section>;
}
