import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, playPath, type Asset, type Game, type Playtest, type Team, type Version } from '../api.ts';
import { auth, playerFor, type Config } from '../auth.ts';
import { Assets } from '../Assets.tsx';
import { Builders, HereNow, LiveFrame } from '../Builders.tsx';
import { useTeam } from '../team.ts';
import { Editor } from '../Editor.tsx';
import { forgetPlace, GameFrame, type EditLink, type FrameError } from '../GameFrame.tsx';
import { Cubes, type CubeState } from '../Cubes.tsx';
import { HostingPanel } from '../Multiplayer.tsx';
import { Budget } from '../Budget.tsx';
import { CodeEditor } from '../CodeEditor.tsx';
import { Inspector, type Line } from '../Inspector.tsx';
import { errorWish, type Inspection } from '../protocol.ts';
import { consumeLive, idle, runs, runWish } from '../runs.ts';
import { Link, navigate } from '../router.tsx';
import { fromLink } from '../Launch.tsx';
import { Token } from '../Token.tsx';
import { Steps, usePlan } from '../Steps.tsx';
import { Notice, ShareLink } from '../ui.tsx';
import { WishBoard } from '../WishBoard.tsx';
import { justDeleted } from './Home.tsx';

const IDEAS = [
  'Turn the ground into floating islands with bouncy pads',
  'Add a giant boss with a glowing weak point',
  'Make it a night race with neon gates',
  'Collect fireflies before the sun comes up',
];
const MAX_WISH = 2000;
type Drawer = 'history' | 'board' | 'test' | 'details' | 'code' | 'inspect' | 'edit' | 'assets' | 'token' | 'budget' | 'builders' | 'multiplayer' | null;

export function Studio({ config, id }: { config: Config; id: string }) {
  const { user, restoring } = auth.use();
  const run = runs.use()[id] ?? idle;
  const [game, setGame] = useState<Game | null>(null);
  const [team, setTeam] = useState<Team | null>(null); // null: not one of its builders
  const [suggested, setSuggested] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [draftKey, setDraftKey] = useState('');
  const [error, setError] = useState('');
  const [drawer, setDrawer] = useState<Drawer>(() => (fromLink().launch ? 'token' : null));
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState('');
  const [reload, setReload] = useState(0);
  const [frameErrors, setFrameErrors] = useState<FrameError[]>([]);
  const [paused, setPaused] = useState(false);
  const [players, setPlayers] = useState(0);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = usePlan(id);
  const [planning, setPlanning] = useState(false);
  const [report, setReport] = useState<Playtest | 'playing' | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const lineKey = useRef(0);
  const [place, setPlace] = useState<Asset | null>(null); // on its way from the library into the world
  const [link] = useState<EditLink>(() => ({ onScene() {}, onLayout() {}, onUndo() {} }));
  const input = useRef<HTMLTextAreaElement>(null);
  const owner = !!game && user?.id === game.ownerId;
  const builds = !!team;
  const wishes = owner || (!!team?.wishes?.left && config.genie !== 'off'); // a builder who cannot wish can still suggest
  const request = useRef(0);

  const restart = () => {
    setFrameErrors([]);
    setReload((r) => r + 1);
  };
  const refresh = useCallback(async () => {
    const seq = ++request.current;
    try {
      const g = await api.game(id);
      const t = auth.get().user ? await api.team(id) : null;
      if (seq !== request.current) return;
      setError('');
      setTeam(t);
      setGame(g);
      document.title = `${g.title} · BUIDL Studio`;
    } catch (e) {
      if (seq !== request.current) return;
      if (e instanceof ApiError && e.status === 404) setGame(null); // deleted, or not a builder any more
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  const t = useTeam(id, team, game?.draft, run.finished, refresh);
  const locked = run.running || t.busy; // the genie may be working for somebody else
  const saved = () => { t.saved(); void refresh(); };
  /** The editor already shows version `n`. Anything newer comes as news, so it never restarts the game under it. */
  const arranged = (n: number, mine: boolean) => { if (mine) t.saved(); setGame((g) => g && { ...g, draft: n }); };
  const [picked, setPicked] = useState('');
  useEffect(() => { t.at(drawer === 'edit' ? 'world' : drawer === 'code' ? 'code' : 'play', picked); }, [drawer, picked, t.at, t.up]);

  useEffect(() => {
    if (!restoring) void refresh();
    return () => { request.current++; };
  }, [refresh, restoring, user?.id]);

  // A draft key is valid across edits. Renew just before expiry because changing it restarts the frame.
  useEffect(() => {
    if (!builds) return;
    let gone = false;
    let timer = 0;
    const renew = async () => {
      try {
        const { key } = await api.draftKey(id);
        if (gone) return;
        setDraftKey(key);
        const expiry = Number(key.split('.')[0]) * 1000;
        const delay = Number.isFinite(expiry) ? Math.max(30_000, expiry - Date.now() - 60_000) : 3_600_000;
        timer = window.setTimeout(renew, delay);
      } catch (e) {
        if (gone) return;
        setError(e instanceof Error ? e.message : String(e));
        timer = window.setTimeout(renew, 30_000);
      }
    };
    void renew();
    return () => { gone = true; clearTimeout(timer); };
  }, [id, builds]);
  useEffect(() => {
    if (!builds || drawer !== 'history') return;
    let gone = false;
    api.versions(id).then(
      (list) => { if (!gone) setVersions(list); },
      (e) => { if (!gone) setError(e.message); },
    );
    return () => { gone = true; };
  }, [id, builds, drawer, game?.draft]);

  // Reload the game when a run changes the draft (only for runs that finish while this page is open).
  const seen = useRef(run.finished);
  const draft = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (run.finished === seen.current) return;
    seen.current = run.finished;
    void refresh();
  }, [run.finished, refresh]);
  useEffect(() => {
    if (!game) return;
    // a settings-only version is applied to the running game instead (the `tweaks` prop below)
    if (run.live?.version === game.draft) consumeLive(id, run.live);
    else if (draft.current !== undefined && draft.current !== game.draft) restart();
    draft.current = game.draft;
  }, [game]);

  // Errors come from untrusted code: keep a few distinct ones and ignore the rest.
  const onError = useCallback((e: FrameError) => {
    setFrameErrors((list) =>
      list.length >= 3 || list.some((x) => x.message === e.message) ? list : [...list, e],
    );
  }, []);

  const onInspect = useCallback((d: Inspection) => {
    setInspection(d);
    const fresh = d.lines.map((l) => ({ ...l, key: ++lineKey.current }));
    if (d.dropped) fresh.unshift({ key: ++lineKey.current, level: 'warn', text: `(${d.dropped} lines skipped)` });
    if (fresh.length) setLines((old) => [...old, ...fresh].slice(-200));
  }, []);

  const wish = (value: string, wishId?: string) => {
    setDrawer(null);
    void runWish(id, value, wishId);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || (wishes && locked)) return;
    setSuggested(false);
    if (!wishes) return void change(async () => { await api.pitch(id, text.trim()); setText(''); setSuggested(true); });
    wish(text.trim());
    setText('');
  };
  const planIt = async () => {
    const goal = text.trim();
    setPlanning(true);
    setError('');
    try {
      const { steps } = await api.plan(id, goal);
      setPlan({ goal, steps, next: 0, sent: false });
      setText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setPlanning(false);
  };
  const testIt = async () => {
    setDrawer('test');
    setReport('playing');
    try {
      setReport(await api.playtest(id));
    } catch (e) {
      setReport({ ok: false, errors: [e instanceof Error ? e.message : String(e)] });
    }
  };
  // Never sent directly: the text comes from game code, so the owner reads it in the composer first.
  const fix = () => {
    setText(errorWish(frameErrors));
    input.current?.focus();
  };

  const change = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      t.saved();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  if (!game)
    return (
      <main className="center">
        {error ? <Notice bad>{error}</Notice> : <p className="muted">Opening the studio…</p>}
      </main>
    );
  if (!team)
    return (
      <main className="center">
        <Notice>
          Only the owner can edit <b>{game.title}</b>, with the people they invite. You can play it or remix your own copy.
        </Notice>
        <button className="primary" onClick={() => navigate(`/p/${id}`)}>
          Go to the game
        </button>
      </main>
    );

  const off = config.genie === 'off';
  // The genie speaks the latest line of the run; the same line sits above the wish bar.
  const last = [...run.items].reverse().find((i) => i.kind !== 'wish');
  const genie = run.running
    ? { mood: 'work' as const, text: last?.kind === 'test' && !last.ok ? 'Hmm, that one broke. Trying again…' : last?.kind === 'say' ? last.text : run.status }
    : last
      ? { mood: last.kind === 'error' ? ('sad' as const) : ('happy' as const), text: last.text }
      : { mood: 'idle' as const, text: off ? 'Zzz… wishes are closed here for now.' : 'What do you wish for?' };
  // The cubes show only what is really happening: a plan, a test, a run, or how the last one ended.
  const cubes: CubeState = planning ? 'planning' : report === 'playing' ? 'testing' : genie.mood !== 'idle' ? genie.mood : off ? 'sleep' : focused ? 'listening' : 'idle';
  const toggle = (d: Drawer) => setDrawer((open) => (open === d ? null : d));
  return (
    <main className="studio">
      <div className="bar">
        <strong>{game.title}</strong>
        {players > 0 && <span className="muted">{players} here</span>}
        <HereNow here={t.here} onOpen={() => setDrawer('builders')} />
        <span className="spacer" />
        <div className="tools" role="group" aria-label="Build">
        <button aria-pressed={drawer === 'edit'} onClick={() => toggle('edit')}>{drawer === 'edit' ? 'Play' : 'Edit world'}</button>
        <button aria-pressed={drawer === 'assets'} onClick={() => toggle('assets')}>Library</button>
        <button aria-pressed={drawer === 'code'} onClick={() => toggle('code')}>Code</button>
        <button aria-pressed={drawer === 'inspect'} onClick={() => toggle('inspect')}>Inspect</button>
        </div>
        <div className="tools" role="group" aria-label="Project">
        <button aria-pressed={drawer === 'builders'} onClick={() => toggle('builders')}>Builders</button>
        {owner && <button aria-pressed={drawer === 'multiplayer'} onClick={() => toggle('multiplayer')}>Multiplayer</button>}
        {owner && <button aria-pressed={drawer === 'details'} onClick={() => toggle('details')}>Details</button>}
        {owner && <button aria-pressed={drawer === 'token'} onClick={() => toggle('token')}>Token</button>}
        {owner && <button aria-pressed={drawer === 'budget'} onClick={() => toggle('budget')}>Budget</button>}
        <button aria-pressed={drawer === 'history'} onClick={() => toggle('history')}>History</button>
        <button aria-pressed={drawer === 'board'} onClick={() => toggle('board')}>Wish board</button>
        </div>
        <div className="tools" role="group" aria-label="Playback">
        <button disabled={report === 'playing' || run.running} onClick={testIt}>{report === 'playing' ? 'Bot playing…' : 'Test it'}</button>
        <button onClick={() => setPaused((p) => !p)}>{paused ? 'Resume' : 'Pause'}</button>
        <button onClick={() => { forgetPlace(id); restart(); }}>Restart</button>
        </div>
        {/* the version on screen, which may not be the newest: nobody publishes what they have not seen */}
        {owner && <button className="primary" disabled={busy || locked || game.live === game.draft} onClick={() => change(() => api.publish(id, game.draft))}>
          {game.live === game.draft ? 'Published' : 'Publish'}
        </button>}
      </div>
      {error && <Notice bad>{error}</Notice>}
      {game.live !== null && (
        <div className="published">
          <Link href={playPath(game)}>Play the published version</Link>
          <ShareLink path={playPath(game)} />
        </div>
      )}
      {t.news && !(drawer === 'edit' && t.news.sameCode) && !locked && (
        <div className="notice team-news" role="status">
          {t.news.by} saved a newer version (v{t.news.draft}).
          <button onClick={() => void refresh()}>Show it</button>
        </div>
      )}
      <LiveFrame gameOrigin={config.gameOrigin} t={t} />
      <div className="stage">
        {draftKey && <GameFrame
          key={`${reload}:${draftKey}`}
          gameOrigin={config.gameOrigin}
          gameId={id}
          version="draft"
          draftKey={draftKey}
          player={playerFor(user)}
          paused={paused}
          onError={onError}
          onPlayers={setPlayers}
          edit={drawer === 'edit' && !locked ? link : undefined}
          onInspect={drawer === 'inspect' ? onInspect : undefined}
          genie={genie}
          tweaks={run.live?.version === game.draft ? run.live.tweaks : undefined}
          onSummon={() => input.current?.focus()}
        />}
          {frameErrors.length > 0 && (
            <div className="errors" role="alert">
              <p>{frameErrors[0].message}</p>
              <button className="primary" disabled={run.running || off} onClick={fix}>
                Fix this
              </button>
              <button className="quiet" onClick={() => setFrameErrors([])}>
                Dismiss
              </button>
            </div>
          )}
        {drawer && (
          <aside className={`drawer${drawer === 'code' ? ' wide' : ''}`}>
            {drawer === 'edit' ? (
              <Editor key={`${reload}${locked}`} gameId={id} draft={game.draft} link={link} locked={locked} news={t.news} others={t.here} onSelect={setPicked} onSaved={arranged} onReload={() => void refresh()} place={place} onPlaced={() => setPlace(null)} />
            ) : drawer === 'assets' ? (
              <Assets gameId={id} gameOrigin={config.gameOrigin} onPlace={(a) => { setPlace(a); setDrawer('edit'); }} onWish={(words) => { setText(words); setDrawer(null); input.current?.focus(); }} />
            ) : drawer === 'code' ? (
              <>
                {t.here.filter((p) => p.at === 'code').map((p) => <p key={p.id} className="muted">{p.name} has the code open too. Whoever saves first goes through.</p>)}
                <CodeEditor gameId={id} draft={t.news?.draft ?? game.draft} locked={locked} onSaved={saved} />
              </>
            ) : drawer === 'inspect' ? (
              <Inspector gameId={id} draft={game.draft} locked={locked} data={inspection} lines={lines} onClear={() => setLines([])} onSaved={saved} />
            ) : drawer === 'builders' ? (
              <Builders gameId={id} team={team} t={t} onChanged={refresh} />
            ) : drawer === 'token' && owner ? (
              <Token gameId={id} published={game.live !== null} />
            ) : drawer === 'multiplayer' ? (
              <HostingPanel gameId={id} />
            ) : drawer === 'budget' ? (
              <Budget gameId={id} finished={run.finished} />
            ) : drawer === 'details' ? (
              <Details key={game.slug} game={game} busy={busy} onSave={(d) => change(() => api.details(id, d))} onUnpublish={() => change(() => api.unpublish(id))}
                onCopy={() => change(async () => navigate(`/g/${(await api.remix(id)).id}`))}
                onDelete={() => change(async () => {
                  await api.remove(id);
                  justDeleted.current = { id, title: game.title };
                  navigate('/');
                })} />
            ) : drawer === 'test' ? (
              <TestReport report={report} onFix={(errors) => { setText(errorWish(errors.map((message) => ({ message, stack: '' })))); setDrawer(null); input.current?.focus(); }} />
            ) : drawer === 'history' ? (
            <ul className="history">
              {[...versions].reverse().map((v) => (
                <li key={v.n} className={v.n === game.draft ? 'current' : ''}>
                  <div>
                    <p>{v.note}</p>
                    <small>
                      v{v.n} · {v.by && `${v.by} · `}{new Date(v.at).toLocaleString()}
                      {v.n === game.draft ? ' · editing' : ''}
                      {v.n === game.live ? ' · published' : ''}
                    </small>
                  </div>
                  {v.n !== game.draft && (
                    <button disabled={busy || locked} onClick={() => change(() => api.undo(id, v.n))}>
                      Restore
                    </button>
                  )}
                  {owner && game.live !== null && v.n !== game.live && (
                    <button disabled={busy || locked} onClick={() => change(() => api.publish(id, v.n))}>
                      Make live
                    </button>
                  )}
                </li>
              ))}
            </ul>
            ) : (
              <WishBoard gameId={id} busy={locked || off} refresh={run.finished} onGrant={owner ? (w) => wish(w.text, w.id) : undefined} />
            )}
          </aside>
        )}
      </div>
      <form className="wishline" onSubmit={submit}>
        {/* The bubble carries the greeting; this line repeats only what matters if the game cannot show it. */}
        {(genie.mood !== 'idle' || off) && (
          <p className={`said${genie.mood === 'sad' ? ' bad' : ''}`} aria-live="polite">{genie.text}</p>
        )}
        {suggested && !text && <p className="said" aria-live="polite">Added to the wish board. The owner can hand it to the genie.</p>}
        {focused && !text && !run.running && (
          <div className="ideas">
            {IDEAS.map((idea) => (
              // mousedown, so the click lands before the input loses focus
              <button type="button" key={idea} onMouseDown={(e) => { e.preventDefault(); setText(idea); }}>
                {idea}
              </button>
            ))}
          </div>
        )}
        {plan && <Steps plan={plan} running={run.running} failed={last?.kind === 'error'} onBuild={(step) => wish(step)} onChange={setPlan} />}
        <div className="line">
          <Cubes size={40} state={cubes} label={`Genie: ${cubes}`} />
          <textarea
            ref={input}
            value={text}
            maxLength={MAX_WISH}
            rows={text.includes('<error_output>') ? 8 : 1}
            aria-label="Your wish"
            placeholder={wishes ? 'I wish…' : 'Suggest a wish to the owner…'}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') input.current?.blur();
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) submit(e);
            }}
          />
          <button className="primary" disabled={wishes ? off || locked || !text.trim() : busy || !text.trim()}>
            {!wishes ? 'Suggest' : locked ? 'Working' : 'Wish'}
          </button>
          {wishes && text.trim() && !plan && (
            <button type="button" disabled={off || locked || planning} onClick={planIt}>
              {planning ? 'Planning…' : 'Plan steps'}
            </button>
          )}
        </div>
      </form>
    </main>
  );
}

function TestReport({ report, onFix }: { report: Playtest | 'playing' | null; onFix(errors: string[]): void }) {
  if (!report || report === 'playing') return <p className="muted">A bot is playing your game for 20 seconds…</p>;
  const { stats } = report;
  return (
    <div className="report">
      <p><b>{report.ok ? 'Nothing broke' : 'The bot found problems'}</b></p>
      {report.errors.map((e) => <p key={e} className="bad">{e.slice(0, 200)}</p>)}
      {!report.ok && <button className="primary" onClick={() => onFix(report.errors.slice(0, 3))}>Ask the genie to fix</button>}
      {stats && (
        <p className="muted">
          {stats.calls} draw calls, {stats.triangles.toLocaleString()} triangles, {stats.fps} frames a second in the test browser
          {(stats.calls > 500 || stats.triangles > 500_000) && '. Heavy for a phone.'}
        </p>
      )}
      {report.screenshot && <img src={`data:image/png;base64,${report.screenshot}`} alt="Where the bot ended up" />}
    </div>
  );
}

function Details({ game, busy, onSave, onUnpublish, onCopy, onDelete }: { game: Game; busy: boolean; onSave(d: Partial<Game>): void; onUnpublish(): void; onCopy(): void; onDelete(): void }) {
  const [title, setTitle] = useState(game.title);
  const [blurb, setBlurb] = useState(game.blurb ?? '');
  const [slug, setSlug] = useState(game.slug ?? '');
  const [unlisted, setUnlisted] = useState(!!game.unlisted);
  const [files, setFiles] = useState<string | null>(null);
  useEffect(() => { api.files(game.id).then((f) => setFiles(f.url), () => {}); }, [game.id]);
  return (
    <form className="details" onSubmit={(e) => { e.preventDefault(); onSave({ title, blurb, unlisted, ...(slug && { slug }) }); }}>
      <label>Name<input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>What is it?<textarea value={blurb} maxLength={200} rows={3} onChange={(e) => setBlurb(e.target.value)} /></label>
      <label>Link: {location.host}/play/<input value={slug} maxLength={40} placeholder="chosen when you publish" onChange={(e) => setSlug(e.target.value.toLowerCase())} /></label>
      {game.slug && slug !== game.slug && <small>The old link stops working when you save.</small>}
      <label className="check"><input type="checkbox" checked={unlisted} onChange={(e) => setUnlisted(e.target.checked)} /> Unlisted: only people with the link find it</label>
      <button className="primary" disabled={busy}>Save</button>
      {game.live !== null && <button type="button" disabled={busy} onClick={onUnpublish}>Take it offline</button>}
      {files && <a href={files} target="_blank" rel="noreferrer">Files and history on GitHub</a>}
      <button type="button" disabled={busy} onClick={onCopy}>Make a copy</button>
      <button type="button" className="quiet bad" disabled={busy} onClick={onDelete}>Delete this game</button>
    </form>
  );
}
