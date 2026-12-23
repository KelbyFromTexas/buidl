// The signature screen: say what to build, pick a starting world, and go straight into the studio.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type Template } from '../api.ts';
import { auth, Cancelled, requireUser, type Config } from '../auth.ts';
import { Cubes } from '../Cubes.tsx';
import { art } from '../GameCards.tsx';
import { navigate, useSearch } from '../router.tsx';
import { runWish } from '../runs.ts';
import { Notice } from '../ui.tsx';
import { clearLaunch, readLaunch, writeLaunch, TEMPLATE_ART, type LaunchMode } from '../creator-state.ts';

const EXAMPLES = [
  'A night race through neon gates with friends',
  'Floating islands with bouncy pads and a hidden treasure',
  'A giant boss with a glowing weak point that needs teamwork',
  'A firefly hunt before the sun comes up',
];

export function Create({ config }: { config: Config }) {
  const {user, restoring} = auth.use();
  if (restoring) return <main className="center" aria-busy="true"><p role="status">Restoring your creator session…</p></main>;
  return <Launchpad config={config} userKey={user?.id ?? 'signed-out'} />;
}

function Launchpad({ config,userKey }: { config:Config;userKey:string }) {
  const account = useRef(userKey); // sign-in during submission keeps this tab's idea
  const launch = useSearch();
  const preselected = new URLSearchParams(launch).get('template');
  const [initial] = useState(()=>readLaunch(account.current));
  const [templates, setTemplates] = useState<Template[]>([]);
  const [mode,setMode] = useState<LaunchMode>(preselected ? 'template' : initial.mode);
  const [template, setTemplate] = useState(preselected ?? initial.template);
  const [title, setTitle] = useState(initial.title);
  const [text, setText] = useState(initial.text);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  const off = config.genie === 'off';
  const chosen = templates.find(t=>t.name === (mode==='manual'?'blank':template));

  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'Create · BUIDL';
    let stale = false;
    api.templates().then((list) => {
      if(stale)return;
      setTemplates(list);
      if(preselected && !list.some(t=>t.name===preselected)) setError('That starting world is no longer available. Choose another one below.');
      setTemplate((t) => (list.some((x) => x.name === t) ? t : (list[0]?.name ?? t)));
    }, e=>{if(!stale)fail(e);});
    return ()=>{stale=true;};
  }, []);
  useEffect(()=>{
    if(preselected && templates.some(t=>t.name===preselected)) { setTemplate(preselected);setMode('template'); }
  },[preselected,templates]);
  useEffect(()=>{
    // Finishing sign-in transfers this form's draft to its newly authenticated account.
    if(account.current==='signed-out' && userKey!=='signed-out') {
      clearLaunch(account.current);
      account.current=userKey;
      if(!submitting.current&&!title&&!text&&!preselected) {
        const previous=readLaunch(userKey);
        setMode(previous.mode);setTemplate(previous.template);setTitle(previous.title);setText(previous.text);
        return;
      }
    }
    writeLaunch(account.current,{mode,template,title,text});
  },[userKey,mode,template,title,text,preselected]);

  // With no model, the starting world is still made; the words stay here rather than being lost.
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!chosen || submitting.current || (mode==='prompt' && (off || !text.trim()))) return;
    submitting.current=true;
    setBusy(true);
    setError('');
    try {
      const creator = await requireUser();
      const game = await api.create(title.trim() || `My ${chosen.title}`, chosen.name);
      const wish = text.trim();
      // Non-AI paths never send prompt text; preserve an unused idea in the tab for later.
      clearLaunch(account.current);
      if (mode==='prompt' || !wish) clearLaunch(creator.id);
      else writeLaunch(creator.id,{mode:'prompt',template:chosen.name,title:'',text:wish});
      navigate(`/g/${game.id}`);
      if (mode==='prompt' && wish && !off) void runWish(game.id, wish);
    } catch (err) {
      fail(err);
      setBusy(false);
      submitting.current=false;
    }
  };

  return (
    <main className="create creator-launchpad">
      <div className="orb">
        <Cubes size={168} state={busy ? 'work' : focused ? 'listening' : 'idle'} label="Genie" />
      </div>
      <h1>What will you BUIDL?</h1>
      <p className="muted">Choose how to start your project. You can change it in Studio.</p>
      <fieldset className="launch-modes"><legend>Start with</legend>
        {([{id:'prompt',name:'Describe with Genie',detail:off?'AI generation is unavailable on this server':'Describe a game and request an AI build.'},{id:'template',name:'Playable starter',detail:'Open an existing starting world. No AI request.'},{id:'manual',name:'Blank world',detail:'Build manually, beginning with an empty scene.'}] as const).map(m=><label className={`launch-mode${mode===m.id?' selected':''}`} key={m.id}><input type="radio" name="launch-mode" value={m.id} checked={mode===m.id} disabled={busy || (m.id==='manual' && templates.length>0 && !templates.some(t=>t.name==='blank'))} onChange={()=>setMode(m.id)} /><span><strong>{m.name}</strong><small>{m.detail}</small></span></label>)}
      </fieldset>
      <form className="composer" onSubmit={submit}>
        {mode==='prompt' && <textarea
          aria-label="Describe your game"
          placeholder="Describe the game you want. Who plays, where they are, what they do."
          rows={4}
          disabled={busy}
          maxLength={2000}
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy) void submit(e); }}
        />}
        {mode!=='prompt' && text.trim() && <p className="launch-note">Your idea is saved in this tab. It will not be sent to Genie when creating this world.</p>}
        <div className="composer-bar">
          <input value={title} maxLength={60} placeholder="Name it (optional)" aria-label="Game name" disabled={busy} onChange={(e) => setTitle(e.target.value)} />
          {mode!=='manual' && <label>
            Starting world
            <select value={template} disabled={busy} onChange={(e) => setTemplate(e.target.value)}>
              {templates.map((t) => <option key={t.name} value={t.name}>{t.title}</option>)}
            </select>
          </label>}
          <span className="spacer" />
          <button className="primary large" disabled={busy || !chosen || (mode==='prompt' && (off || !text.trim()))}>
            {busy ? 'Opening studio…' : mode==='prompt' ? 'Generate game' : 'Create world'}
          </button>
        </div>
      </form>
      {off && <p className="muted">AI generation is unavailable. Choose a playable starter or blank world to create without AI.</p>}
      {mode==='prompt' && !off && <p className="muted">Generation uses the server's AI provider and project budget rules. No AI request until you submit.</p>}
      {error && <Notice bad>{error}</Notice>}
      {mode==='prompt' && <div className="examples" aria-label="Example ideas">
        {EXAMPLES.map((x) => <button type="button" key={x} disabled={busy} onClick={() => setText(x)}>{x}</button>)}
      </div>}
      {mode!=='manual' && <fieldset className="templates launch-templates"><legend>Choose starting world</legend>
        {templates.map((t) => (
          <label key={t.name} className={`card template launch-template${template===t.name?' selected':''}`}>
            <input type="radio" name="starter" checked={template===t.name} value={t.name} disabled={busy} onChange={()=>setTemplate(t.name)} />
            <div className="art" style={art(t.name)}>{TEMPLATE_ART[t.name] && <img src={TEMPLATE_ART[t.name]} alt="" loading="lazy" />}</div>
            <h3>{t.title}</h3>
            <small>{t.blurb}</small>
          </label>
        ))}
      </fieldset>}
      {chosen && <p className="muted">Selected starting world: <strong>{chosen.title}</strong> · {chosen.blurb}</p>}
      {!templates.length && !error && <p role="status" className="muted">Loading starting worlds…</p>}
    </main>
  );
}
