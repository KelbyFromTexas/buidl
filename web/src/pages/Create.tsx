// The signature screen: say what to build, pick a starting world, and go straight into the studio.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Template } from '../api.ts';
import { auth, Cancelled, requireUser, type Config } from '../auth.ts';
import { Cubes } from '../Cubes.tsx';
import { art } from '../GameCards.tsx';
import { Link, navigate, useSearch } from '../router.tsx';
import { runWish } from '../runs.ts';
import { Notice } from '../ui.tsx';
import {appendModWish, modLaunchIds, modStarterWish} from '../mod-launch.ts';
import { clearLaunch, launchEntry, launchIdeas, launchRunId, writeLaunch, TEMPLATE_ART, type LaunchMode } from '../creator-state.ts';
import '../sitewide-create-games.css';

export function Create({ config }: { config: Config }) {
  const {user, restoring, session} = auth.use();
  if (restoring) return <main className="center sitewide-state" aria-busy="true"><div className="sitewide-state-card"><Cubes size={62} state="planning" /><p className="sitewide-kicker">Creator workspace</p><p role="status">Restoring your creator session…</p></div></main>;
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
  const [template, setTemplate] = useState(initial.template);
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
  const chosen = templates.find(t=>t.name === (mode==='manual'?'blank':template));

  const chooseIdea = (idea: typeof launchIdeas[number]) => { setText(idea.text); if(loading||templates.some(t=>t.name===idea.template))setTemplate(idea.template); };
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
      if(preselected && !list.some(t=>t.name===preselected)) setError('That starting world is no longer available. Choose another one below.');
      setTemplate((t) => (list.some((x) => x.name === t) ? t : (list[0]?.name ?? t)));
      if(!list.length) setError('No starting worlds are available yet.');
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
    if(preselected && templates.some(t=>t.name===preselected)) { setTemplate(preselected);setMode('template'); }
    else { const requested = new URLSearchParams(launch).get('mode'); if(requested==='template'||requested==='manual'||requested==='prompt')setMode(requested); }
  },[launch,templates]);
  useEffect(()=>{
    // Finishing sign-in transfers this form's draft to its newly authenticated account.
    if(account.current==='signed-out' && userKey!=='signed-out') {
      clearLaunch(account.current);
      account.current=userKey;
      if(!submitting.current&&!title&&!text) {
        const previous=launchEntry(userKey,launch,off);
        setMode(previous.mode);setTemplate(previous.template);setTitle(previous.title);setText(previous.text);setShowIdea(!!previous.text);
        return;
      }
    }
    writeLaunch(account.current,{mode,template,title,text});
  },[userKey,mode,template,title,text,preselected]);

  // With no model, the starting world is still made; the words stay here rather than being lost.
  const submit = async (e: FormEvent, planOnly = false) => {
    e.preventDefault();
    if (!chosen || submitting.current || (!planOnly && mode==='prompt' && (off || !text.trim()))) return;
    submitting.current=true;
    setBusy(true);
    setError('');
    setProgress(auth.get().user ? 'Creating your private project…' : 'Sign in to save your project…');
    try {
      const creator = await requireUser();
      const session = auth.get().session;
      if(auth.get().user?.id!==creator.id) throw new Error('Your account changed. Sign in again before creating the project.');
      setProgress('Creating your private project…');
      // Generate the durable run identity first, so failure cannot strand a new project.
      const wishId = mode==='prompt' && !planOnly ? launchRunId() : undefined;
      const game = await api.create(title.trim() || `My ${chosen.title}`, chosen.name);
      if(auth.get().session!==session || auth.get().user?.id!==creator.id || game.ownerId!==creator.id) throw new Error('Your account changed. Check Projects in your original account before trying again.');
      const wish = text.trim();
      // Non-AI paths never send prompt text; preserve an unused idea in the tab for later.
      clearLaunch(account.current);
      if ((!planOnly && mode==='prompt') || !wish) clearLaunch(creator.id);
      else writeLaunch(creator.id,{mode:off?'template':'prompt',template:chosen.name,title:'',text:wish});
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

  return (
    <main className="create creator-launchpad sitewide-create">
      <div className="sitewide-creator-head">
        <div className="sitewide-creator-heading"><p className="sitewide-creator-kicker"><Link href="/games">Creator workspace</Link><span aria-hidden="true">/</span> New project</p><h1>What will you BUIDL?</h1><p className="muted">Start playing a world, then shape it into your game. Nothing is published automatically.</p>
          {mode==='template' && <div className="sitewide-quickstart"><button type="submit" form="create-world-form" className="primary large" disabled={busy||!chosen}>{busy?'Opening Studio…':'Create & play now'}</button><span><strong>{chosen?.title??'Loading starter…'}</strong><small>No AI request · Customize below</small></span></div>}
        </div>
        <div className="sitewide-genie-status"><div className="orb"><Cubes size={70} state={off ? 'sleep' : busy ? 'work' : focused ? 'listening' : 'idle'} label="Genie" /></div><div><strong>Genie</strong><small>{off ? 'AI unavailable · manual creation works' : 'AI provider configured · requests use budget rules'}</small></div></div>
      </div>
      <div className="sitewide-launch-grid">
        <div className="sitewide-launch-workflow">
      <section className="sitewide-creator-panel sitewide-method-panel" aria-label="Starting method">
      <div className="sitewide-panel-title"><span className="sitewide-section-index" aria-hidden="true">01</span><div><h2>Creation method</h2><p className="muted">Choose your starting point.</p></div></div>
      <fieldset className="launch-modes"><legend>Start with</legend>
        {([{id:'prompt',name:'Describe with Genie',detail:off?'AI generation is unavailable on this server':'Describe a game and request an AI build.',label:'GENIE'},{id:'template',name:'Playable starter',detail:'Fastest route into Studio. No AI request.',label:'PLAY NOW'},{id:'manual',name:'Blank world',detail:'Build manually, beginning with the arena.',label:'MANUAL'}] as const).map(m=><label className={`launch-mode${mode===m.id?' selected':''}`} key={m.id}><input type="radio" name="launch-mode" value={m.id} checked={mode===m.id} disabled={busy || (m.id==='manual' && templates.length>0 && !templates.some(t=>t.name==='blank'))} onChange={()=>setMode(m.id)} /><span className="launch-mode-copy"><small className="sitewide-mode-tag" aria-hidden="true">{m.label}</small><strong>{m.name}</strong><small>{m.detail}</small></span></label>)}
      </fieldset></section>
      <section className="sitewide-creator-panel sitewide-project-panel" aria-label="Project setup">
        <div className="sitewide-panel-title"><span className="sitewide-section-index" aria-hidden="true">02</span><div><h2>Project setup</h2><p className="muted">{mode==='prompt'?'Set the idea that Genie will work on.':'Name your world and open the editor.'}</p></div></div>
      {off && <div className="sitewide-launch-info muted"><p>AI generation is unavailable. Choose a playable starter or blank world to create without AI.</p>{mode==='prompt'&&<button type="button" disabled={busy} onClick={()=>{setMode('template');setShowIdea(!!text.trim());}}>Switch to playable starter</button>}</div>}
      {error && <Notice bad>{error} {!templates.length && <button type="button" onClick={()=>{setError('');setRetry(n=>n+1);}}>Retry worlds</button>}</Notice>}
      {modSuggestion&&<div className="sitewide-launch-info" aria-label="Selected mod starter"><strong>Selected mods from the library</strong><p>{modSuggestion.titles.join(' · ')}</p><button type="button" disabled={busy} onClick={addMods}>Add selected mods to my idea</button></div>}
      {modIssue&&<p role="status" className="muted">{modIssue}</p>}
      <form id="create-world-form" className="composer sitewide-launch-composer" onSubmit={submit}>
        {(mode==='prompt'||showIdea||!!text.trim()) && <label className="sitewide-composer-prompt"><span>{mode==='prompt'?'Game concept':'Saved idea (optional, no AI request)'} <small>{text.length}/2000</small></span>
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
        /></label>}
        {mode==='prompt' && <p className="sitewide-concept-hint">Tip: describe the player's goal, the controls and how a round ends.</p>}
        {mode!=='prompt' && !showIdea && !text.trim() && <button type="button" className="quiet sitewide-idea-toggle" disabled={busy} onClick={()=>setShowIdea(true)}>+ Save an idea for later</button>}
        {mode!=='prompt' && text.trim() && <p className="launch-note">Your idea will be available in the Studio composer. It will not be sent to Genie when creating this world.</p>}
        <div className="composer-bar sitewide-project-fields">
          <label><span>Game name <small>Optional</small></span><input value={title} maxLength={60} placeholder="Name it (optional)" aria-label="Game name" disabled={busy} onChange={(e) => setTitle(e.target.value)} /></label>
          {mode!=='manual' && <label>
            <span>Starting world</span>
            <select aria-label="Starting world" value={template} disabled={busy} onChange={(e) => setTemplate(e.target.value)}>
              {templates.map((t) => <option key={t.name} value={t.name}>{t.title}</option>)}
            </select>
          </label>}
        </div>
        <div className="sitewide-launch-submit">
          <p className="muted" role="status">{busy?progress:mode==='prompt'?'Creates a private playable starter and submits one AI request under the project budget rules.':'Opens a playable world in Studio. No AI request.'}</p>
          <button className="primary large" disabled={busy || !chosen || (mode==='prompt' && (off || !text.trim()))}>
            {busy ? 'Opening Studio…' : mode==='prompt' ? 'Generate game' : 'Create world'}
          </button>
          <button type="button" disabled={busy||!chosen} onClick={e=>void submit(e,true)}>Plan a build (no AI)</button>
        </div>
      </form>
      {mode==='prompt' && !text.trim() && <section className="sitewide-idea-panel"><h3>Need a starting idea?</h3><p className="muted">Use a complete example, then edit it to make it yours.</p><div className="examples" aria-label="Example ideas">
        {launchIdeas.map((idea) => <button type="button" key={idea.title} disabled={busy} onClick={() => chooseIdea(idea)}>{idea.title}</button>)}
      </div></section>}
      <ol className="sitewide-launch-next" aria-label="What happens after creation">
        <li><b>01</b><span><strong>Play your starting world</strong><small>Studio opens a private preview.</small></span></li>
        <li><b>02</b><span><strong>{mode==='prompt'?'Follow the Genie build':'Make your first change'}</strong><small>{mode==='prompt'?'Keep playing while Genie works.':'Use the editor, or send an idea when AI is available.'}</small></span></li>
        <li><b>03</b><span><strong>Test, then share</strong><small>Publish only when you choose.</small></span></li>
      </ol>
      </section></div>
      <aside className="sitewide-creator-panel sitewide-world-panel" aria-label="Starting world preview">
        <div className="sitewide-panel-title"><span className="sitewide-section-index" aria-hidden="true">03</span><div><h2>Starting world</h2><p className="muted">{mode==='manual'?'A basic arena, ready for your own design.':'Choose the foundation for your project.'}</p></div></div>
        {chosen && <div className="sitewide-world-preview"><div className="art" style={art(chosen.name)}>{TEMPLATE_ART[chosen.name] && <img src={TEMPLATE_ART[chosen.name]} alt="" />}</div><div className="sitewide-world-caption"><small>Selected starting world</small><h3>{chosen.title}</h3><p className="muted">{chosen.blurb}</p><small className="sitewide-art-caption">Illustrative starter artwork</small></div></div>}
      {mode!=='manual' && <fieldset className="templates launch-templates"><legend>Choose starting world</legend>
        {templates.map((t) => (
          <label key={t.name} className={`card template launch-template${template===t.name?' selected':''}`}>
            <input type="radio" name="starter" checked={template===t.name} value={t.name} disabled={busy} onChange={()=>setTemplate(t.name)} />
            <div className="art" style={art(t.name)}>{TEMPLATE_ART[t.name] && <img src={TEMPLATE_ART[t.name]} alt="" loading="lazy" />}</div>
            <div className="sitewide-template-copy"><h3>{t.title}</h3><small>{t.blurb}</small></div>
          </label>
        ))}
      </fieldset>}
      {mode==='manual' && chosen && <p className="sitewide-launch-info muted">Create without AI. The visual world editor, assets and code tools are available after you open Studio.</p>}
      {loading && <p role="status" className="muted">Loading starting worlds…</p>}
      </aside>
      </div>
    </main>
  );
}
