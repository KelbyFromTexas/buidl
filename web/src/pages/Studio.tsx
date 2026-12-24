import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type Asset, type Game, type Playtest, type Team, type Version } from '../api.ts';
import { auth, playerFor, type Config } from '../auth.ts';
import { Assets } from '../Assets.tsx';
import { Builders, HereNow, LiveFrame } from '../Builders.tsx';
import { useTeam } from '../team.ts';
import { Editor } from '../Editor.tsx';
import { forgetPlace, GameFrame, type EditLink, type FrameError, type HandoffState } from '../GameFrame.tsx';
import { Cubes } from '../Cubes.tsx';
import { HostingPanel } from '../Multiplayer.tsx';
import { Budget } from '../Budget.tsx';
import { CodeEditor } from '../CodeEditor.tsx';
import { Inspector, type Line } from '../Inspector.tsx';
import { errorWish, type Inspection } from '../protocol.ts';
import { consumeLive, useRun, runWish, syncWishRuns } from '../runs.ts';
import { geniePresentation } from '../run-status.ts';
import type { WishContext, WishRequest } from '../../../genie/run-contract.ts';
import { RunTimeline } from '../RunTimeline.tsx';
import { CreatorCommunity } from '../social/CreatorCommunity.tsx';
import { AdaptiveStudio } from '../AdaptiveStudio.tsx';
import { CreatorOnboarding } from '../CreatorOnboarding.tsx';
import { DiscoveryMetadata } from '../DiscoveryMetadata.tsx';
import { GamePicture } from '../GamePicture.tsx';
import { PlaytestLab, RevisionExplorer, ReleaseDesk } from '../StudioQuality.tsx';
import '../studio-workspace.css';
import '../sitewide-studio.css';
import { StudioMenu } from '../StudioMenu.tsx';
import '../studio-immersive.css';
import { Link, navigate } from '../router.tsx';
import { fromLink } from '../Launch.tsx';
import { Token } from '../Token.tsx';
import { Steps, usePlan } from '../Steps.tsx';
import { Notice } from '../ui.tsx';
import { WishBoard } from '../WishBoard.tsx';
import { justDeleted } from '../creator-state.ts';
import { GraphicsQualitySelect } from '../GraphicsQuality.tsx';
import { useGraphicsQuality } from '../graphics-preferences.ts';

const IDEAS = [
  'Turn the ground into floating islands with bouncy pads',
  'Add a giant boss with a glowing weak point',
  'Make it a night race with neon gates',
  'Collect fireflies before the sun comes up',
];
const MAX_WISH = 2000;
const FOOT = 60; // px the typing line covers at the bottom of the game
type PreviewTarget = { gameId: string; code: number; draft: number; live?: { version: number; tweaks: Record<string, unknown> } };
type VisibleDraft = { gameId: string; code: number; draft: number };

type Drawer = 'history' | 'board' | 'test' | 'details' | 'release' | 'code' | 'inspect' | 'edit' | 'assets' | 'token' | 'budget' | 'builders' | 'multiplayer' | 'wishes' | 'community' | null;
const TRAY = new Set<Drawer>(['history','board','test','assets']);
const TITLES: Record<Exclude<Drawer,null>,string> = { history:'History', board:'Wish board', test:'Playtest lab', details:'Project details', release:'Release', code:'Code', inspect:'Diagnostics & settings', edit:'World editor', assets:'Content library', token:'Token', budget:'Budget', builders:'Builders', multiplayer:'Multiplayer', wishes:'Wishes', community:'Creator community' };
const draftKeyFor=(id:string)=>`buidl.wish-draft:${auth.get().user?.id??'guest'}:${id}`;
const draftText=(id:string,field:'text'|'constraints')=>{try{const d=JSON.parse(sessionStorage.getItem(draftKeyFor(id))??'null');return typeof d?.[field]==='string'?d[field].slice(0,field==='text'?MAX_WISH:800):'';}catch{return '';}};

export function Studio({ config, id }: { config: Config; id: string }) {
  const { user, restoring } = auth.use();
  const [graphicsQuality, setGraphicsQuality] = useGraphicsQuality();
  const run = useRun(id);
  const [game, setGame] = useState<Game | null>(null);
  const [team, setTeam] = useState<Team | null>(null); // null: not one of its builders
  const [suggested, setSuggested] = useState(false);
  const [readTrouble, setReadTrouble] = useState(0);
  const [versions, setVersions] = useState<Version[]>([]);
  const [draftKey, setDraftKey] = useState('');
  const [error, setError] = useState('');
  const [drawer, setRightDrawer] = useState<Drawer>(() => (fromLink().launch ? 'token' : new URLSearchParams(location.search).get('studio')==='adaptive' ? 'wishes' : null));
  const [tray, setTray] = useState<Drawer>(() => new URLSearchParams(location.search).get('view') === 'history' ? 'history' : null);
  const setDrawer = (d: Drawer) => { if (TRAY.has(d)) setTray(d); else setRightDrawer(d); };
  const [menu, setMenu] = useState(false);
  const [context, setContext] = useState<WishContext[]>([]);
  const [constraints, setConstraints] = useState(()=>draftText(id,'constraints'));
  const [review, setReview] = useState(false);
  const [contextBase, setContextBase] = useState<number | null>(null);
  const [text, setText] = useState(()=>draftText(id,'text'));
  useEffect(()=>{try{sessionStorage.setItem(draftKeyFor(id),JSON.stringify({text,constraints}));}catch{}},[id,text,constraints]);
  const [reload, setReload] = useState(0);
  const [handoffRetry, setHandoffRetry] = useState(0);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [handoff, setHandoff] = useState<HandoffState | null>(null);
  const [visible, setVisible] = useState<VisibleDraft | null>(null);
  const arrangedLive = useRef<number | undefined>(undefined);
  const layoutDrafts = useRef(new Set<string>()); // versions with the same code as the one before
  const latestHandoff = useRef<HandoffState | null>(null);
  const latestPreview = useRef<PreviewTarget | null>(null);
  const session = useRef({ id, reload });
  session.current = { id, reload };
  latestPreview.current = preview;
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
    // A manual reset loads the exact current draft, even if the last revisions were applied live.
    arrangedLive.current = undefined;
    if (run.live) consumeLive(id, run.live);
    latestHandoff.current = null;
    setHandoff(null);
    setVisible(null);
    setPreview(game ? { gameId: id, code: game.draft, draft: game.draft } : null);
    setFrameErrors([]);
    setInspection(null);
    setLines([]);
    setPlayers(0);
    setReload((r) => r + 1);
  };
  const takeNewest = useRef(false); // asked for and not answered yet, also when a later request overtakes it
  const load = useCallback(async (newest: boolean) => {
    const seq = ++request.current;
    if (newest) takeNewest.current = true;
    try {
      const g = await api.game(id);
      const t = auth.get().user ? await api.team(id) : null;
      if (seq !== request.current) return;
      setError('');
      setTeam(t);
      const take = takeNewest.current;
      takeNewest.current = false;
      setGame((old) => (take || old?.id !== g.id ? g : { ...g, draft: old.draft }));
      document.title = `${g.title} · BUIDL Studio`;
    } catch (e) {
      if (seq !== request.current) return;
      if (e instanceof ApiError && e.status === 404) setGame(null); // deleted, or not a builder any more
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  const refresh = useCallback(() => load(true), [load]);
  /** The team changed. A version somebody else saved meanwhile is offered, and never swapped in under the maker. */
  const refreshTeam = useCallback(() => load(false), [load]);
  const t = useTeam(id, team, game?.draft, run.finished, refreshTeam);
  const locked = run.running || t.busy; // the genie may be working for somebody else
  const saved = () => { t.saved(); void refresh(); };
  /** The editor has already applied this same-code layout. A pending refresh must not overwrite that acknowledgement. */
  const arranged = (n: number, mine: boolean) => {
    arrangedLive.current = n;
    request.current++;
    if (mine) t.saved();
    setGame((g) => g && { ...g, draft: n });
  };
  const [picked, setPicked] = useState('');
  useEffect(() => { t.at(drawer === 'edit' ? 'world' : drawer === 'code' ? 'code' : 'play', picked); }, [drawer, picked, t.at, t.up]);

  useEffect(() => {
    if (!restoring) void refresh();
    return () => { request.current++; };
  }, [refresh, restoring, user?.id]);

  // Renew the credential independently of the active iframe. It is only used for future frame requests.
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
    if (!builds || tray !== 'history') return;
    let gone = false;
    api.versions(id).then(
      (list) => { if (!gone) setVersions(list); },
      (e) => { if (!gone) setError(e.message); },
    );
    return () => { gone = true; };
  }, [id, builds, tray, game?.draft]);
  useEffect(() => {
    if (!builds || !user) return;
    let gone = false, timer = 0;
    const poll = async () => {
      let active=false;
      if (!document.hidden) try { active=await syncWishRuns(id); } catch { /* legacy server or a temporary connection problem */ }
      if (!gone) timer = window.setTimeout(poll, active?2000:8000);
    };
    void poll(); return () => { gone = true; clearTimeout(timer); };
  }, [id, builds, user?.id]);

  // Observe new server drafts, but don't remount the playing iframe. The frame owns transactional handoff.
  const seen = useRef(run.finished);
  const target = preview?.gameId === id ? preview : null;
  const playing = visible?.gameId === id ? visible : null;
  const frameRevision = target?.code ?? game?.draft;
  const previewReady = !!game && !!target && !!playing && handoff?.status === 'running'
    && handoff.revision === target.code && handoff.requested === target.code
    && target.draft === game.draft && playing.code === target.code && playing.draft === game.draft && !target.live;
  // Same-code editor saves have already changed the visible layout; don't close/reopen the
  // editor (and lose its local undo history) while dispatching their live settings acknowledgement.
  const liveEditorTransition = !!target && !!playing && handoff?.status === 'running'
    && handoff.revision === target.code && handoff.requested === target.code && playing.code === target.code
    && ((target.draft === game?.draft && !!target.live)
      || (run.live?.version === game?.draft && arrangedLive.current === game?.draft && playing.draft === target.draft));
  // The editor has a renderer of its own. A save of only the layout must not close it, or every edit would
  // lose the undo history; new code still opens it afresh.
  const layoutOnly = !!playing && !!game && layoutDrafts.current.has(`${id}:${game.draft}`);
  const editLocked = locked || (!previewReady && !liveEditorTransition && !layoutOnly);
  useEffect(() => {
    if (run.finished === seen.current) return;
    seen.current = run.finished;
    void refresh();
  }, [run.finished, refresh]);
  const draft = game?.draft;
  useEffect(() => {
    if (draft === undefined) return;
    const live = run.live?.version === draft ? run.live : undefined;
    if (!target) {
      setPreview({ gameId: id, code: draft, draft });
      // This frame starts from the exact stored revision, so no stale tweaks need replaying.
      return;
    }
    if (target.draft === draft) {
      // Consume only after React committed the target/live payload. The external run store must
      // not clear the marker in a render that still points at the preceding target.
      if (live) consumeLive(id, live);
      else if (run.live && run.live.version < draft) consumeLive(id, run.live);
      if (arrangedLive.current === draft) arrangedLive.current = undefined;
      return;
    }
    const wasVisible = !!playing && playing.code === target.code && playing.draft === target.draft
      && handoff?.status === 'running' && handoff.revision === target.code && handoff.requested === target.code && !target.live;
    const editorConfirmed = arrangedLive.current === draft;
    const loadExact = () => {
      arrangedLive.current = undefined;
      setPreview({ gameId: id, code: draft, draft });
      // A restored history revision can be the already-loaded source with newer live settings on it.
      // The same revision number must still get a fresh candidate to undo those settings.
      if (playing?.code === draft && playing.draft !== draft) setHandoffRetry((n) => n + 1);
    };
    const applyTweaks = () => {
      setPreview({ gameId: id, code: target.code, draft, live });
    };
    if (!live || !wasVisible) { loadExact(); return; }
    // Don't overlay settings from a different code branch. The editor explicitly acknowledges
    // its merged same-code layout; otherwise verify the saved version's parent (version numbers
    // can jump after history restores or collaboration). Fall back to exact handoff on uncertainty.
    if (editorConfirmed) { applyTweaks(); return; }
    let gone = false;
    void api.versions(id).then((list) => {
      if (gone) return;
      const saved = list.find((v) => v.n === draft) as (Version & { parent?: number }) | undefined;
      if (saved?.parent === target.draft) applyTweaks();
      else loadExact();
    }, () => { if (!gone) loadExact(); });
    return () => { gone = true; };
  }, [id, draft, target, playing, handoff, run.live]);

  const onHandoff = useCallback((state: HandoffState) => {
    if (session.current.id !== id || session.current.reload !== reload) return;
    const before = latestHandoff.current;
    latestHandoff.current = state;
    setHandoff(state);
    // Positive revision denotes an actual active renderer, even if a newer request is already
    // preparing. A stopped/failed initial renderer reports zero and must not be shown as playing.
    if (!state.revision) { setVisible(null); return; }
    // Same-revision candidate success resets a restored revision to its exact stored content.
    if (!before || before.revision !== state.revision
      || (state.status === 'running' && state.revision === state.requested && before.status !== 'running')) {
      setVisible({ gameId: id, code: state.revision, draft: state.revision });
      setFrameErrors([]);
      setInspection(null);
      setLines([]);
    }
  }, [id, reload]);
  const onTweaksApplied = useCallback((tweaks: Record<string, unknown>) => {
    if (session.current.id !== id || session.current.reload !== reload) return;
    const pending = latestPreview.current;
    const state = latestHandoff.current;
    if (!pending || pending.gameId !== id || pending.live?.tweaks !== tweaks
      || state?.status !== 'running' || state.revision !== pending.code || state.requested !== pending.code) return;
    setVisible({ gameId: id, code: pending.code, draft: pending.draft });
    setPreview((p) => p === pending ? { gameId: id, code: p.code, draft: p.draft } : p);
  }, [id, reload]);

  // Errors come from untrusted code: keep a few distinct ones and ignore the rest.
  const onError = useCallback((e: FrameError) => {
    setFrameErrors((list) =>
      list.length >= 3 || list.some((x) => x.message === e.message) ? list : [...list, e],
    );
  }, []);

  const onInspect = useCallback((d: Inspection) => {
    setInspection(d);
    const fresh = d.lines.map((l) => ({ ...l, key: ++lineKey.current, at: Date.now() }));
    if (d.dropped) fresh.unshift({ key: ++lineKey.current, level: 'warn', text: `(${d.dropped} lines skipped)`, at: Date.now() });
    if (fresh.length) setLines((old) => [...old, ...fresh].slice(-200));
  }, []);

  const focusWish = () => { setMenu(false); window.setTimeout(() => input.current?.focus(), 0); };
  const prepareWebResearch = () => {
    const prefix = 'Search the web for: ';
    // Keep the unsent game instruction intact on the next line.
    if (text.startsWith(prefix)) { focusWish(); return; }
    const next = prefix + (text ? '\n' + text : '');
    if (next.length > MAX_WISH) { setError('Shorten the current wish before adding a public search topic.'); return; }
    setText(next);setMenu(false);
    window.setTimeout(()=>{input.current?.focus();input.current?.setSelectionRange(prefix.length,prefix.length);},0);
  };
  /** Hands the keys back to the game, so typing a wish never leaves the player stuck. */
  const backToGame = () => { input.current?.blur(); document.querySelector<HTMLElement>('.creator-viewport iframe[data-game-frame="active"]')?.focus(); };
  const attach = (item: WishContext) => {
    if (!game) return;
    // Never silently retarget earlier attachments to a different revision.
    setContext((old) => {
      const base = contextBase === game.draft ? old : [];
      return [...base.filter((x) => JSON.stringify(x) !== JSON.stringify(item)), item].slice(-8);
    });
    setContextBase(game.draft); focusWish();
  };
  const wish = (value: string, wishId?: string, planConstraints?: string): string | undefined => {
    if (!game || locked) return;
    if (wishId) { void runWish(id, value, wishId); return; }
    if (context.length && contextBase !== game.draft) { setError('The draft changed. Remove or reselect attached context before wishing.'); return; }
    const request: WishRequest = { runId: crypto.randomUUID(), base: game.draft, review: planConstraints !== undefined || review, context, constraints: (planConstraints ?? constraints).slice(0,800) };
    void runWish(id, value, undefined, request);
    return request.runId;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || (wishes && (locked || off || stale))) return;
    setSuggested(false);
    if (!wishes) return void change(async () => { await api.pitch(id, text.trim()); setText(''); setSuggested(true); });
    if (wish(text.trim())) { setText(''); setContext([]); setContextBase(null); backToGame(); }
  };
  const planIt = async () => {
    const goal = text.trim();
    setPlanning(true);
    setError('');
    try {
      const { steps } = await api.plan(id, `${goal}${constraints ? `\nConstraints: ${constraints}` : ''}`.slice(0,MAX_WISH));
      setPlan({ goal, steps, next: 0, base: game?.draft ?? 1, criteria: '', scope: constraints });
      setRightDrawer('wishes');
      setText('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setPlanning(false);
  };
  const testIt = () => setTray('test');
  // Never sent directly: the text comes from game code, so the owner reads it in the composer first.
  const fix = () => {
    setText('Fix the attached runtime error without changing unrelated gameplay.');
    attach({kind:'error',text:errorWish(frameErrors).slice(0,1200)});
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
      <main className="center sitewide-state" aria-busy={!error}>
        <div className="sitewide-state-card"><Cubes size={62} state={error ? 'sad' : 'planning'} /><p className="sitewide-kicker">Creator workspace</p>
          {error ? <><h1>Studio unavailable</h1><Notice bad>{error}</Notice><Link className="button" href="/games">Back to projects</Link></> : <p className="muted" role="status">Opening the studio…</p>}
        </div>
      </main>
    );
  if (!team)
    return (
      <main className="center sitewide-state">
        <div className="sitewide-state-card"><Cubes size={62} /><p className="sitewide-kicker">Creator workspace / Access</p><h1>Builder access required</h1>
        <Notice>
          Only the owner can edit <b>{game.title}</b>, with the people they invite. You can play it or remix your own copy.
        </Notice>
        <button className="primary" onClick={() => navigate(`/p/${id}`)}>
          Go to the game
        </button></div>
      </main>
    );

  const off = config.genie === 'off';
  // The genie answers in the bubble over her head: always the latest line of the run.
  const last = [...run.items].reverse().find((i) => i.kind !== 'wish');
  const lastWish = [...run.items].reverse().find((i) => i.kind === 'wish');
  // A wish that was not granted: the reason stays on the page, whole, until it is read. The bubble only points at it.
  const trouble = !run.running && last?.kind === 'error' && last.key !== readTrouble ? last : null;
  // The bubble reports progress; exact diagnostics stay in the work log.
  const shown = geniePresentation(run, off);
  const genie = trouble && shown.mood === 'sad' ? { ...shown, text: 'I did not do that one. The reason is written below.' }
    : run.running && last?.kind === 'say' ? { ...shown, text: last.text } // her own words while she works
    : shown;
  // Her bubble is part of the game's picture. The page repeats her words only when that picture is not there to see.
  const unseen = !playing || paused || drawer === 'edit';
  const waiting = (run.receipts ?? []).some((x) => x.status === 'review');
  const stale = !!context.length && contextBase !== game.draft;
  const toggle = (d: Drawer) => { if (TRAY.has(d)) setTray((open) => open === d ? null : d); else setRightDrawer((open) => open === d ? null : d); };
  return (
    <main className={`studio creator-workspace sitewide-studio ${drawer ? 'creator-has-inspector' : ''} ${tray ? 'creator-has-tray' : ''}`}
      data-tour-draft={game.draft} data-tour-ready={previewReady} data-tour-editing={drawer === 'edit'} data-tour-published={game.live !== null}>
      {/* Read out, not shown: the game itself is the picture. */}
      <div className="studio-quiet">
        <h1>{game.title}</h1>
        {previewReady ? <p className="studio-preview-status is-ready" role="status">Playing v{game.draft}{target?.code !== game.draft ? ` (live edits on code v${target?.code})` : ''}.</p>
          : <p className="studio-preview-status is-preparing" role="status">{playing ? `Playing v${playing.draft} while preparing v${game.draft}…` : `Preparing v${game.draft}…`}</p>}
        {players > 0 && <p>{players} here</p>}
        <p>Press Shift+Tab to leave the game and type.</p>
      </div>
      <div className="studio-toasts">
        {error && <div className="notice bad" role="alert">{error} <button className="quiet" onClick={() => setError('')}>Dismiss</button></div>}
        {!previewReady && handoff?.status === 'failed' && handoff.requested === frameRevision && target?.draft === game.draft && (
          <div className="notice bad studio-preview-status is-failed" role="alert">
            {playing ? `Still playing v${playing.draft}. ` : 'No active preview. '}Could not apply v{game.draft}.
            {handoff.error && <span> {handoff.error}</span>}
            <button disabled={locked || busy} onClick={() => { if (!handoff.revision) restart(); else { setPreview({ gameId: id, code: game.draft, draft: game.draft }); setHandoffRetry((n) => n + 1); } }}>Retry update</button>
          </div>
        )}
        {t.news && !(drawer === 'edit' && t.news.sameCode) && !locked && (
          <div className="notice team-news" role="status">
            {t.news.by} saved a newer version (v{t.news.draft}).
            <button onClick={() => void refresh()}>Show it</button>
          </div>
        )}
      </div>
      <LiveFrame gameOrigin={config.gameOrigin} t={t} />
      <div className="creator-grid">
      <div className="stage creator-viewport" data-tour="game" aria-label="Live playable game">
        {draftKey && <GameFrame
          key={`${id}:${reload}`}
          gameOrigin={config.gameOrigin}
          gameId={id}
          version="draft"
          graphicsQuality={graphicsQuality}
          draftKey={draftKey}
          draftRevision={frameRevision}
          handoffRetry={handoffRetry}
          onHandoffState={onHandoff}
          onTweaksApplied={onTweaksApplied}
          player={playerFor(user)}
          paused={paused}
          onError={onError}
          onPlayers={setPlayers}
          edit={drawer === 'edit' && !editLocked ? link : undefined}
          onInspect={drawer === 'inspect' ? onInspect : undefined}
          genie={{ ...genie, foot: FOOT, about: lastWish?.text }}
          tweaks={target?.live?.tweaks}
          onSummon={focusWish}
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
      </div>
        {drawer && (
          <aside className="creator-panel creator-inspector" aria-label={TITLES[drawer]}>
            <div className="creator-panel-head"><strong>{TITLES[drawer]}</strong><button type="button" className="quiet" data-tour="close" onClick={() => setRightDrawer(null)}>Close</button></div>
            <div className="creator-panel-body">
            {drawer === 'edit' ? (
              !locked && editLocked ? <p className="muted">The world editor will reopen when the current draft is running.</p> : <><button type="button" disabled={!picked} onClick={() => attach({kind:'selection',id:picked})}>Attach selected object to wish</button><Editor isolated key={`${reload}:${editLocked}`} gameId={id} draft={game.draft} link={link} locked={editLocked} news={t.news} others={t.here} onSelect={setPicked} onSaved={arranged} onReload={(n) => { if (n !== undefined) layoutDrafts.current.add(`${id}:${n}`); void refresh(); }} place={place} onPlaced={() => setPlace(null)} /></>
            ) : drawer === 'code' ? (
              <>
                {t.here.filter((p) => p.at === 'code').map((p) => <p key={p.id} className="muted">{p.name} has the code open too. Whoever saves first goes through.</p>)}
                <CodeEditor gameId={id} draft={t.news?.draft ?? game.draft} locked={locked} onSaved={saved} onContext={(from,to)=>attach({kind:'code',from,to})} />
              </>
            ) : drawer === 'inspect' ? (
              <Inspector gameId={id} draft={game.draft} locked={editLocked} data={inspection} lines={lines} playing={playing?.draft} handoff={handoff} onClear={() => setLines([])} onSaved={saved} />
            ) : drawer === 'builders' ? (
              <Builders gameId={id} team={team} t={t} revision={game.draft} players={players} onChanged={refreshTeam} />
            ) : drawer === 'token' && owner ? (
              <Token gameId={id} published={game.live !== null} />
            ) : drawer === 'multiplayer' ? (
              <HostingPanel gameId={id} />
            ) : drawer === 'budget' ? (
              <Budget gameId={id} finished={run.finished} />
            ) : drawer === 'release' ? (
              <ReleaseDesk game={game} owner={owner} playing={playing?.draft} ready={previewReady} busy={busy||locked} onChanged={saved}/>
            ) : drawer === 'community' && owner ? (
              <CreatorCommunity gameId={id} owner={true}/>
            ) : drawer === 'wishes' ? (
              <>{owner&&<AdaptiveStudio key={id+':'+user?.id} gameId={id} draft={game.draft} off={off} locked={locked} initialGoal={text}
                initiallyOpen={new URLSearchParams(location.search).get('studio')==='adaptive'} finished={run.finished}
                onBudget={()=>setDrawer('budget')} onRefreshReceipts={()=>{void syncWishRuns(id).catch(()=>{});void refresh();}} />}<div className="creator-composer">
        {!text && !run.running && (
          <details className="creator-context-preview" open><summary>Wish ideas</summary><div className="ideas">
            {IDEAS.map((idea) => (
              <button type="button" key={idea} onMouseDown={(e)=>e.preventDefault()} onClick={()=>{setText(idea);focusWish();}}>
                {idea}
              </button>
            ))}
          </div></details>
        )}
        {plan && <Steps plan={plan} running={run.running} receipts={run.receipts??[]} draft={game.draft} onBuild={(step,scope)=>wish(step,undefined,scope)} onChange={setPlan} />}
        {wishes && !plan && <button type="button" disabled={!text.trim() || off || locked || planning} onClick={planIt}>{planning ? 'Planning…' : 'Plan steps for the wish you typed'}</button>}
        <p className="creator-provider" data-provider={off ? 'off' : 'configured'}><b>{off ? 'Genie unavailable' : config.genie === 'api' ? 'Configured model API' : 'Configured local CLI'}</b> · {off?'Manual editing still works.':'Auto routes requests; budgets apply.'} <button type="button" className="quiet" onClick={()=>setDrawer('inspect')}>Manual settings · no AI</button>{owner&&<button type="button" className="quiet" onClick={()=>setDrawer('budget')}>Budget & caps</button>}</p>
        {wishes&&<><label className="creator-field">Constraints (optional)<textarea rows={2} maxLength={800} value={constraints} onChange={e=>setConstraints(e.target.value)} placeholder="Keep controls, saves and other systems unchanged"/></label><label className="creator-checkbox"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> Review proposed code before applying</label><details className="creator-context-preview"><summary>What gets sent</summary><p>Goal, constraints and selected context at draft v{game.draft}; the project's authorized code and existing Genie game context. No player saves or credentials are attached by this composer. Explicit web research sends only the public search topic on the first line to the search provider.</p>{context.map((c,i)=><pre key={i}>{JSON.stringify(c,null,2)}</pre>)}<p>Model work may use the configured budget even if you reject a candidate. Plan steps send goal and constraints only.</p></details></>}
              </div>
              <RunTimeline gameId={id} draft={game.draft} playing={playing?.draft} run={run} onRetry={(r)=>{setText(r.prompt);setConstraints(r.constraints);setContext([]);setContextBase(null);focusWish();}}/></>
            ) : drawer === 'details' ? (
              <><Details key={game.slug} game={game} busy={busy} onSave={(d) => change(() => api.details(id, d))} onUnpublish={() => setDrawer('release')}
                onCopy={() => change(async () => navigate(`/g/${(await api.remix(id)).id}`))}
                onDelete={() => change(async () => {
                  await api.remove(id);
                  justDeleted.current = { id, title: game.title };
                  navigate('/');
                })} />{owner&&<GamePicture game={game} disabled={busy} onSaved={refresh}/>}{owner&&<DiscoveryMetadata game={game} disabled={busy} onSaved={refresh}/>}</>
            ) : null}
            </div>
          </aside>
        )}
        {tray && <section className="creator-panel creator-tray" aria-label={TITLES[tray]}><div className="creator-panel-head"><strong>{TITLES[tray]}</strong><button className="quiet" onClick={()=>setTray(null)}>Return to game</button></div><div className="creator-panel-body">
          {tray==='assets' ? <Assets gameId={id} draft={game.draft} owner={owner} gameOrigin={config.gameOrigin} onDraftChanged={saved} onContext={(a)=>attach({kind:'asset',id:a.id})} onPlace={(a) => { setPlace(a); setDrawer('edit'); setTray(null); }} onWish={(words) => { setText(words); focusWish(); }} /> : tray==='test' ? <PlaytestLab game={game} onCompleted={setReport} onFix={(errors) => { setText('Fix the attached playtest failure without changing unrelated gameplay.'); attach({kind:'error',text:errorWish(errors.map((message)=>({message,stack:''}))).slice(0,1200)}); }} /> : tray==='history' ? <RevisionExplorer game={game} versions={versions} playing={playing?.draft} busy={busy||locked} onRestored={()=>{if(run.live)consumeLive(id,run.live);arrangedLive.current=undefined;saved();}}/> : tray==='board' ? <WishBoard gameId={id} busy={locked||off} refresh={run.finished} onContext={(w)=>attach({kind:'wish',id:w.id})} onGrant={owner ? (w)=>wish(w.text,w.id) : undefined}/> : null}
        </div></section>}
        <form className={`wish-line${text ? ' has-text' : ''}`} onSubmit={submit}>
          {trouble && <div className="wish-trouble" role="alert">
            <strong>Your wish was not granted</strong>
            <p>{trouble.text}</p>
            <div className="row">
              {lastWish && wishes && !text && <button type="button" onClick={() => { setText(lastWish.text.slice(0, MAX_WISH)); setReadTrouble(trouble.key); focusWish(); }}>Change my wish</button>}
              <button type="button" onClick={() => setReadTrouble(trouble.key)}>OK</button>
            </div>
          </div>}
          {unseen && genie.mood !== 'sad' && (genie.mood !== 'idle' || off) && <p className="said">{genie.text}</p>}
          {/* Always here for screen readers: the bubble is drawn inside the game. */}
          <p className="studio-quiet" aria-live="polite">{genie.mood !== 'idle' && genie.mood !== 'sad' ? genie.text : ''}</p>
          {suggested && !text && <p className="said" aria-live="polite">Added to the wish board. The owner can hand it to the genie.</p>}
          {waiting && drawer !== 'wishes' && <button type="button" className="wish-chip" onClick={() => setRightDrawer('wishes')}>Your wish is ready to look at</button>}
        {!!context.length&&<div className="creator-chips" aria-label="Wish context">{context.map((c,i)=><button type="button" key={JSON.stringify(c)} title={c.kind==='error'?c.text:JSON.stringify(c)} onClick={()=>setContext(old=>old.filter((_,n)=>n!==i))}>{c.kind==='code'?`Code ${c.from}–${c.to}`:c.kind==='error'?'Diagnostic':`${c.kind}: ${c.id}`} ×</button>)}</div>}
        {stale&&<p className="bad" role="alert">Attachments from v{contextBase} are stale. <button type="button" onClick={()=>{setContext([]);setContextBase(null);}}>Clear context</button></p>}
          <div className="wish-row">
            <textarea
              data-tour="wish"
              ref={input}
              value={text}
              maxLength={MAX_WISH}
              rows={1}
              enterKeyHint="send"
              aria-label="Your wish"
              placeholder={!wishes ? 'Suggest a wish to the owner…' : off ? 'Wishes are closed here for now' : 'I wish…'}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') backToGame();
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
              }}
            />
            {text.trim() && <button className="wish-send" disabled={wishes ? off || locked || stale : busy}>{!wishes ? 'Suggest' : locked ? 'Working' : 'Wish'}</button>}
            <button type="button" className="studio-more" data-tour="more" aria-label="Studio menu" aria-expanded={menu} aria-controls="studio-menu" onClick={() => setMenu((m) => !m)}><span aria-hidden="true">⋯</span></button>
          </div>
        </form>
        {menu && <StudioMenu game={game} owner={owner} playing={playing?.draft} players={players} open={drawer ?? tray ?? ''} paused={paused}
          canPublish={!busy && !locked && previewReady} canTest={!run.running} here={<HereNow here={t.here} onOpen={() => { setMenu(false); setDrawer('builders'); }} />}
          onPick={(d) => { setMenu(false); toggle(d); }}
          onPause={() => { setMenu(false); setPaused((p) => !p); }}
          onRestart={() => { setMenu(false); if (window.confirm('Restart the playable preview and reset your current position?')) { forgetPlace(id); restart(); } }}
          onClose={() => setMenu(false)}>
          {config.webResearch&&wishes&&!off&&<div className="creator-context-preview"><button type="button" disabled={locked||stale} onClick={prepareWebResearch}>Search the web</button><p>Enter a short public topic only on the first line. Your game instruction stays on the next line. No private details or credentials.</p></div>}
          <GraphicsQualitySelect quality={graphicsQuality} onChange={setGraphicsQuality} />
          <CreatorOnboarding gameId={id} previewReady={previewReady} draft={game.draft} onEdit={() => { setMenu(false); setDrawer('edit'); }} onTest={() => { setMenu(false); testIt(); }} tested={!!report && report !== 'playing' && report.ok && (report as Playtest & {version?:number}).version===game.draft} locked={locked || busy || report==='playing'} />
        </StudioMenu>}
      </div>
    </main>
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
