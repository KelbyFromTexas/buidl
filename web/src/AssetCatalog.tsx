import { useEffect,useState } from 'react';
import { api,type Pack,type Template } from './api.ts';
import { AssetThumb } from './AssetInspector.tsx';
import { byteLabel,assetMetrics } from './asset-content.ts';
import { TEMPLATE_ART } from './creator-state.ts';
import { art } from './GameCards.tsx';
import { Link,navigate } from './router.tsx';
const TERMS:Record<string,string>={'CC0-1.0':'No attribution required','CC-BY-4.0':'Credit required','CC-BY-NC-4.0':'Credit required; noncommercial use only'};

export function AssetCatalog({mode,gameId,origin,owner,onAcquired}:{mode:'market'|'templates';gameId:string;origin:string;owner:boolean;onAcquired:(p:Pack,version:number|null)=>void}){
  const [q,setQ]=useState(''),[packs,setPacks]=useState<Pack[]|null>(null),[templates,setTemplates]=useState<Template[]|null>(null),[selected,setSelected]=useState(''),[busy,setBusy]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('');
  useEffect(()=>{
    let gone=false;setError('');setSelected('');
    if(mode==='templates'){void api.templates().then(t=>{if(!gone)setTemplates(t);},e=>{if(!gone)setError(e.message);});return()=>{gone=true;};}
    const timer=setTimeout(()=>{void api.packs(q).then(p=>{if(!gone)setPacks(p);},e=>{if(!gone)setError(e.message);});},q?250:0);
    return()=>{gone=true;clearTimeout(timer);};
  },[mode,q]);
  const acquire=async(p:Pack,install:boolean)=>{
    if(busy||install&&!owner)return;setBusy(p.id);setError('');setNotice('');
    try{const r=await api.getPack(p,install?gameId:undefined);onAcquired(r.pack,r.version);setNotice(r.version?`${p.title} added to draft v${r.version}.`:`${p.title} added to your library.`);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy('');}
  };
  const newProject=async(t:Template)=>{
    if(busy)return;setBusy(t.name);setError('');try{const g=await api.create(`My ${t.title}`,t.name);navigate(`/g/${g.id}`);}catch(e){setError(e instanceof Error?e.message:String(e));setBusy('');}
  };
  return <section className="content-catalog" aria-label={mode==='market'?'Marketplace catalog':'Starting worlds'}>
    <div className="row wrap"><input type="search" aria-label={mode==='market'?'Search packs':'Search templates'} placeholder={mode==='market'?'Search marketplace':'Search starting worlds'} maxLength={100} value={q} onChange={e=>setQ(e.target.value)}/>{mode==='market'?<Link href="/packs">Manage packs ↗</Link>:<Link href="/create">Full create screen ↗</Link>}</div>
    {error&&<p role="alert" className="bad">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {mode==='market'?(packs===null?<p className="muted">Loading marketplace…</p>:!packs.length?<p className="muted">No packs match.</p>:<div className="content-catalog-grid">{packs.map(p=>{
      const picture=p.assets.find(a=>a.kind!=='sound');const active=selected===p.id,m=assetMetrics(p.assets);
      return <article key={p.id} className="content-catalog-card">
        <button className="content-catalog-select" aria-expanded={active} onClick={()=>setSelected(active?'':p.id)}>{picture?<AssetThumb key={picture.id} asset={picture} origin={origin}/>:<span className="content-thumb">◇</span>}<span><b>{p.title}</b><br/><small>v{p.version} · {p.by} · {p.gets} gets</small><br/><small>{p.assets.length} files · {p.addons.length} add-ons</small></span></button>
        <small>{p.license} · {p.share}% requested share</small>
        {active&&<div className="content-catalog-detail"><p>{p.blurb||'No description.'}</p><p>{TERMS[p.license]??p.license}. {byteLabel(m.bytes)} unique file bytes. {p.share?`${p.share}% requested share; current listing terms.`:'No requested revenue share.'}</p><ul>{p.assets.map(a=><li key={a.id}>{a.name} <small>{a.kind} · {byteLabel(a.size)}</small></li>)}{p.addons.map(a=><li key={`addon:${a.name}`}>{a.title} <small>add-on</small></li>)}</ul><p className="muted">Getting a pack records its terms on the server. Existing acquired terms can differ from the listing. Installing an add-on changes the draft; assets alone do not.</p><div className="row wrap"><button disabled={!!busy} onClick={()=>void acquire(p,false)}>Get into library</button>{owner&&!!p.addons.length&&<button disabled={!!busy} onClick={()=>void acquire(p,true)}>Install add-ons into draft</button>}</div></div>}
      </article>;
    })}</div>):templates===null?<p className="muted">Loading starting worlds…</p>:<><p className="muted">Templates create a separate new project. They do not overwrite this draft.</p><div className="content-catalog-grid">{templates.filter(t=>`${t.title} ${t.blurb} ${t.name}`.toLowerCase().includes(q.toLowerCase())).map(t=><article key={t.name} className="content-catalog-card"><div className="content-template-mark" aria-hidden="true" style={art(t.name)}>{TEMPLATE_ART[t.name]?<img src={TEMPLATE_ART[t.name]} alt="" loading="lazy"/>:t.title.slice(0,1).toUpperCase()}</div><h3>{t.title}</h3><p>{t.blurb||'Starting world'}</p><small>{t.name}</small><button disabled={!!busy} onClick={()=>void newProject(t)}>Create new project</button></article>)}</div></>}
  </section>;
}
