// Every creation method starts from the same streamed open field.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Pool, type Template } from '../api.ts';
import { auth, Cancelled, ensureUser, requireUser, startPrivyLogin, type Config, type User } from '../auth.ts';
import { Cubes } from '../Cubes.tsx';
import { FreeWishes } from '../FreeWishes.tsx';
import { OPEN_WORLD_TEMPLATE, OPEN_WORLD_TITLE } from '../../../sdk/starting-world.ts';
import { Link, navigate, useSearch } from '../router.tsx';
import { runWish } from '../runs.ts';
import { Notice } from '../ui.tsx';
import {appendModWish, modLaunchIds, modStarterWish} from '../mod-launch.ts';
import { clearLaunch, launchEntry, launchIdeas, launchRunId, writeLaunch, TEMPLATE_ART, type LaunchMode } from '../creator-state.ts';
import { wishAccess } from '../wish-access.ts';
import { nameFromIdea } from '../idea-name.ts';
import '../sitewide-create-games.css';

export function Create({ config }: { config: Config }) {
  const {user, restoring, session} = auth.use();
  if (restoring) return <main className="center sitewide-state" aria-busy="true"><div className="sitewide-state-card"><Cubes size={62} state="planning" /><p className="sitewide-kicker">My games</p><p role="status">Getting your games ready…</p></div></main>;
  return <Launchpad key={session} config={config} userKey={user?.id ?? 'signed-out'} />;
}

function Launchpad({ config,userKey }: { config:Config;userKey:string }) {
  const account = useRef(userKey); // sign-in during submission keeps this tab's idea
  const launch = useSearch();
  const query = new URLSearchParams(launch);
  const selected = query.get('template');
  const preselected = selected && /^[a-z0-9-]{1,40}$/.test(selected) ? selected : null;
  const off = config.genie === 'off';
  const [initial] = useState(()=>launchEntry(account.current,launch,off));
  const [templates, setTemplates] = useState<Template[]>([]);
  const [mode,setMode] = useState<LaunchMode>(initial.mode);
  const template = OPEN_WORLD_TEMPLATE;
  const [title, setTitle] = useState(initial.title);
  const [text, setText] = useState(initial.text);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [showIdea, setShowIdea] = useState(!!initial.text);
  const [loading, setLoading] = useState(true);
  const [retry,setRetry] = useState(0);
  const [error, setError] = useState('');
  const [modSuggestion,setModSuggestion]=useState<{ids:string[],titles:string[]}|null>(null);
  const [modIssue,setModIssue]=useState('');
  const submitting = useRef(false);
  // Asked before the button is pressed, so that nobody gets a half-made game and then a refusal.
  const {user,mode:signedInWith,privyError} = auth.use();
  const privy = !!config.privyAppId;
  const [pool,setPool] = useState<Pool|null>();
  const [emailLinked,setEmailLinked] = useState<boolean>();
  const asked = useRef(0);
  const focusLine = useRef(false);
  const line = useRef<HTMLParagraphElement>(null);
  const access = wishAccess({off,pool,user,emailLinked,privy});
  const blocked = mode==='prompt' && (access==='needs-email' || access==='used-up');
  const ask = async (who: User|null) => {
    const turn = ++asked.current;
    const [pool,emailLinked] = await Promise.all([
      api.pool().catch(()=>undefined),
      privy && who?.id.startsWith('g_') ? api.email().then(e=>e.linked, ()=>undefined) : undefined,
    ]);
    if(turn===asked.current) { setPool(pool); setEmailLinked(emailLinked); }
    return {pool,emailLinked};
  };
  // again when somebody signs in or adds an email
  useEffect(()=>{setEmailLinked(undefined);void ask(auth.get().user);},[userKey,signedInWith]);
  useEffect(()=>{
    if(focusLine.current && blocked) { focusLine.current=false; line.current?.focus(); }
  },[blocked,busy]);
  // A guest may have to sign out to reach an account that can wish: keep the idea for that too.
  useEffect(()=>{
    if(access==='needs-email') writeLaunch('signed-out',{mode,template,title,text});
    else if(access==='ready' && user) clearLaunch('signed-out');
  },[access,mode,template,title,text]);
  const playInstead = () => { setMode('manual'); setShowIdea(!!text.trim()); };
  const chosen = templates.find(t=>t.name === template);
  const describing = mode==='prompt';
  // a described game left unnamed is called after its idea
  const ideaName = describing && text.trim() ? nameFromIdea(text) : '';

  const chooseIdea = (idea: typeof launchIdeas[number]) => setText(idea.text);
  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'Create · BUIDL';
    let stale = false;
    setLoading(true);
    api.templates().then((list) => {
      if(stale)return;
      setTemplates(list);
      setLoading(false);
      if(!list.some(t=>t.name===OPEN_WORLD_TEMPLATE))setError('The open field is temporarily unavailable. Try again.');
    }, e=>{if(!stale){setLoading(false);fail(e);}});
    return ()=>{stale=true;};
  }, [retry]);
  useEffect(()=>{
    let gone=false;setModSuggestion(null);setModIssue('');
    const ids=modLaunchIds(launch);
    if(!ids.length)return;
    void api.genreMods().then(c=>{
      if(gone)return;
      const selected=ids.map(id=>c.mods.find(m=>m.id===id)).filter(m=>m!==undefined);
      if(selected.length!==ids.length)setModIssue('Some linked mods are no longer available. Only current catalog entries can be added.');
      if(selected.length)setModSuggestion({ids:selected.map(m=>m.id),titles:selected.map(m=>m.title)});
    },()=>{if(!gone)setModIssue('The mod library is unavailable. Your existing idea is unchanged.');});
    return()=>{gone=true;};
  },[launch]);
  const addMods=()=>{
    if(!modSuggestion)return;
    const next=appendModWish(text,modStarterWish(modSuggestion.ids));
    if(next===undefined){setModIssue('Your current idea is too long to append the selected mods. Shorten it first or copy the mod IDs from Mods.');return;}
    setText(next);setShowIdea(true);setModSuggestion(null);setModIssue('Selected mods added to your idea. Nothing has been submitted.');
  };
  useEffect(()=>{
    const requested=new URLSearchParams(launch).get('mode');
    if(requested==='prompt')setMode('prompt');else if(requested==='template'||requested==='manual'||preselected)setMode('manual');
  },[launch,preselected]);
  useEffect(()=>{
    // Finishing sign-in transfers this form's draft to its newly authenticated account.
    if(account.current==='signed-out' && userKey!=='signed-out') {
      clearLaunch(account.current);
      account.current=userKey;
      if(!submitting.current&&!title&&!text) {
        const previous=launchEntry(userKey,launch,off);
        setMode(previous.mode);setTitle(previous.title);setText(previous.text);setShowIdea(!!previous.text);
        return;
      }
    }
    writeLaunch(account.current,{mode,template,title,text});
  },[userKey,mode,template,title,text,preselected]);

  // With no model, the starting world is still made; the words stay here rather than being lost.
  const submit = async (e: FormEvent, planOnly = false) => {
    e.preventDefault();
    if (!chosen || submitting.current || (!planOnly && (blocked || (mode==='prompt' && (off || !text.trim()))))) return;
    submitting.current=true;
    setBusy(true);
    setError('');
    // Nobody has to sign in to start: a guest account is made on the way. Only where the wish itself needs a login is one asked for.
    const asks = mode==='prompt' && !planOnly && access==='sign-in';
    setProgress(asks && !auth.get().user ? 'Sign in to save your game…' : 'Creating your private game…');
    try {
      const creator = asks ? await requireUser() : await ensureUser();
      const session = auth.get().session;
      if(auth.get().user?.id!==creator.id) throw new Error('Your account changed. Sign in again before creating the game.');
      if(mode==='prompt' && !planOnly && access!=='ready') {
        setProgress('Checking your free wishes…');
        const fresh = await ask(creator);
        if(auth.get().session!==session || auth.get().user?.id!==creator.id) throw new Error('Your account changed. Sign in again before creating the game.');
        const now = wishAccess({off,user:creator,privy,...fresh});
        if(now==='needs-email' || now==='used-up') {
          asked.current++; // this answer is the one to show
          setPool(fresh.pool); setEmailLinked(fresh.emailLinked);
          focusLine.current=true; setBusy(false); setProgress(''); submitting.current=false;
          return;
        }
      }
      setProgress('Creating your private game…');
      // Generate the durable run identity first, so failure cannot strand a new project.
      const wishId = mode==='prompt' && !planOnly ? launchRunId() : undefined;
      const game = await api.create(title.trim() || (mode==='prompt' && text.trim() ? nameFromIdea(text) : `My ${chosen.title}`), chosen.name);
      if(auth.get().session!==session || auth.get().user?.id!==creator.id || game.ownerId!==creator.id) throw new Error('Your account changed. Check My games in your original account before trying again.');
      const wish = text.trim();
      // Non-AI paths never send prompt text; preserve an unused idea in the tab for later.
      clearLaunch(account.current);
      clearLaunch('signed-out'); // the copy kept for a guest without email: the idea has its project now
      if ((!planOnly && mode==='prompt') || !wish) clearLaunch(creator.id);
      else writeLaunch(creator.id,{mode:off?'manual':'prompt',template:chosen.name,title:'',text:wish});
      // The initial game is already playable even if the model fails or takes a while.
      // A manual starter carries the unsent concept to Studio; an AI run stores its submitted prompt in the run journal.
      if(wish && (mode!=='prompt'||planOnly)) try { sessionStorage.setItem(`buidl.wish-draft:${creator.id}:${game.id}`,JSON.stringify({text:wish,constraints:''})); } catch {}
      if (wishId && wish && !off) void runWish(game.id, wish, undefined, {runId:wishId,base:game.draft,review:false,context:[],constraints:'',intent:'new-game'});
      navigate(`/g/${game.id}${planOnly?'?studio=adaptive':''}`);
    } catch (err) {
      fail(err);
      setBusy(false);
      setProgress('');
      submitting.current=false;
    }
  };

  // The pieces of the form. Describing a game puts the idea and its button first; the DOM follows what is seen.
  const ideaBox = (describing||showIdea||!!text.trim()) && <label className="sitewide-composer-prompt"><span>{mode==='prompt'?'Game concept':'Your idea (optional, kept for later)'} <small>{text.length}/2000</small></span>
    <textarea
    aria-label="Describe your game"
    placeholder="Describe the game you want. Who plays, where they are, what they do."
    rows={mode==='prompt'?4:3}
    disabled={busy}
    maxLength={2000}
    value={text}
    onFocus={() => setFocused(true)}
    onBlur={() => setFocused(false)}
    onChange={(e) => setText(e.target.value)}
    onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy) void submit(e); }}
  /></label>;
  const projectFields = <div className="composer-bar sitewide-project-fields">
    <label data-tour="name"><span>Game name <small>Optional</small></span><input value={title} maxLength={60} placeholder={ideaName || 'Name it (optional)'} aria-label="Game name" aria-describedby={ideaName && !title.trim() ? 'create-name-note' : undefined} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
      {ideaName && !title.trim() && <small id="create-name-note" className="sitewide-name-note">Left blank, it will be called "{ideaName}". You can change it later.</small>}
    </label>
  </div>;
  const makeButton = <button className="primary large" data-tour="make" disabled={busy || !chosen || blocked || (mode==='prompt' && (off || !text.trim()))} aria-describedby={blocked?'wish-access-line':undefined}>
    {busy ? 'Opening Studio…' : mode!=='prompt' ? 'Create world' : access==='sign-in' ? 'Sign in and generate' : 'Generate game'}
  </button>;
  const planButton = <button type="button" disabled={busy||!chosen} onClick={e=>void submit(e,true)}>Plan a build (no AI)</button>;
  // Only what will really happen: nothing about a build the genie cannot start (the lines above say why).
  const promise = off || blocked ? ''
    : access==='closed' ? 'Your game opens at once and only you can see it. The genie may not be able to build your idea right now.'
    : 'Your game opens at once and only you can see it. The genie then builds your idea while you watch.';
  const builds = describing && !off && !blocked && access!=='closed';
  const genieLine = off ? 'Not available right now' : access==='ready' ? 'Ready to build your idea' : access==='sign-in' ? 'Sign in to let the genie build' : 'Your game-making helper';
  const offLine = 'The genie is not available right now. You can start in the open field and build by hand.';
  const makeStatus = <p className="muted" role="status">{busy?progress:describing?promise:'Opens a world you can play and change right away. The genie is not used.'}</p>;
  return (
    <main className="create creator-launchpad sitewide-create">
      <div className="sitewide-creator-head">
        <div className="sitewide-creator-heading"><p className="sitewide-creator-kicker"><Link href="/games">My games</Link><span aria-hidden="true">/</span> New game</p><h1>What will you BUIDL?</h1><p className="muted">Start playing a world, then shape it into your game. Nothing is published automatically.</p>
          <fieldset className="launch-modes"><legend>Start with</legend>
            {([{id:'prompt',name:'Describe with Genie'},{id:'manual',name:'Build by hand'}] as const).map(m=><label className={`launch-mode${mode===m.id?' selected':''}`} key={m.id} data-tour={m.id==='manual'?'starter':undefined}><input type="radio" name="launch-mode" value={m.id} checked={mode===m.id} disabled={busy} onChange={()=>setMode(m.id)} /><span>{m.name}</span></label>)}
          </fieldset>
          {!describing && <div className="sitewide-quickstart"><button type="submit" form="create-world-form" className="primary large" disabled={busy||!chosen}>{busy?'Opening Studio…':'Create & play now'}</button><span><strong>{chosen?.title??'Loading open field…'}</strong><small>Ready to play · change anything later</small></span></div>}
        </div>
        <div className="sitewide-genie-status"><div className="orb"><Cubes size={70} state={off ? 'sleep' : busy ? 'work' : focused ? 'listening' : 'idle'} label="Genie" /></div><div><strong>Genie</strong><small>{genieLine}</small></div></div>
      </div>
      <div className="sitewide-launch-grid">
        <div className="sitewide-launch-workflow">
      <section className="sitewide-creator-panel sitewide-project-panel" aria-label="Game setup">
      {off && !describing && <div className="sitewide-launch-info muted"><p>{offLine}</p></div>}
      {error && <Notice bad>{error} {!chosen && <button type="button" onClick={()=>{setError('');setRetry(n=>n+1);}}>Retry open field</button>}</Notice>}
      {modSuggestion&&<div className="sitewide-launch-info" aria-label="Selected mod starter"><strong>Selected mods from the library</strong><p>{modSuggestion.titles.join(' · ')}</p><button type="button" disabled={busy} onClick={addMods}>Add selected mods to my idea</button></div>}
      {modIssue&&<p role="status" className="muted">{modIssue}</p>}
      <form id="create-world-form" className="composer sitewide-launch-composer" onSubmit={submit}>
        {describing ? <>
          {ideaBox}
          {off && <div className="sitewide-launch-info muted"><p>{offLine}</p><button type="button" disabled={busy} onClick={playInstead}>Start in the open field instead</button></div>}
          <div className={access==='sign-in'||blocked||(access==='closed'&&!off)?'sitewide-wish-access shown':'sitewide-wish-access'}>
            <p ref={line} id="wish-access-line" tabIndex={-1} aria-live="polite">{
              access==='sign-in' ? 'To let Genie build it, sign in with an email or a wallet. Playing and building by hand work with just a name.'
              : access==='needs-email' ? (privy ? 'You are signed in as a guest. Add an email to make free wishes. Your games stay yours.' : 'Sign in with a wallet to make free wishes.')
              : access==='used-up' ? 'You have used today’s free wishes. Your idea is kept here, or start building by hand now.'
              : ''}</p>
            {access==='needs-email' && privyError && <p className="bad" role="alert">{privyError}</p>}
            {access==='needs-email' && privy && <button type="button" disabled={busy} onClick={startPrivyLogin}>Add an email</button>}
            {(access==='sign-in'||blocked||(access==='closed'&&!off)) && <button type="button" className="quiet" disabled={busy} onClick={playInstead}>Start in the open field instead</button>}
          </div>
          <div className="sitewide-launch-submit">{makeButton}{planButton}{makeStatus}</div>
          {projectFields}
          <FreeWishes pool={pool??null} />
          <p className="sitewide-concept-hint">Tip: describe the player's goal, the controls and how a round ends.</p>
        </> : <>
          {ideaBox}
          {!showIdea && !text.trim() && <button type="button" className="quiet sitewide-idea-toggle" disabled={busy} onClick={()=>setShowIdea(true)}>+ Save an idea for later</button>}
          {text.trim() && <p className="launch-note">Your idea will be waiting in your studio. The genie does not get it while this world is made.</p>}
          {projectFields}
          <div className="sitewide-launch-submit">{makeStatus}{makeButton}{planButton}</div>
        </>}
      </form>
      {describing && !text.trim() && <section className="sitewide-idea-panel"><h3>Need a starting idea?</h3><p className="muted">Use a complete example, then edit it to make it yours.</p><div className="examples" aria-label="Example ideas">
        {launchIdeas.map((idea) => <button type="button" key={idea.title} disabled={busy} onClick={() => chooseIdea(idea)}>{idea.title}</button>)}
      </div></section>}
      <ol className="sitewide-launch-next" aria-label="What happens after creation">
        <li><b>01</b><span><strong>Open your field</strong><small>Your studio opens with a game only you can see.</small></span></li>
        <li><b>02</b><span><strong>{builds?'Watch the genie build':'Make your first change'}</strong><small>{builds?'Keep playing while the genie works.':off?'Use the editor in your studio.':'Use the editor, or ask the genie when she is available.'}</small></span></li>
        <li><b>03</b><span><strong>Test, then share</strong><small>Publish only when you choose.</small></span></li>
      </ol>
      </section></div>
      <aside className="sitewide-creator-panel sitewide-world-panel" aria-label="Open field preview">
        <div className="sitewide-panel-title"><div><h2>{OPEN_WORLD_TITLE}</h2><p className="muted">Every project starts here.</p></div></div>
        <div className="sitewide-world-preview"><div className="art open-world-preview">{TEMPLATE_ART[OPEN_WORLD_TEMPLATE] && <img src={TEMPLATE_ART[OPEN_WORLD_TEMPLATE]} alt="Open field terrain preview" />}</div><div className="sitewide-world-caption"><small>Universal starting world</small><h3>Up to 1,000 square miles</h3><p className="muted">A clean meadow and a streamed landscape about 50.9 km per side. Nearby terrain loads as you move, not the entire map.</p><small>No prebuilt obstacles or objectives.</small></div></div>
        <p className="sitewide-launch-info muted">Name your project, then build anything in Studio. It is open ground to build on, not a finished game.</p>
        {loading && <p role="status" className="muted">Loading open field…</p>}
      </aside>
      </div>
    </main>
  );
}
