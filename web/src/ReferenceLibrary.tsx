import { useEffect, useMemo, useState } from 'react';
import { api } from './api.ts';
import './reference-library.css';
import type { ReferenceIndex, ReferenceKind } from '../../sdk/game-references.ts';

const kindLabels: Record<ReferenceKind, string> = {entity:'Entities', asset:'Assets', structure:'Structures', component:'Components', scene:'Editor placements'};
export function ReferenceLibrary({gameId,draft}:{gameId:string;draft:number}) {
  const [index,setIndex]=useState<ReferenceIndex|null>(null),[error,setError]=useState(''),[query,setQuery]=useState(''),[kind,setKind]=useState<ReferenceKind|'all'>('all');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let cancelled=false;setIndex(null);setError('');
    api.references(gameId).then(value=>{
      if(cancelled)return;
      if(value.version!==draft){setError('The draft changed. Reopen references once Studio has updated.');return;}
      setIndex(value);
    }).catch(()=>{if(!cancelled)setError('Could not load references. Try again.');});
    return ()=>{cancelled=true;};
  },[gameId,draft,retry]);
  const visible=useMemo(()=>{
    const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (index?.version===draft?index.references:[]).filter(r=>{
      const text=[r.label,r.kind,...r.apis,...r.tags,r.editorId??''].join(' ').toLowerCase();
      return (kind==='all'||kind===r.kind)&&words.every(word=>text.includes(word));
    });
  },[index,draft,kind,query]);
  return <section className="reference-library" aria-label="Private project references">
    <p className="reference-revision"><strong>Draft v{draft}</strong> · Private to your project and its builders.</p>
    <p className="muted">Automatically indexed from saved code and editor placements. Genie uses relevant references on future wishes. These are source hints, not a live object count or proof that an object exists.</p>
    <div className="reference-filters"><label>Search references<input type="search" value={query} maxLength={80} placeholder="e.g. bridge, NPC, model" onChange={e=>setQuery(e.target.value)} /></label>
    <label>Type<select value={kind} onChange={e=>setKind(e.target.value as ReferenceKind|'all')}><option value="all">All types</option>{Object.entries(kindLabels).map(([name,label])=><option key={name} value={name}>{label}</option>)}</select></label></div>
    {error?<p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>:!index||index.version!==draft?<p role="status">Indexing saved draft…</p>:<>
      <p role="status">{visible.length} of {index.references.length} references{index.truncated?' · Index limit reached':''}</p>
      {visible.length===0&&<p className="muted">No matching references. Dynamic code and runtime-only objects may not be indexed.</p>}
      <ul className="reference-list">{visible.map(r=><li key={r.id}>
        <strong>{r.label}</strong> <small>· {kindLabels[r.kind]}</small><br/>
        <small>{r.apis.join(' · ')} · {r.occurrences} source {r.occurrences===1?'reference':'references'}{r.lines.length?` · Lines ${r.lines.join(', ')}`:''}</small><br/>
        {r.editorId&&<small>Editor {r.editorId}{r.position?` · (${r.position.join(', ')})`:''}<br/></small>}
        {r.related.length>0&&<small>Related: {r.related.map(id=>index.references.find(x=>x.id===id)?.label??id).join(', ')}<br/></small>}
        <div className="reference-tags">{r.tags.map(tag=><small key={tag}>{tag}</small>)}</div>
      </li>)}</ul>
    </>}
  </section>;
}
