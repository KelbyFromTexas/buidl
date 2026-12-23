// The signature screen: say what to build, pick a starting world, and go straight into the studio.
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { api, type Template } from '../api.ts';
import { Cancelled, requireUser, type Config } from '../auth.ts';
import { Cubes } from '../Cubes.tsx';
import { art } from '../GameCards.tsx';
import { navigate } from '../router.tsx';
import { runWish } from '../runs.ts';
import { Notice } from '../ui.tsx';
import { TEMPLATE_ART } from './Home.tsx';

const EXAMPLES = [
  'A night race through neon gates with friends',
  'Floating islands with bouncy pads and a hidden treasure',
  'A giant boss with a glowing weak point that needs teamwork',
  'A firefly hunt before the sun comes up',
];

export function Create({ config }: { config: Config }) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [template, setTemplate] = useState('blank');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const stage = useRef<HTMLDivElement>(null);
  const off = config.genie === 'off';

  const fail = (e: unknown) => {
    if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
  };
  useEffect(() => {
    document.title = 'Create · BUIDL';
    api.templates().then((list) => {
      setTemplates(list);
      setTemplate((t) => (list.some((x) => x.name === t) ? t : (list[0]?.name ?? t)));
    }, fail);
  }, []);

  // With no model, the starting world is still made; the words stay here rather than being lost.
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const chosen = templates.find((t) => t.name === template);
    if (!chosen) return;
    setBusy(true);
    setError('');
    try {
      await requireUser();
      const game = await api.create(title.trim() || `My ${chosen.title}`, chosen.name);
      const wish = text.trim();
      navigate(`/g/${game.id}`);
      if (wish && !off) void runWish(game.id, wish);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };

  const lean = (e: PointerEvent) => {
    const el = stage.current;
    if (!el) return;
    el.style.setProperty('--x', String(e.clientX / window.innerWidth - 0.5));
    el.style.setProperty('--y', String(e.clientY / window.innerHeight - 0.5));
  };

  return (
    <main className="create" onPointerMove={lean}>
      <div className="orb" ref={stage}>
        <Cubes size={168} state={busy ? 'work' : focused ? 'listening' : 'idle'} label="Genie" />
      </div>
      <h1>What will you BUIDL?</h1>
      <form className="composer" onSubmit={submit}>
        <textarea
          aria-label="Describe your game"
          placeholder="Describe the game you want. Who plays, where they are, what they do."
          rows={4}
          maxLength={2000}
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy) void submit(e); }}
        />
        <div className="composer-bar">
          <input value={title} maxLength={60} placeholder="Name it (optional)" aria-label="Game name" onChange={(e) => setTitle(e.target.value)} />
          <label>
            Starting world
            <select value={template} onChange={(e) => setTemplate(e.target.value)}>
              {templates.map((t) => <option key={t.name} value={t.name}>{t.title}</option>)}
            </select>
          </label>
          <span className="spacer" />
          <button className="primary large" disabled={busy || !templates.length}>
            {busy ? 'Opening studio…' : off || !text.trim() ? 'Create world' : 'Generate game'}
          </button>
        </div>
      </form>
      {off && <p className="muted">Genie has no model configured on this server, so your description will not be built yet. You can still create the world and edit it by hand.</p>}
      {error && <Notice bad>{error}</Notice>}
      <div className="examples" aria-label="Example ideas">
        {EXAMPLES.map((x) => <button type="button" key={x} onClick={() => setText(x)}>{x}</button>)}
      </div>
      <div className="templates" role="radiogroup" aria-label="Starting world">
        {templates.map((t) => (
          <button type="button" role="radio" aria-checked={template === t.name} key={t.name} className="card template" onClick={() => setTemplate(t.name)}>
            <div className="art" style={art(t.name)}>{TEMPLATE_ART[t.name] && <img src={TEMPLATE_ART[t.name]} alt="" loading="lazy" />}</div>
            <h3>{t.title}</h3>
            <small>{t.blurb}</small>
          </button>
        ))}
      </div>
    </main>
  );
}
