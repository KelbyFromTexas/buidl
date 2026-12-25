import { ReferenceLibrary } from '../ReferenceLibrary.tsx';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, type Asset, type Game, type Playtest, type Team, type Version } from '../api.ts';
import { auth, playerFor, startPrivyLogin, type Config } from '../auth.ts';
import { Assets } from '../Assets.tsx';
import { Builders, HereNow, LiveFrame } from '../Builders.tsx';
import { useTeam } from '../team.ts';
import { Editor } from '../Editor.tsx';
import { forgetPlace, GameFrame, type EditLink, type FrameError, type HandoffState } from '../GameFrame.tsx';
import { Cubes } from '../Cubes.tsx';
import { HostingPanel } from '../Multiplayer.tsx';
import { Budget } from '../Budget.tsx';
import { CodeEditor, useUnsavedCode } from '../CodeEditor.tsx';
import { Inspector, type Line } from '../Inspector.tsx';
import { errorWish, type Inspection } from '../protocol.ts';
import { consumeLive, useRun, runWish, syncWishRuns } from '../runs.ts';
import { friendlyRunStatus } from '../run-status.ts';
import { bubbleWords, canStop, formatElapsed, framedWords, newestReceipt, STOPPED, summaryToShow, undoable, undoPlace, unrepeated, type TakenBack } from '../wish-line.ts';
import { createStore } from '../store.ts';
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
const FOOT = 92; // px the typing line covers at the bottom of the game
type PreviewTarget = { gameId: string; code: number; draft: number; live?: { version: number; tweaks: Record<string, unknown> } };
type VisibleDraft = { gameId: string; code: number; draft: number };

// The answer last closed with OK, per person and game. Memory serves when the browser will not store it.
const closedAnswers = new Map<string, string>();
const closedKey = (id: string) => `buidl.read-answer:${auth.get().user?.id ?? 'guest'}:${id}`;
const closedAnswer = (id: string) => { const key = closedKey(id); try { return closedAnswers.get(key) ?? localStorage.getItem(key); } catch { return closedAnswers.get(key); } };
const rememberClosed = (id: string, answer: string) => { const key = closedKey(id); closedAnswers.set(key, answer); try { localStorage.setItem(key, answer); } catch {} };

// Kept outside the page like the wishes are, so an undone answer stays unsaid after a visit elsewhere.
const takenBackStore = createStore<Record<string, TakenBack>>({});
type Drawer = 'history' | 'board' | 'test' | 'details' | 'release' | 'code' | 'inspect' | 'edit' | 'assets' | 'references' | 'token' | 'budget' | 'builders' | 'multiplayer' | 'wishes' | 'community' | null;
const TRAY = new Set<Drawer>(['history','board','test','assets']);
const FIX_WORDS = 'Fix the problem I attached without changing anything else.';
const TITLES: Record<Exclude<Drawer,null>,string> = { history:'History', board:'Wish board', test:'Test my game', details:'Project details', release:'Release', code:'Code', inspect:'Diagnostics & settings', edit:'World editor', assets:'Content library', references:'Project references', token:'Token', budget:'Budget', builders:'Builders', multiplayer:'Multiplayer', wishes:'Wishes', community:'Creator community' };
const draftKeyFor=(id:string)=>`buidl.wish-draft:${auth.get().user?.id??'guest'}:${id}`;
const draftText=(id:string,field:'text'|'constraints')=>{try{const d=JSON.parse(sessionStorage.getItem(draftKeyFor(id))??'null');return typeof d?.[field]==='string'?d[field].slice(0,field==='text'?MAX_WISH:800):'';}catch{return '';}};

export function Studio({ config, id }: { config: Config; id: string }) {
  const { user, restoring } = auth.use();
  const [graphicsQuality, setGraphicsQuality] = useGraphicsQuality();
  const heardRun = useRun(id);
  // Counts and pixel evidence belong in the work log: the line and the bubble get the stage in plain words.
  const run = heardRun.running ? { ...heardRun, status: friendlyRunStatus(heardRun.status) } : heardRun;
  const [game, setGame] = useState<Game | null>(null);
  const [team, setTeam] = useState<Team | null>(null); // null: not one of its builders
  const [suggested, setSuggested] = useState(false);
  const [readTrouble, setReadTrouble] = useState(0);
  const [versions, setVersions] = useState<Version[]>([]);
  const [draftKey, setDraftKey] = useState('');
  const [error, setError] = useState('');
  const [drawer, setRightDrawer] = useState<Drawer>(() => (fromLink().launch ? 'token' : new URLSearchParams(location.search).get('studio')==='adaptive' ? 'wishes' : linkedView() === 'code' ? 'code' : null));
  const [tray, setTray] = useState<Drawer>(() => { const view = linkedView(); return view === 'history' || view === 'test' ? view : null; });
  const setDrawer = (d: Drawer) => { if (TRAY.has(d)) setTray(d); else setRightDrawer(d); };
  const [menu, setMenu] = useState(false);
  const [corner, setCorner] = useState(false); // which of its two buttons opened the menu: it unfolds from there
  const unsaved = useUnsavedCode(user?.id ?? '', id); // typed in Code, and not in any version yet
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
  const [paused, setPaused] = useState(false); // the page is keyed by game, so another game starts unpaused
  const focusResume = useRef(false); // set by Pause in the menu: the card's button takes the keys, once
  const [players, setPlayers] = useState(0);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = usePlan(id);
  const [planning, setPlanning] = useState(false);
  const [report, setReport] = useState<Playtest | 'playing' | null>(null);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const spatialStamp = useRef<{ draft?:number; reload:number; at:number }>({reload:-1,at:0});
  const [lines, setLines] = useState<Line[]>([]);
  const lineKey = useRef(0);
  const [place, setPlace] = useState<Asset | null>(null); // on its way from the library into the world
  const [link] = useState<EditLink>(() => ({ onScene() {}, onLayout() {}, onUndo() {} }));
  const input = useRef<HTMLTextAreaElement>(null);
  const owner = !!game && user?.id === game.ownerId;
  const builds = !!team;
  const wishes = owner || (!!team?.wishes?.left && config.genie !== 'off'); // a builder who cannot wish can still suggest
  const request = useRef(0);
  const [stopStep, setStopStep] = useState<'no' | 'ask' | 'kept' | 'stopping'>('no'); // 'kept': asked, and told to keep going
  const [undoing, setUndoing] = useState(false);
  const takenBack: TakenBack | undefined = takenBackStore.use()[draftKeyFor(id)];
  const takeAway = (change: Partial<TakenBack>) => { const key = draftKeyFor(id); takenBackStore.set({ [key]: Object.assign({ draft: null, upTo: 0 }, takenBackStore.get()[key], change) }); };
  const [closed, setClosed] = useState<{ answer: string; key?: number }>({ answer: '' }); // the answer that was closed with OK
  const narrow = useNarrow();
  // For a wish with no stored receipt: the draft when it started, its answer, and the version that followed.
  const heard = useRef<{ running?: boolean; base?: number; key?: number; made?: number }>({});
  const [stateHeight, setStateHeight] = useState(0); // how much more of the game the line covers
  const measureState = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const watch = new ResizeObserver(() => setStateHeight(el.offsetHeight + 6));
    watch.observe(el);
    return () => { watch.disconnect(); setStateHeight(0); };
  }, []);
  // What is attached sits on the line too, and the game's own error words must stay above it.
  const [attachedHeight, setAttachedHeight] = useState(0);
  const measureAttached = useCallback((el: HTMLDivElement | null) => {
    const row = el?.parentElement?.querySelector<HTMLElement>('.wish-row');
    if (!el || !row) return;
    const watch = new ResizeObserver(() => setAttachedHeight(el.offsetHeight ? el.offsetHeight + 6 + Math.max(0, row.offsetHeight + 36 - FOOT) : 0));
    watch.observe(el); watch.observe(row);
    return () => { watch.disconnect(); setAttachedHeight(0); };
  }, []);
  useEffect(() => { if (!run.running) setStopStep('no'); }, [run.running, run.requestId]);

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
    setPaused(false); // a fresh game is never secretly standing still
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
  }, [id, builds, user?.id, run.running]); // a wish that starts or ends is looked up at once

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

  // The world editor's own frame reports the game's errors too: the same list, and the same offer to fix them.
  useEffect(() => {
    if (drawer !== 'edit') return;
    const heard = (e: Event) => onError((e as CustomEvent<FrameError>).detail);
    window.addEventListener('buidl:editor-error', heard);
    return () => window.removeEventListener('buidl:editor-error', heard);
  }, [drawer, onError]);

  const onInspect = useCallback((d: Inspection) => {
    setInspection(d);
    spatialStamp.current = {draft:playing?.draft,reload,at:Date.now()};
    const fresh = d.lines.map((l) => ({ ...l, key: ++lineKey.current, at: Date.now() }));
    if (d.dropped) fresh.unshift({ key: ++lineKey.current, level: 'warn', text: `(${d.dropped} lines skipped)`, at: Date.now() });
    if (fresh.length) setLines((old) => [...old, ...fresh].slice(-200));
  }, [playing?.draft,reload]);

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
  useEffect(() => {
    // The game sends Tab here by itself. This is for a page nobody has clicked in yet; from any control, Tab moves on as usual.
    const tab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || document.activeElement !== document.body || !input.current || document.querySelector('dialog[open]')) return;
      e.preventDefault(); input.current.focus();
    };
    addEventListener('keydown', tab);
    return () => removeEventListener('keydown', tab);
  }, []);
  const resume = () => { setPaused(false); backToGame(); };
  const attach = (item: WishContext) => {
    if (!game) return;
    // Never silently retarget earlier attachments to a different revision.
    setContext((old) => {
      const base = contextBase === game.draft ? old : [];
      return [...base.filter((x) => !(item.kind==='spatial'&&x.kind==='spatial') && JSON.stringify(x) !== JSON.stringify(item)), item].slice(-8);
    });
    setContextBase(game.draft); focusWish();
  };
  const wish = (value: string, wishId?: string, planConstraints?: string): string | undefined => {
    if (!game || locked) return;
    if (takenBack) takeAway({ draft: null });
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
  const stop = async () => {
    if (!run.requestId) return;
    setStopStep('stopping');
    try {
      await api.cancelWishRun(id, run.requestId);
      await syncWishRuns(id);
    } catch (e) {
      // 409: it had just finished. 404: it has not been written down yet, and can be stopped in a moment.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) await syncWishRuns(id).catch(() => {});
      else setError(e instanceof Error ? e.message : String(e));
      setStopStep('no');
    }
  };
  const undo = async (version: number, base: number) => {
    setUndoing(true);
    setError('');
    try {
      const restored = await api.restoreRevision(id, { version, base });
      if (run.live) consumeLive(id, run.live);
      arrangedLive.current = undefined;
      t.saved();
      takeAway({ draft: restored.draft, upTo: run.items.at(-1)?.key ?? 0, read: false }); // before the new draft shows
      await refresh();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await refresh(); // before the message: a good read clears it
      setError(e instanceof ApiError && e.status === 409 && message !== 'Wait for the genie to finish' ? 'Somebody saved a newer version, so nothing was undone. Look in History.' : message);
    }
    setUndoing(false);
  };
  const testIt = () => setTray('test');
  // Never sent directly: the text comes from game code, so the owner reads it in the composer first.
  const fix = () => {
    setText(FIX_WORDS);
    attach({kind:'error',text:errorWish(frameErrors).slice(0,1200)});
  };

  const fixPlaytest = (errors: string[], keepWords = false) => {
    if (!keepWords) setText(FIX_WORDS);
    attach({kind:'error',text:errorWish(errors.map((message)=>({message,stack:''}))).slice(0,1200)});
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
  const stopped = !run.running && last?.kind === 'stopped' && last.key !== readTrouble ? last : null;
  const stoppedWords = lastWish?.text ?? newestReceipt(run.receipts)?.prompt;
  const takeBack = undoable({ receipts: run.receipts, draft: game.draft, running: run.running, locked, news: !!t.news, mayBuild: builds });
  const justUndone = !run.running && takenBack?.draft === game.draft;
  const said = heard.current;
  if (run.running && !said.running) said.base = game.draft;
  said.running = run.running;
  if (!run.running && last?.kind === 'done') {
    if (said.key !== last.key) { said.key = last.key; said.made = undefined; }
    if (said.made === undefined && said.base !== undefined && said.base !== game.draft) said.made = game.draft;
  }
  const found = summaryToShow({ receipts: run.receipts, last, draft: game.draft, running: run.running, tracked: run.tracked, requestId: run.requestId, made: said.made, takenBack });
  const answer = found && found.id !== closed.answer && found.id !== closedAnswer(id) ? found : undefined;
  const undoAt = undoPlace({ undoable: !!takeBack, answer: found?.id, closed: found?.id === closed.answer ? closed.answer : closedAnswer(id), live: game.live, draft: game.draft });
  const undoButton = (first?: () => void) => takeBack && <button type="button" disabled={undoing || busy} onClick={() => { first?.(); void undo(takeBack.base, game.draft); }}>Undo this wish</button>;
  const closeAnswer = (answerId: string) => {
    // A 'tab:' id means nothing after a reload. The wish it was may get its stored receipt a moment later.
    const stored = !answerId.startsWith('tab:') ? answerId : run.tracked ? run.requestId : undefined;
    if (stored) rememberClosed(id, stored);
    setClosed({ answer: answerId, key: last?.key });
  };
  const genie = bubbleWords({ running: run.running, status: run.status, last, draft: game.draft, takenBack, wishes, off });
  // The card under the game has her answer, so the bubble in the game does not say it all again.
  const framed = unrepeated(framedWords(genie, answer ? 'open' : found || (last && last.key === closed.key) ? 'closed' : 'none', off), run.status);
  // Her bubble is part of the game's picture. The page repeats her words only when that picture is not there to see.
  const unseen = !playing || paused || drawer === 'edit';
  const waiting = (run.receipts ?? []).some((x) => x.status === 'review');
  const stale = !!context.length && contextBase !== game.draft;
  // A problem is attached and only the Wish button is left to press: nothing is sent by itself, a wish is used.
  const errorAttached = context.some((c) => c.kind === 'error');
  const pressWish = wishes && !off && !locked && !stale && !!text.trim() && errorAttached;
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
        <p>Press Tab to leave the game and type to Genie.</p>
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
          genie={{ ...framed, foot: FOOT + stateHeight + attachedHeight, about: lastWish?.text }}
          tweaks={target?.live?.tweaks}
          onSummon={focusWish}
        />}
          {/* Out of the way once its problem is in the wish box: on a phone it would cover what to press next. */}
          {frameErrors.length > 0 && !errorAttached && (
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
          {/* Standing still is normal in the world editor; anywhere else it has to say so. */}
          {paused && draftKey && drawer !== 'edit' && (
            <div className="studio-paused">
              <div>
                <div role="status" id="studio-paused-words"><strong>Paused</strong><p>Your game is standing still.</p></div>
                <button type="button" className="primary" aria-describedby="studio-paused-words" onClick={resume} ref={(el) => { if (el && focusResume.current) { focusResume.current = false; el.focus(); } }}>Resume</button>
              </div>
            </div>
          )}
      </div>
        {drawer && (
          <aside className="creator-panel creator-inspector" aria-label={TITLES[drawer]}>
            <div className="creator-panel-head"><strong>{TITLES[drawer]}</strong><button type="button" className="quiet" data-tour="close" onClick={() => setRightDrawer(null)}>Close</button></div>
            <div className="creator-panel-body">
            {drawer === 'edit' ? (
              !locked && editLocked ? (handoff?.status === 'failed' && !handoff.revision && frameErrors.length > 0 ? <div role="alert">
                <p>Your game has an error that stops it from starting. Fix that first, then you can edit the world.</p>
                <p><small>{frameErrors[0].message}</small></p>
                <button type="button" onClick={restart}>Try again</button>
              </div> : <p className="muted">The world editor will reopen when the current draft is running.</p>) : <><button type="button" disabled={!picked} onClick={() => attach({kind:'selection',id:picked})}>Attach selected object to wish</button><Editor isolated key={`${reload}:${editLocked}`} gameId={id} draft={game.draft} link={link} locked={editLocked} news={t.news} others={t.here} onSelect={setPicked} onSaved={arranged} onReload={(n) => { if (n !== undefined) layoutDrafts.current.add(`${id}:${n}`); void refresh(); }} place={place} onPlaced={() => setPlace(null)} /></>
            ) : drawer === 'code' ? (
              <>
                {t.here.filter((p) => p.at === 'code').map((p) => <p key={p.id} className="muted">{p.name} has the code open too. Whoever saves first goes through.</p>)}
                <CodeEditor gameId={id} draft={t.news?.draft ?? game.draft} locked={locked} onSaved={saved} onContext={(from,to)=>attach({kind:'code',from,to})} />
              </>
            ) : drawer === 'inspect' ? (
              <Inspector gameId={id} draft={game.draft} locked={editLocked} data={inspection} lines={lines} playing={playing?.draft} handoff={handoff} onClear={() => setLines([])} onSaved={saved} onAttachSpatial={wishes&&!off ? observation=>{ const stamp=spatialStamp.current; if(stamp.draft!==game.draft||stamp.reload!==reload||Date.now()-stamp.at>2200||playing?.draft!==game.draft||handoff?.status!=='running'){setError('Wait for a fresh observation from the current draft before attaching.');return;} attach({kind:'spatial',observation}); } : undefined} />
            ) : drawer === 'references' ? (
              <ReferenceLibrary key={`${id}:${user?.id}`} gameId={id} draft={game.draft} />
            ) : drawer === 'builders' ? (
              <Builders gameId={id} team={team} t={t} revision={game.draft} players={players} onChanged={refreshTeam} />
            ) : drawer === 'token' && owner ? (
              <Token gameId={id} published={game.live !== null} />
            ) : drawer === 'multiplayer' ? (
              <HostingPanel gameId={id} />
            ) : drawer === 'budget' ? (
              <Budget gameId={id} finished={run.finished} />
            ) : drawer === 'release' ? (
              <>{unsaved && <UnsavedCode onOpen={() => setRightDrawer('code')}>Your code edits are not saved, so they are not in v{game.draft}.</UnsavedCode>}<ReleaseDesk game={game} owner={owner} playing={playing?.draft} ready={previewReady} busy={busy||locked} onChanged={saved} onFix={wishes && !off ? (errors) => { fixPlaytest(errors, !!text.trim()); setRightDrawer(null); } : undefined}/></>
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
        <p className="creator-provider" data-provider={off ? 'off' : 'configured'}><b>{off ? 'Genie unavailable' : config.genie === 'api' ? 'Configured model API' : config.genie === 'subscription' ? 'Personal subscription' : 'Configured local CLI'}</b> · {off?'Manual editing still works.':config.genie === 'subscription'?'Direct owner wishes use your personal plan.':'Auto routes requests; budgets apply.'} <button type="button" className="quiet" onClick={()=>setDrawer('inspect')}>Manual settings · no AI</button>{owner&&<button type="button" className="quiet" onClick={()=>setDrawer('budget')}>Budget & caps</button>}</p>
        {wishes&&<><label className="creator-field">Constraints (optional)<textarea rows={2} maxLength={800} value={constraints} onChange={e=>setConstraints(e.target.value)} placeholder="Keep controls, saves and other systems unchanged"/></label><label className="creator-checkbox"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> Review proposed code before applying</label><details className="creator-context-preview"><summary>What gets sent</summary><p>Goal, constraints and selected context at draft v{game.draft}; the project's authorized code and existing Genie game context. Optional selected spatial observations contain bounded running-draft geometry, collision, camera, authored navigation, animation, constraint, event counts, and performance measurements when available. No player saves or credentials are attached by this composer. Explicit web research sends only the public search topic on the first line to the search provider.</p>{context.map((c,i)=><pre key={i}>{JSON.stringify(c,null,2)}</pre>)}<p>Model work may use the configured budget even if you reject a candidate. Plan steps send goal and constraints only.</p></details></>}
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
          {tray==='assets' ? <Assets gameId={id} draft={game.draft} owner={owner} gameOrigin={config.gameOrigin} onDraftChanged={saved} onContext={(a)=>attach({kind:'asset',id:a.id})} onPlace={(a) => { setPlace(a); setDrawer('edit'); setTray(null); }} onWish={(words) => { setText(words); focusWish(); }} /> : tray==='test' ? <>{unsaved && <UnsavedCode onOpen={() => setRightDrawer('code')}>Your code edits to v{game.draft} are not saved, so this test does not include them.</UnsavedCode>}<PlaytestLab game={game} onCompleted={setReport} onFix={(errors) => fixPlaytest(errors, !!text.trim())} /></> : tray==='history' ? <RevisionExplorer game={game} versions={versions} playing={playing?.draft} busy={busy||locked} onRestored={()=>{if(run.live)consumeLive(id,run.live);arrangedLive.current=undefined;saved();}}/> : tray==='board' ? <WishBoard gameId={id} busy={locked||off} refresh={run.finished} onContext={(w)=>attach({kind:'wish',id:w.id})} onGrant={owner ? (w)=>wish(w.text,w.id) : undefined}/> : null}
        </div></section>}
        <form className={`wish-line${text ? ' has-text' : ''}`} onSubmit={submit}>
          {trouble && <div className="wish-trouble" role="alert">
            <strong>Your wish was not granted</strong>
            <p>{trouble.text}</p>
            <div className="row">
              {/^(You have used your free wish|The free wish for your network|Sign in with )/.test(trouble.text) && (config.privyAppId
                ? <button type="button" className="primary" onClick={() => { if (lastWish && !text) setText(lastWish.text.slice(0, MAX_WISH)); setReadTrouble(trouble.key); startPrivyLogin(); }}>Sign in</button>
                : <Link className="button primary" href="/me">Sign in</Link>)}
              {lastWish && wishes && !text && <button type="button" onClick={() => { setText(lastWish.text.slice(0, MAX_WISH)); setReadTrouble(trouble.key); focusWish(); }}>Change my wish</button>}
              <button type="button" onClick={() => setReadTrouble(trouble.key)}>OK</button>
            </div>
          </div>}
          {unseen && !run.running && !found && genie.mood !== 'sad' && (genie.mood !== 'idle' || off) && <p className="said">{genie.text}</p>}
          {/* Always here for screen readers: the bubble is drawn inside the game. */}
          <p className="studio-quiet" aria-live="polite">{genie.mood !== 'idle' && genie.mood !== 'sad' ? genie.text : ''}</p>
          {suggested && !text && <p className="said" aria-live="polite">Added to the wish board. The owner can hand it to the genie.</p>}
          {waiting && drawer !== 'wishes' && <button type="button" className="wish-chip" onClick={() => setRightDrawer('wishes')}>Your wish is ready to look at</button>}
        <div className="wish-attached" ref={measureAttached}>
          {!!context.length&&<div className="creator-chips" aria-label="Wish context">{context.map((c,i)=><button type="button" key={JSON.stringify(c)} title={c.kind==='error'?c.text:JSON.stringify(c)} aria-label={c.kind==='error'?'Remove the error from this wish':undefined} onClick={()=>setContext(old=>old.filter((_,n)=>n!==i))}>{c.kind==='code'?`Code ${c.from}–${c.to}`:c.kind==='error'?'The error':c.kind==='spatial'?`Spatial · ${c.observation.objects.length} objects`:`${c.kind}: ${c.id}`} ×</button>)}</div>}
          {/* Always in the page: a screen reader says what appears in a status it already knows. */}
          <p className="wish-fix" role="status">{pressWish && 'Press the arrow to fix it.'}</p>
        </div>
        {/* A wish builds on the saved code. A panel on a phone leaves no room to say so. */}
        <p className="wish-unsaved" role="status">{unsaved && wishes && !off && !!text.trim() && !(narrow && (drawer || tray)) && 'Your unsaved code is not part of this wish.'}</p>
        {stale&&<p className="bad" role="alert">Attachments from v{contextBase} are stale. <button type="button" onClick={()=>{setContext([]);setContextBase(null);}}>Clear context</button></p>}
          {(run.running || stopped || undoAt === 'floating' || answer || (justUndone && !takenBack?.read)) && <div className="wish-state" ref={measureState} onKeyDown={(e) => { if (e.key === 'Escape' && stopStep === 'ask') setStopStep('kept'); }}>
            {run.running ? stopStep === 'stopping' ? <p>Stopping…</p> : stopStep === 'ask' && canStop(run) ? <>
              <p>Stop this wish?</p>
              <button type="button" onClick={() => void stop()}>Yes, stop</button>
              <button type="button" autoFocus onClick={() => setStopStep('kept')}>Keep going</button>
              <small>Your game stays as it was. AI work already done still counts.</small>
            </> : <>
              <WishProgress stage={run.status} started={run.started} />
              {canStop(run) && <button type="button" autoFocus={stopStep === 'kept'} onClick={() => setStopStep('ask')}>Stop</button>}
            </> : stopped ? <>
              <p role="status">{STOPPED}</p>
              {stoppedWords && wishes && !text && <button type="button" onClick={() => { setText(stoppedWords.slice(0, MAX_WISH)); setReadTrouble(stopped.key); focusWish(); }}>Change my wish</button>}
              <button type="button" onClick={() => setReadTrouble(stopped.key)}>OK</button>
            </> : undoAt === 'floating' || answer ? (() => {
              const takeItBack = undoAt === 'floating' && undoButton();
              // On a phone with a panel open there is little room: one row until the answer is asked for.
              const tucked = narrow && !!(drawer || tray);
              return answer ? <WishAnswer key={`${answer.id}:${tucked}`} text={answer.text} tucked={tucked} undo={takeItBack} onClose={() => closeAnswer(answer.id)} /> : takeItBack;
            })() : <>
              <p role="status">Undone. The version with the wish is still in History.</p>
              <button type="button" onClick={() => takeAway({ read: true })}>OK</button>
            </>}
          </div>}
          <div className="wish-row">
            <textarea
              data-tour="wish"
              ref={input}
              value={text}
              maxLength={MAX_WISH}
              rows={1}
              enterKeyHint="send"
              aria-label="Your wish"
              aria-describedby="wish-help"
              placeholder={!wishes ? 'What should the owner add?' : off ? 'Wishes are closed here for now' : 'Tell Genie what to build…'}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') backToGame();
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
              }}
            />
            <button type="button" className="studio-more" data-tour="more" aria-label="Studio menu" aria-expanded={menu} aria-controls="studio-menu" onClick={() => { setCorner(false); setMenu((m) => !m); }}><span aria-hidden="true">⋯</span></button>
            <button className="wish-send" aria-label={!wishes ? 'Suggest' : locked ? 'Working' : 'Wish'} title={!wishes ? 'Send to the owner' : locked ? 'Genie is working' : 'Send to Genie'} disabled={!text.trim() || (wishes ? off || locked || stale : busy)}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
            </button>
          </div>
          <p className="wish-help" id="wish-help">
            {!wishes ? 'The owner reads your idea and can hand it to Genie.'
              : off ? 'You can still play and edit the world by hand.'
              : locked ? 'Genie is working. You can write your next wish while you wait.'
              : <>
                <span className="wish-help-idle"><span className="wish-keys">Press <kbd>Tab</kbd> to chat with Genie. </span>Say what to add, change or fix, and watch it appear.</span>
                <span className="wish-help-typing"><span className="wish-keys"><kbd>Enter</kbd> sends it. <kbd>Esc</kbd> goes back to the game.</span><span className="wish-touch">Try “add a castle with a dragon”.</span></span>
              </>}
          </p>
        </form>
        <button type="button" className="studio-more studio-burger" aria-label="Menu" title="Menu" aria-expanded={menu} aria-controls="studio-menu" onClick={() => { setCorner(true); setMenu((m) => !m); }}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
        </button>
        {menu && <StudioMenu corner={corner} game={game} owner={owner} playing={playing?.draft} players={players} open={drawer ?? tray ?? ''} paused={paused}
          canPublish={!busy && !locked && previewReady} canTest={!run.running} unsaved={unsaved} here={<HereNow here={t.here} onOpen={() => { setMenu(false); setDrawer('builders'); }} />}
          onPick={(d) => { setMenu(false); toggle(d); }}
          onPause={() => { setMenu(false); if (paused) return resume(); focusResume.current = drawer !== 'edit'; setPaused(true); }}
          onRestart={() => { setMenu(false); if (window.confirm('Restart the playable preview and reset your current position?')) { forgetPlace(id); restart(); } }}
          onClose={() => setMenu(false)}>
          {undoAt === 'menu' && undoButton(() => setMenu(false))}
          <GraphicsQualitySelect quality={graphicsQuality} onChange={setGraphicsQuality} />
          <CreatorOnboarding gameId={id} previewReady={previewReady} draft={game.draft} onEdit={() => { setMenu(false); setDrawer('edit'); }} onTest={() => { setMenu(false); testIt(); }} tested={!!report && report !== 'playing' && report.ok && (report as Playtest & {version?:number}).version===game.draft} locked={locked || busy || report==='playing'} />
          {config.webResearch&&wishes&&!off&&<button type="button" disabled={locked||stale} title="Search a short public topic only; no private details or credentials." onClick={prepareWebResearch}>Search the web</button>}
        </StudioMenu>}
      </div>
    </main>
  );
}

const linkedView = () => new URLSearchParams(location.search).get('view');

function UnsavedCode({ children, onOpen }: { children: ReactNode; onOpen(): void }) {
  return <div className="unsaved-code"><p role="status">{children}</p><button type="button" onClick={onOpen}>Open the code</button></div>;
}

/** Its own component: the seconds tick without drawing the whole studio again. They are not read out. */
function WishProgress({ stage, started }: { stage: string; started?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  return <p className="wish-progress"><span className="wish-stage">{stage}</span>{started !== undefined && <span className="wish-time">· {formatElapsed(now - started)}</span>}</p>;
}

const NARROW = '(max-width: 700px)'; // where a panel takes the lower part of the screen
const useNarrow = () => useSyncExternalStore(
  (changed) => { const query = matchMedia(NARROW); query.addEventListener('change', changed); return () => query.removeEventListener('change', changed); },
  () => matchMedia(NARROW).matches,
);

/** What she said she did, two lines of it until asked for the rest. Nothing here takes the focus by itself.
 *  `tucked`: not even those two lines until asked. */
function WishAnswer({ text, tucked, undo, onClose }: { text: string; tucked: boolean; undo?: ReactNode; onClose(): void }) {
  const words = useRef<HTMLParagraphElement>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el || open) return; // tucked: there is no paragraph to measure
    const measure = () => setMore(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, open]);
  if (tucked && !open) return <>{undo}<button type="button" aria-expanded={false} onClick={() => setOpen(true)}>Read the answer</button></>;
  return <>
    <div className={`wish-answer${open ? ' open' : ''}`} {...(open && { tabIndex: 0, role: 'region', 'aria-label': 'The genie\'s answer' })}><p ref={words}>{text}</p></div>
    {(more || open) && <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Show less' : 'Read all'}</button>}
    {undo}
    <button type="button" onClick={onClose}>OK</button>
  </>;
}

function Details({ game, busy, onSave, onUnpublish, onCopy, onDelete }: { game: Game; busy: boolean; onSave(d: Partial<Game>): void; onUnpublish(): void; onCopy(): void; onDelete(): void }) {
  const [title, setTitle] = useState(game.title);
  const [blurb, setBlurb] = useState(game.blurb ?? '');
  const [slug, setSlug] = useState(game.slug ?? '');
  const [unlisted, setUnlisted] = useState(!!game.unlisted);
  const [files, setFiles] = useState<string | null>(null);
  const [asking, setAsking] = useState<boolean>(); // false once asked and kept: the focus goes back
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
      {!asking ? <button type="button" className="quiet bad" autoFocus={asking === false} disabled={busy} onClick={() => setAsking(true)}>Delete this game</button>
        : <div className="delete-ask" role="group" aria-label="Delete this game" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAsking(false); } }}>
          <p>Delete {game.title}? Players can no longer open it. You can bring it back from Recently deleted in My Games.{game.live !== null && ' It is published now.'}</p>
          <button type="button" className="bad" disabled={busy} onClick={onDelete}>Delete it</button>
          <button type="button" autoFocus disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
        </div>}
    </form>
  );
}
