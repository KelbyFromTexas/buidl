import { useState, type FormEvent } from 'react';
import { api, type Game } from './api.ts';
import { auth } from './auth.ts';
import { genres,modes,styles,readDiscovery,type DiscoveryMetadata as Metadata,type Genre,type Mode,type Style } from '../../sdk/discovery.ts';
import { Notice } from './ui.tsx';

/** Owner-curated categories classify the published game, not its room limit or inferred content. */
export function DiscoveryMetadata({game,disabled,onSaved}:{game:Game;disabled?:boolean;onSaved?():void}) {
  const {user}=auth.use();
  const [value,setValue]=useState<Metadata>(()=>readDiscovery(game.discovery));
  const [busy,setBusy]=useState(false),[result,setResult]=useState(''),[error,setError]=useState('');
  if(user?.id!==game.ownerId)return null;
  const submit=async(e:FormEvent)=>{
    e.preventDefault();if(busy||disabled)return;setBusy(true);setResult('');setError('');
    try{const saved=await api.details(game.id,{discovery:Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined))});setValue(readDiscovery(saved.discovery));setResult('Discovery categories saved.');onSaved?.();}catch(e){setError(e instanceof Error?e.message:'Could not save discovery categories');}finally{setBusy(false);}
  };
  const blocked=busy||disabled;
  return <form className="creator-metadata" onSubmit={submit}>
    <h3>Discovery categories</h3><p className="muted">Optional labels you choose for your game. Only published, listed games appear in Discover. Changes to these labels take effect immediately for a live game.</p>
    <label>Genre<select value={value.genre??''} disabled={blocked} onChange={e=>setValue(v=>({...v,genre:e.target.value as Genre||undefined}))}><option value="">Not specified</option>{Object.entries(genres).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>Presentation style<select value={value.style??''} disabled={blocked} onChange={e=>setValue(v=>({...v,style:e.target.value as Style||undefined}))}><option value="">Not specified</option>{Object.entries(styles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <fieldset disabled={blocked}><legend>Supported game modes</legend>{Object.entries(modes).map(([k,v])=><label className="check" key={k}><input type="checkbox" checked={value.modes?.includes(k as Mode)??false} onChange={e=>setValue(old=>({...old,modes:e.target.checked?[...(old.modes??[]),k as Mode]:(old.modes??[]).filter(m=>m!==k)}))}/>{v}</label>)}</fieldset>
    <div className="project-actions"><button className="primary" disabled={blocked}>Save categories</button><button type="button" disabled={blocked} onClick={()=>setValue({})}>Clear selection</button></div>
    {result&&<p role="status">{result}</p>}{error&&<Notice bad>{error}</Notice>}
  </form>;
}
