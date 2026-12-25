import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {api,socialRequest,type Game} from '../api.ts';
import {auth,Cancelled,requireUser} from '../auth.ts';
import {Link,useSearch} from '../router.tsx';
import './chat.css';

type ChatMessage={id:string;author:{id:string;name:string};text:string;at:number;mine:boolean};
type ChatHistory={messages:ChatMessage[];canSend:boolean;canModerate?:boolean;title?:string};
type Conversation={playerId:string;name:string|null;at:number;canSend:boolean};
type Report={id:string;messageId:string;kind:'game'|'private';reason:string;at:number;status:'recorded'|'open'|'hidden'|'dismissed'};
type ModerationReport=Report&{message:{id:string;author:{id:string;name:string};text:string}};
const reasons=[['harassment','Harassment or bullying'],['spam','Spam or scams'],['threat','Threat or intimidation'],['sexual','Sexual content'],['privacy','Private information'],['other','Other abuse']] as const;
const errorText=(e:unknown)=>e instanceof Error?e.message:'Something went wrong.';
const stamp=(at:number)=>new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const endpoint=(kind:'game'|'private',id:string)=>'chat/'+kind+'/'+encodeURIComponent(id);
const validCode=(code:string)=>/^[A-Za-z0-9_.:-]{1,128}$/.test(code);
const POLL_MS=8000;

function SignInChat(){
  const [message,setMessage]=useState('');
  return <div className="social-chat-empty">
    <p>Sign in to take part in game channels or private conversations.</p>
    <button type="button" className="primary" onClick={()=>void requireUser().catch(e=>{if(!(e instanceof Cancelled))setMessage(errorText(e));})}>Sign in for chat</button>
    {message&&<p role="alert" className="social-chat-error">{message}</p>}
  </div>;
}
function mutedKey(account:string,game:string){return 'pump:game-chat-muted:'+account+':'+game;}
function readMuted(account:string,game:string):string[]{
  try{
    const raw=JSON.parse(localStorage.getItem(mutedKey(account,game))??'[]');
    return Array.isArray(raw)?raw.filter((x):x is string=>typeof x==='string'&&validCode(x)).slice(0,100):[];
  }catch{return [];}
}

function ReportControl({message,session,onDone}:{message:ChatMessage;session:number;onDone:(text:string)=>void}){
  const [opened,setOpened]=useState(false),[reason,setReason]=useState<(typeof reasons)[number][0]>('harassment'),[busy,setBusy]=useState(false);
  async function report(){
    setBusy(true);
    try{
      await socialRequest<{report:Report}>('chat/report/'+encodeURIComponent(message.id),{reason});
      if(auth.get().session===session){setOpened(false);onDone('Report recorded. Private reports are not a staffed review or an emergency response.');}
    }catch(e){if(auth.get().session===session)onDone(errorText(e));}
    finally{if(auth.get().session===session)setBusy(false);}
  }
  return <>
    <button type="button" className="social-chat-small" aria-expanded={opened} onClick={()=>setOpened(o=>!o)} disabled={busy}>Report</button>
    {opened&&<div className="social-chat-report-form">
      <label>Report reason<select value={reason} onChange={e=>setReason(e.target.value as typeof reason)} disabled={busy}>{reasons.map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
      <button type="button" disabled={busy} onClick={()=>void report()}>{busy?'Recording…':'Record report'}</button>
      <button type="button" disabled={busy} onClick={()=>setOpened(false)}>Cancel</button>
    </div>}
  </>;
}

function Moderation({gameId,session,onHidden}:{gameId:string;session:number;onHidden:()=>void}){
  const [open,setOpen]=useState(false),[reports,setReports]=useState<ModerationReport[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const load=useCallback(async()=>{
    try{
      const data=await socialRequest<{reports:ModerationReport[]}>('chat/moderation/'+encodeURIComponent(gameId));
      if(auth.get().session===session){setReports(data.reports);setError('');}
    }catch(e){if(auth.get().session===session){setReports([]);setError(errorText(e));}}
  },[gameId,session]);
  useEffect(()=>{if(open)void load();},[open,load]);
  async function resolveReport(reportId:string,action:'hide'|'dismiss'){
    if(action==='hide'&&!window.confirm('Hide this reported public message from everyone in the game channel?'))return;
    setBusy(true);
    try{
      await socialRequest('chat/moderation/'+encodeURIComponent(gameId)+'/'+encodeURIComponent(reportId),{action});
      if(auth.get().session===session){await load();onHidden();}
    }catch(e){if(auth.get().session===session)setError(errorText(e));}
    finally{if(auth.get().session===session)setBusy(false);}
  }
  return <section className="social-chat-moderation">
    <button className="social-chat-small" type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Close':'Game owner'} moderation</button>
    {open&&<>
      <p className="social-chat-muted">Open reports in this public game channel only. Reporter identities are not shown. These are tools for the game owner; a staffed moderation service is not implied.</p>
      <button type="button" onClick={()=>void load()}>Refresh reports</button>
      {error&&<p role="alert" className="social-chat-error">{error}</p>}
      {!reports.length&&!error&&<p>No open game reports.</p>}
      <ul className="social-chat-list">{reports.map(r=><li key={r.id} className="social-chat-message">
        <strong>{r.message.author.name}</strong><span>{stamp(r.at)} · {reasons.find(x=>x[0]===r.reason)?.[1]??r.reason}</span>
        <p>{r.message.text}</p>
        <div className="social-chat-actions">
          <button type="button" onClick={()=>void resolveReport(r.id,'hide')} disabled={busy}>Hide message</button>
          <button type="button" onClick={()=>void resolveReport(r.id,'dismiss')} disabled={busy}>Dismiss report</button>
        </div>
      </li>)}</ul>
    </>}
  </section>;
}

function ChatPanel({kind,id,account,session,onChanged}:{kind:'game'|'private';id:string;account:string;session:number;onChanged?:()=>void}){
  const [data,setData]=useState<ChatHistory|null>(null),[draft,setDraft]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [sending,setSending]=useState(false),[muted,setMuted]=useState<string[]>(()=>kind==='game'?readMuted(account,id):[]);
  const mounted=useRef(true),serial=useRef(0),scroll=useRef<HTMLDivElement|null>(null),followEnd=useRef(true);
  const channel=endpoint(kind,id);
  const load=useCallback(async()=>{
    const request=++serial.current;
    try{
      const result=await socialRequest<ChatHistory>(channel);
      if(mounted.current&&request===serial.current&&auth.get().session===session){setData(result);setError('');}
    }catch(e){
      if(mounted.current&&request===serial.current&&auth.get().session===session){setData(null);setError(errorText(e));}
    }
  },[channel,session]);
  useEffect(()=>{
    mounted.current=true;void load();
    const timer=setInterval(()=>{if(document.visibilityState!=='hidden')void load();},POLL_MS);
    const refresh=()=>{if(document.visibilityState==='visible')void load();};
    document.addEventListener('visibilitychange',refresh);
    return()=>{mounted.current=false;serial.current++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[load]);
  function updateMute(next:string[]){
    setMuted(next);
    try{localStorage.setItem(mutedKey(account,id),JSON.stringify(next));}catch{/* Local preference is optional. */}
  }
  async function block(author:ChatMessage['author']){
    if(!window.confirm('Block '+author.name+'? Their public messages and private conversation will be hidden, and private messages between you will be unavailable.'))return;
    try{
      await socialRequest('profiles/block',{target:author.id});
      if(mounted.current&&auth.get().session===session){
        setData(previous=>previous?{...previous,messages:previous.messages.filter(m=>m.author.id!==author.id),canSend:kind==='private'?false:previous.canSend}:null);
        setNotice('Player blocked. Manage blocked players on your profile.');
        onChanged?.();void load();
      }
    }catch(e){if(mounted.current&&auth.get().session===session)setNotice(errorText(e));}
  }
  async function send(e:FormEvent){
    e.preventDefault();const value=draft.trim();
    if(!value||sending||!data?.canSend)return;
    setSending(true);setNotice('');
    try{
      const {message}=await socialRequest<{message:ChatMessage}>(channel,{text:value});
      if(mounted.current&&auth.get().session===session){
        setDraft(current=>current.trim()===value?'':current);
        serial.current++; // a previous GET must not erase the accepted message
        setData(old=>old?{...old,messages:[...old.messages.filter(m=>m.id!==message.id),message].slice(-100)}:old);
        onChanged?.();void load();
      }
    }catch(e){if(mounted.current&&auth.get().session===session)setNotice(errorText(e));}
    finally{if(mounted.current&&auth.get().session===session)setSending(false);}
  }
  const visible=data?.messages.filter(m=>!muted.includes(m.author.id))??[];
  const latest=visible.at(-1)?.id;
  useEffect(()=>{if(followEnd.current&&scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[latest]);
  return <section className="social-chat-panel" aria-label={kind==='game'?'Public game conversation':'Private conversation'}>
    <div className="social-chat-heading">
      <div>
        <p className="social-chat-eyebrow">{kind==='game'?'PUBLIC GAME CHANNEL':'PRIVATE CONVERSATION'}</p>
        <h3>{kind==='game'?(data?.title??'Game chat'):'Direct messages'}</h3>
        <p className="social-chat-muted">{kind==='game'?'Your display name and public player ID appear with messages. Any signed-in member can read this listed game channel.':'Only this conversation’s participants can access its messages. Sending requires the recipient’s contact opt-in; blocking prevents messages in either direction.'}</p>
      </div>
      <button type="button" className="social-chat-small" onClick={()=>void load()}>Refresh</button>
    </div>
    {kind==='game'&&muted.length>0&&<div className="social-chat-muted-controls">
      <span>{muted.length} player{muted.length===1?'':'s'} muted on this device in this game.</span>
      <button type="button" onClick={()=>updateMute([])}>Unmute all here</button>
    </div>}
    {error&&<p role="alert" className="social-chat-error">{error}</p>}
    {!data&&!error&&<p role="status" className="social-chat-muted">Loading conversation…</p>}
    {data&&<div ref={scroll} onScroll={e=>{const el=e.currentTarget;followEnd.current=el.scrollHeight-el.scrollTop-el.clientHeight<80;}} className="social-chat-scroll" tabIndex={0} aria-label="Messages, oldest to newest">
      {!visible.length&&<p className="social-chat-empty">No visible messages yet.</p>}
      <ol className="social-chat-list" aria-label="Message history">{visible.map(m=><li className={'social-chat-message'+(m.mine?' social-chat-message-mine':'')} key={m.id}>
        <div className="social-chat-message-head">
          <strong title={'Player code: '+m.author.id}>{m.mine?'You':m.author.name}</strong>
          <time dateTime={new Date(m.at).toISOString()}>{stamp(m.at)}</time>
        </div>
        <p>{m.text}</p>
        {!m.mine&&<div className="social-chat-actions">
          <ReportControl message={m} session={session} onDone={setNotice}/>
          {kind==='game'&&<button type="button" className="social-chat-small" onClick={()=>updateMute([...new Set([...muted,m.author.id])].slice(-100))}>Mute here</button>}
          <button type="button" className="social-chat-small" onClick={()=>void block(m.author)}>Block</button>
          {kind==='game'&&<Link href={'/players?code='+encodeURIComponent(m.author.id)} className="social-chat-small">Player profile</Link>}
        </div>}
      </li>)}</ol>
    </div>}
    {notice&&<p role="status" className="social-chat-note">{notice}</p>}
    {data?.canSend?<form className="social-chat-compose" onSubmit={send}>
      <label htmlFor={'chat-text-'+kind+'-'+id}>Message <span className="social-chat-muted">{draft.length}/500</span></label>
      <textarea id={'chat-text-'+kind+'-'+id} rows={2} value={draft} maxLength={500} onChange={e=>setDraft(e.target.value)} placeholder="Write a message…" disabled={sending}/>
      <button type="submit" disabled={sending||!draft.trim()} className="primary">{sending?'Sending…':'Send'}</button>
    </form>:data&&<p className="social-chat-muted">This conversation is read-only. The other player must opt into contact to receive new messages.</p>}
    {kind==='game'&&data?.canModerate&&<Moderation gameId={id} session={session} onHidden={()=>void load()}/>}
    <p className="social-chat-foot">Messages are available for up to 30 days, with history and storage limits. Reports may retain a copy of the message for up to 90 days from reporting. Expired rows are removed on server startup and periodic cleanup. Backup copies are handled separately by the server operator. Links and markup are displayed as plain text. Chat refreshes periodically while this panel is open.</p>
  </section>;
}

/** Embedded in a public game play surface. Closed by default so gameplay does not
 * create chat requests in the background. Account/session changes remount the history. */
export function GameChat({gameId}:{gameId:string}){
  const {user,session,restoring}=auth.use();
  const [open,setOpen]=useState(false);
  return <aside className="social-chat-embed" aria-label="Game chat">
    <button type="button" className="social-chat-toggle" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{open?'Close game chat':'Open game chat'}</button>
    {open&&(restoring?<p role="status">Checking sign-in…</p>:user?<ChatPanel key={session+':'+gameId} kind="game" id={gameId} account={user.id} session={session}/>:<SignInChat/>)}
  </aside>;
}

function PublicChannels({account,session,initialGame}:{account:string;session:number;initialGame?:string}){
  const [games,setGames]=useState<Game[]>([]),[game,setGame]=useState(initialGame??''),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    void api.games().then(result=>{
      if(!active||auth.get().session!==session)return;
      const choices=result.filter(g=>g.live!==null&&!g.unlisted);
      setGames(choices);setGame(current=>choices.some(g=>g.id===current)?current:'');
    }).catch(e=>{if(active&&auth.get().session===session)setError(errorText(e));});
    return()=>{active=false;};
  },[session]);
  return <>
    <div className="social-chat-select">
      <label>Choose a listed public game<select value={game} onChange={e=>setGame(e.target.value)}><option value="">Select a game</option>{games.map(g=><option key={g.id} value={g.id}>{g.title}</option>)}</select></label>
      {error&&<p role="alert" className="social-chat-error">{error}</p>}
    </div>
    {game?<ChatPanel key={session+':game:'+game} kind="game" id={game} account={account} session={session}/>:<p className="social-chat-empty">Select a public game to open its channel. You can also open chat on that game’s play page.</p>}
  </>;
}
function PrivateChannels({account,session,initialPeer}:{account:string;session:number;initialPeer?:string}){
  const [conversations,setConversations]=useState<Conversation[]>([]),[peer,setPeer]=useState(initialPeer&&validCode(initialPeer)&&initialPeer!==account?initialPeer:'');
  const [code,setCode]=useState(''),[error,setError]=useState('');
  const load=useCallback(async()=>{
    try{
      const data=await socialRequest<{conversations:Conversation[]}>('chat/private');
      if(auth.get().session===session){setConversations(data.conversations);setError('');}
    }catch(e){if(auth.get().session===session){setConversations([]);setError(errorText(e));}}
  },[session]);
  useEffect(()=>{
    void load();const timer=setInterval(()=>{if(document.visibilityState!=='hidden')void load();},POLL_MS);
    return()=>clearInterval(timer);
  },[load]);
  function open(e:FormEvent){
    e.preventDefault();const value=code.trim();
    if(!validCode(value)||value===account){setError('Enter a valid, different player code.');return;}
    setPeer(value);setCode('');setError('');
  }
  return <div className="social-chat-private-layout">
    <aside className="social-chat-conversations">
      <h3>Conversations</h3>
      <form className="social-chat-code" onSubmit={open}>
        <label>Contact-enabled player code<input value={code} onChange={e=>setCode(e.target.value)} maxLength={128} placeholder="Player code"/></label>
        <button type="submit" disabled={!code.trim()}>Open conversation</button>
      </form>
      <p className="social-chat-muted">Find opted-in players in the <Link href="/players">player directory</Link>. A public message does not automatically grant permission to send a private message.</p>
      {error&&<p role="alert" className="social-chat-error">{error}</p>}
      <button type="button" className="social-chat-small" onClick={()=>void load()}>Refresh conversations</button>
      <ul className="social-chat-conversation-list">{conversations.map(c=><li key={c.playerId}>
        <button type="button" className={peer===c.playerId?'social-chat-active':''} aria-pressed={peer===c.playerId} onClick={()=>setPeer(c.playerId)}>
          <strong>{c.name??c.playerId}</strong><span>{stamp(c.at)}{c.canSend?'':' · Read only'}</span>
        </button>
      </li>)}</ul>
      {!conversations.length&&<p className="social-chat-muted">No recent private conversations.</p>}
    </aside>
    <div className="social-chat-private-body">{peer?<ChatPanel key={session+':private:'+peer} kind="private" id={peer} account={account} session={session} onChanged={()=>void load()}/>:<p className="social-chat-empty">Choose an existing conversation or enter an opted-in player code.</p>}</div>
  </div>;
}
function MyReports({session}:{session:number}){
  const [reports,setReports]=useState<Report[]>([]),[error,setError]=useState('');
  const load=useCallback(async()=>{
    try{const result=await socialRequest<{reports:Report[]}>('chat/reports');if(auth.get().session===session){setReports(result.reports);setError('');}}
    catch(e){if(auth.get().session===session){setReports([]);setError(errorText(e));}}
  },[session]);
  useEffect(()=>{void load();},[load]);
  return <section className="social-chat-panel">
    <h3>My report receipts</h3>
    <p className="social-chat-muted">Receipts are visible only to you. Public game reports are available to that game’s owner. Private-message reports are stored without claiming a staffed review or a guaranteed response. For immediate safety, block the account and leave the conversation.</p>
    <button type="button" onClick={()=>void load()}>Refresh reports</button>
    {error&&<p role="alert" className="social-chat-error">{error}</p>}
    <ol className="social-chat-list">{reports.map(r=><li key={r.id} className="social-chat-message">
      <strong>{r.kind==='game'?'Public game':'Private message'} report</strong>
      <p>{reasons.find(x=>x[0]===r.reason)?.[1]??r.reason} · {r.status==='recorded'?'Recorded (no staffed review)':r.status==='open'?'Open for game owner':r.status==='hidden'?'Message hidden':'Dismissed by game owner'}</p>
      <time dateTime={new Date(r.at).toISOString()}>{stamp(r.at)}</time>
    </li>)}</ol>
    {!reports.length&&!error&&<p className="social-chat-empty">No recent report receipts.</p>}
  </section>;
}
function ChatWorkspace({account,session,initialPeer,initialGame}:{account:string;session:number;initialPeer?:string;initialGame?:string}){
  const [tab,setTab]=useState<'game'|'private'|'reports'>(initialPeer?'private':'game');
  return <>
    <div className="social-chat-tabs" role="group" aria-label="Chat sections">
      <button type="button" aria-pressed={tab==='game'} onClick={()=>setTab('game')}>Game channels</button>
      <button type="button" aria-pressed={tab==='private'} onClick={()=>setTab('private')}>Private messages</button>
      <button type="button" aria-pressed={tab==='reports'} onClick={()=>setTab('reports')}>My reports</button>
    </div>
    {tab==='game'?<PublicChannels account={account} session={session} initialGame={initialGame}/>:tab==='private'?<PrivateChannels account={account} session={session} initialPeer={initialPeer}/>:<MyReports session={session}/>}
  </>;
}
export function SocialChat(){
  const {user,session,restoring}=auth.use();
  const search=useSearch(),params=new URLSearchParams(search);
  const initialPeer=params.get('player')??undefined,initialGame=params.get('game')??undefined;
  useEffect(()=>{document.title='Chat · Pump Engine';},[]);
  return <main className="home social-chat-page">
    <header className="social-chat-page-hero">
      <p className="social-chat-eyebrow">PUMP ENGINE COMMUNITY</p>
      <h1>Chat<span aria-hidden="true">.</span></h1>
      <p>Join game-specific conversations, message players who have opted into contact, and use mute, block and report controls.</p>
      <Link href="/players">Browse players and contact settings ↗</Link>
    </header>
    {restoring?<p role="status">Checking sign-in…</p>:user?<ChatWorkspace key={session+':'+search} account={user.id} session={session} initialPeer={initialPeer} initialGame={initialGame}/>:<SignInChat/>}
  </main>;
}
