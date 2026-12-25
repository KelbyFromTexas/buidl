// The Forge: from words to a model that stands, moves and does something in a game. A page of its own, or beside a game with ?game=.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { api, type Game, type Library } from '../api.ts';
import { auth, playerFor, requireUser, type Config } from '../auth.ts';
import { GameFrame } from '../GameFrame.tsx';
import { Modal } from '../modal.tsx';
import { Link, useSearch } from '../router.tsx';
import { Notice } from '../ui.tsx';
import * as D from '../forge/doc.ts';
import type { Doc, Node } from '../forge/doc.ts';
import { exportGlb } from '../forge/files.ts';
import { kept, unsaved } from '../forge/held.ts';
import { Ctx, Slide, Tick, type Brush, type Mode, type Sheet, type Studio, type Tab, type Tool } from '../forge/kit.tsx';
import { ConceptPanel, CreatePanel, useReturned } from '../forge/Make.tsx';
import * as M from '../forge/mesh.ts';
import type { V3 } from '../forge/mesh.ts';
import * as A from '../forge/motion.ts';
import { AnimatePanel, BehavePanel, RigPanel, Timeline } from '../forge/Move.tsx';
import { rgb } from '../forge/paint.ts';
import { running, type Page } from '../forge/running.ts';
import { Outline, PaintPanel, ShapePanel } from '../forge/Shape.tsx';
import { endTrial, save, startTrial, sweepTrials, type Trial } from '../forge/work.ts';
import { LIGHT, LOOKS, Viewport, type Handlers, type Look, type Overlays, type Selection } from '../forge/viewport.ts';
import '../forge/forge.css';

const TABS: [Tab, string][] = [['create', 'Create'], ['concept', 'Concept'], ['shape', 'Shape'], ['paint', 'Paint'], ['rig', 'Rig'], ['animate', 'Animate'], ['behave', 'Behave']];
const EMPTY: Selection = { node: null, faces: new Set(), places: new Set() };
const OVER: [keyof Overlays, string][] = [['grid', 'Grid'], ['skeleton', 'Skeleton'], ['collision', 'Collision'], ['bounds', 'Bounding box'], ['person', 'Person 1.8 m'], ['cube', 'Cube 1 m']];

// the Forge page may be closed when somebody signs out
auth.subscribe(() => { const who = auth.get().user?.id ?? null; kept.account(who); running.account(who); });

export function Forge({ config }: { config: Config }) {
  const { user } = auth.use(), held = kept.take(user?.id ?? null);
  running.account(user?.id ?? null);
  return <Workshop key={held.key} config={config} store={held.store} />;
}

function Workshop({ config, store }: { config: Config; store: D.Store }) {
  const { user, restoring } = auth.use(), wanted = new URLSearchParams(useSearch()).get('game') ?? '';
  // a task may have been started by the page as it was before: it goes on, and this page shows it
  const task = useSyncExternalStore(running.subscribe, running.get), busy = task?.name ?? '', share = task?.share;
  const doc = useSyncExternalStore(store.subscribe, store.get), [view, setView] = useState<Viewport | null>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [tab, setTab] = useState<Tab>('create'), [sel, setSel] = useState<Selection>(EMPTY), [mode, setModeNow] = useState<Mode>('object'), [tool, setTool] = useState<Tool>('translate'), [soft, setSoft] = useState(0), [joint, setJoint] = useState<string | null>(null), [clipId, setClipId] = useState<string | null>(null), [time, setTime] = useState(0), [playing, setPlaying] = useState(false);
  const [brush, setBrush] = useState<Brush>(null), [radius, setRadius] = useState(0.08), [strength, setStrength] = useState(0.4), [look, setLook] = useState<Look>('material'), [ik, setIk] = useState(false), [note, setNote] = useState<{ text: string; bad?: boolean; again?: boolean } | null>(() => (running.get() ? { text: running.get()!.note } : unsaved(store) ? { text: 'Your unsaved model is still here.', again: true } : null)), [lib, setLib] = useState<Library | null>(null), [games, setGames] = useState<Game[]>([]), [game, setGame] = useState(wanted), [sheet, setSheet] = useState<Sheet>({ prompt: '', views: {}, refs: [], quality: '' }), [faults, setFaults] = useState<A.Fault[] | null>(null);
  const [frame, setFrame] = useState({ fps: 0, ms: 0, draws: 0, triangles: 0 }), [flat, setFlat] = useState(false), [spin, setSpin] = useState(false), [light, setLight] = useState(LIGHT), [over, setOver] = useState<Overlays>({ grid: true, skeleton: false, collision: false, bounds: false, person: false, cube: false }), [show, setShow] = useState(false), [trial, setTrial] = useState<Trial | null>(null), [problem, setProblem] = useState(''), [past, setPast] = useState(false), [failed, setFailed] = useState('');
  const clip = doc.clips.find((c) => c.id === clipId) ?? null, stats = useMemo(() => D.measure(doc), [doc]), node = doc.nodes.find((n) => n.id === sel.node) ?? null;
  const reload = useCallback(async () => { try { const l = await api.library(); setLib(l); return l; } catch { return null; } }, []);
  useEffect(() => { document.title = 'Forge · BUIDL'; }, []);
  useEffect(() => { if (!user) return; void reload(); void api.games(true).then(setGames, () => {}); void sweepTrials(); }, [user, reload]);
  const tell = (text: string, bad = false) => setNote({ text, bad });
  useEffect(() => { if (task) setNote({ text: task.note }); }, [task]);
  const run: Studio['run'] = (name, work) => {
    const mine = running.start(name); if (!mine) return; setNote({ text: name });
    void (async () => { try { const r = await work(mine.say, mine.stopped); mine.end(r ? { text: r } : null); } catch (e) { mine.end({ text: (e as Error).message || 'That did not work', bad: true }); } })();
  };
  const returned = useReturned(user?.id ?? null), making = !busy && returned.cards.some((c) => c.what === 'working') ? 'Wait for this one to finish: one thing is made at a time.' : '';
  // what has just been finished is in the library too
  const arrived = returned.cards.filter((c) => c.what !== 'working').map((c) => c.id).join();
  useEffect(() => { if (arrived) void reload(); }, [arrived, reload]);
  const setNode = async (id: string, change: Partial<Node>, how: boolean | string = false) => {
    const at = store.now(), next = { ...store.doc.nodes.find((n) => n.id === id)!, ...change }; if (!next.mods.some((m) => m.on)) { delete next.shown; store.set({ ...store.doc, nodes: store.doc.nodes.map((n) => (n.id === id ? next : n)) }, how, at); return; }
    try { const made = await D.runMods(next, D.mirrorJoints(store.doc.rig)); store.set({ ...store.doc, nodes: store.doc.nodes.map((n) => (n.id === id ? made : n)) }, how, at); } catch (e) { tell((e as Error).message, true); }
  };
  const open = (d: Doc) => { store.set(d); running.opened(store); };
  // whatever page is open when a model arrives or a task ends shows it, though another one may have started it
  const page = useRef<Page>(null!);
  page.current = {
    opened(s) { if (s !== store) return; setSel(EMPTY); setJoint(null); setClipId(null); setPlaying(false); setFaults(null); setBrush(null); setLook('material'); requestAnimationFrame(() => view?.frame()); },
    ended(end, elsewhere) { setNote(end); if (elsewhere) void reload(); },
    drew(s, change) { if (s === store) setSheet(change); },
  };
  useEffect(() => running.attach({ opened: (s) => page.current.opened(s), ended: (end, elsewhere) => page.current.ended(end, elsewhere), drew: (s, change) => page.current.drew(s, change) }), []);
  const setMode = (m: Mode) => { setModeNow(m); setSel((s) => ({ ...s, faces: new Set(), places: new Set() })); };
  const inside = mode !== 'object' && !!node && !node.mods.some((m) => m.on), places = useMemo(() => (!node || !inside ? new Set<number>() : mode === 'face' ? M.placesIn(node.mesh, sel.faces) : sel.places), [node, inside, mode, sel]);

  // the view is told what to show, and tells what was touched
  const base = useRef<{ doc: Doc; first: boolean } | null>(null), stroke = useRef(true), now = { doc, sel, mode, tab, joint, clip, soft, brush, radius, strength, ik, inside, places, node, time }, latest = useRef(now); latest.current = now;
  useEffect(() => {
    const on: Handlers = {
      pick(hit) {
        const s = latest.current; if (s.tab === 'rig' || s.tab === 'animate') { if (!hit) setJoint(null); return; } if (!hit) return setSel(s.mode === 'object' ? EMPTY : { ...s.sel, faces: new Set(), places: new Set() });
        if (s.mode === 'object' || s.tab !== 'shape' || hit.node !== s.sel.node || !s.inside) return setSel({ node: hit.node, faces: new Set(), places: new Set() });
        const flip = (set: Set<number>, ids: number[]) => { const n = new Set(hit.shift ? set : []); const had = ids.every((i) => set.has(i)); for (const i of ids) if (had && hit.shift) n.delete(i); else n.add(i); return n; };
        setSel(s.mode === 'face' ? { ...s.sel, faces: flip(s.sel.faces, [...M.region(s.node!.mesh, hit.face, 1)].length > 400 ? [hit.face] : [...M.region(s.node!.mesh, hit.face, 1)]) } : { ...s.sel, places: flip(s.sel.places, s.mode === 'edge' ? hit.edge : [hit.place]) });
      },
      joint: (name) => setJoint(name),
      drag(mx, state) {
        const s = latest.current; if (state === 'start') { base.current = { doc: store.doc, first: true }; return; } const b = base.current; if (!b) return; if (state === 'end') { base.current = null; if (!b.first && s.node?.mods.some((m) => m.on)) void setNode(s.node.id, {}, true); return; }
        const put = (d: Doc) => { const was = store.doc; store.set(d, !b.first); if (store.doc !== was) b.first = false; }, rig = b.doc.rig, j = rig?.joints.find((x) => x.name === s.joint);
        if (s.tab === 'rig' && rig && j) { const at = new THREE.Vector3(...j.at).applyMatrix4(mx).toArray() as V3; return put({ ...b.doc, recipe: null, rig: { ...rig, joints: rig.joints.map((x) => (x === j ? { ...j, at } : x)) } }); }
        if (s.tab === 'animate' && rig && j && s.clip) {
          const c = b.doc.clips.find((x) => x.id === s.clip!.id)!, pose = A.poseOf(c, s.time), w = A.placeJoints(rig, pose), i = rig.joints.indexOf(j), up = rig.joints.findIndex((x) => x.name === j.parent), pw = up < 0 ? new THREE.Quaternion() : w[up]!.turn; let next = c;
          if (s.ik && j.parent) { const goal = w[i]!.at.clone().applyMatrix4(mx).toArray() as V3; for (const [name, p] of A.reach(rig, pose, j.name, goal)) if (p.turn) next = A.setKey(next, name, 'turn', s.time, p.turn.toArray()); }
          else if (!j.parent && latest.current.ik) next = A.setKey(next, j.name, 'move', s.time, w[i]!.at.clone().applyMatrix4(mx).toArray());
          else { const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(mx)); next = A.setKey(next, j.name, 'turn', s.time, A.limited(rig, j, pw.clone().invert().multiply(q).multiply(w[i]!.turn).normalize()).toArray()); }
          return put({ ...b.doc, clips: b.doc.clips.map((x) => (x === c ? next : x)) });
        }
        const n = b.doc.nodes.find((x) => x.id === s.sel.node); if (!n) return; const mesh = M.transform(n.mesh, mx, s.inside ? s.places : undefined, s.soft), pivot = n.pivot && !s.inside ? new THREE.Vector3(...n.pivot).applyMatrix4(mx).toArray() as V3 : n.pivot;
        put({ ...b.doc, nodes: b.doc.nodes.map((x) => (x === n ? { ...n, mesh: s.inside ? M.shade(mesh, n.angle) : mesh, ...(n.shown && !s.inside ? { shown: M.transform(n.shown, mx) } : {}), pivot, own: true } : x)) });
      },
      brush(hit, state) {
        if (state === 'start') stroke.current = true;
        const s = latest.current, d = store.doc, n = d.nodes.find((x) => x.id === hit.node)!, paint = (m: M.Mesh): M.Mesh => {
          if (s.brush?.what === 'weight') { const i = d.rig?.joints.findIndex((j) => j.name === s.joint) ?? -1; return i < 0 ? m : A.paintWeights(m, i, hit.at, s.radius, s.strength, s.brush.how); }
          const count = M.pointCount(m), color = m.color?.slice() ?? new Float32Array(count * 3).fill(1), c = rgb(s.brush?.what === 'color' ? s.brush.color : '#ffffff'); for (let i = 0; i < count; i++) { const g = Math.hypot(...[0, 1, 2].map((q) => m.position[i * 3 + q]! - hit.at[q]!)); if (g < s.radius) { const k = s.strength * (1 - (g / s.radius) ** 2); for (let q = 0; q < 3; q++) color[i * 3 + q]! += (c[q]! - color[i * 3 + q]!) * k; } } return { ...m, color };
        };
        const mats = s.brush?.what === 'color' && !d.mats.find((m) => m.id === n.mat)!.tint ? d.mats.map((m) => (m.id === n.mat ? { ...m, tint: true } : m)) : d.mats;
        store.set({ ...d, mats, nodes: d.nodes.map((x) => (x === n ? { ...n, mesh: paint(n.mesh), ...(n.shown ? { shown: paint(n.shown) } : {}), own: true } : x)) }, !stroke.current);
        if (store.doc !== d) stroke.current = false;
      },
      frame: setFrame, time: (t) => setTime(t),
    };
    let v: Viewport; try { v = new Viewport(canvas.current!, on); } catch { setFailed('This browser cannot show 3D here. Turn on hardware acceleration and reload.'); return; } setView(v); if (store.doc.nodes.length) { v.show(store.doc); v.frame(); } return () => { v.dispose(); setView(null); };
  }, []);
  useEffect(() => { view?.show(doc); }, [doc, view]);
  useEffect(() => { view?.setLook(look, joint); }, [look, joint, view]);
  useEffect(() => { if (!view) return; view.joint = joint; view.overlays = { ...over, skeleton: over.skeleton || tab === 'rig' || tab === 'animate', collision: over.collision && tab === 'behave' }; view.overlay(); }, [over, tab, joint, view]);
  useEffect(() => { view?.play(clip); }, [clip, view]);
  useEffect(() => { if (view) view.playing = playing && !!clip; }, [playing, clip, view]);
  useEffect(() => { if (view) view.brush = brush ? radius : 0; }, [brush, radius, view]);
  useEffect(() => { if (view) view.turntable = spin; }, [spin, view]);
  useEffect(() => { view?.mark({ ...sel, places }, inside ? mode : 'object'); }, [sel, places, mode, inside, doc, view]);
  useEffect(() => {
    if (!view) return; if (brush || playing || base.current) { if (!base.current) view.handles(null); return; }
    if ((tab === 'rig' || tab === 'animate') && joint) { const p = view.jointAt(joint); if (!p) return view.handles(null); const root = !doc.rig?.joints.find((j) => j.name === joint)?.parent; if (tab === 'rig') { const j = doc.rig!.joints.find((x) => x.name === joint)!; return view.handles(j.at, 'translate'); } return clip ? view.handles(p.at, ik ? 'translate' : root ? 'rotate' : 'rotate', ik ? undefined : p.turn) : view.handles(null); }
    if (tab !== 'shape' || !node || tool === 'none') return view.handles(null);
    if (inside) { if (!places.size) return view.handles(null); const at = M.placesOf(node.mesh).at, c: V3 = [0, 0, 0]; for (const g of places) for (let i = 0; i < 3; i++) c[i]! += at[g * 3 + i]! / places.size; return view.handles(c, tool); }
    const b = M.bounds(D.seen(node)); view.handles(node.pivot ?? b.min.map((v, i) => (v + b.max[i]!) / 2) as V3, tool);
  }, [view, tab, joint, node, tool, inside, places, doc, brush, playing, ik, clip, time]);
  useEffect(() => { if (tab !== 'rig' && tab !== 'paint') setBrush(null); if (tab === 'rig') { setClipId(null); setPlaying(false); } if (look === 'weights' && tab !== 'rig') setLook('material'); }, [tab]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest?.('input, textarea, select, dialog')) return; if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); store.redo(); } else if (e.key === ' ' && latest.current.clip && !(e.target as HTMLElement).closest?.('button')) { e.preventDefault(); setPlaying((p) => !p); } else if (e.key === 'f' && !e.ctrlKey) view?.frame(latest.current.sel.node ? [latest.current.sel.node] : undefined); };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [view, store]);

  const f: Studio = { store, doc, view, origin: config.gameOrigin, lib, games, game, setGame, sel, select: (s) => setSel((x) => ({ ...x, ...s })), mode, setMode, tool, setTool, soft, setSoft, joint, setJoint, clip, setClip: setClipId, time, seek: (t) => { setTime(t); view?.seek(t); }, playing, setPlaying, brush, setBrush, radius, setRadius, strength, setStrength, look, setLook, ik, setIk, busy, run, returned, making, tell, reload, sheet, setSheet: (change) => running.drew(store, change), tab, setTab, open, setNode,
    setMat: (id, change, how) => store.set({ ...store.doc, mats: store.doc.mats.map((m) => (m.id === id ? { ...m, ...change } : m)) }, how), faults, setFaults, stats, trial: () => run('Opening a test world', async (say) => { setProblem(''); setTrial(await startTrial(store.doc, game || null, say)); }) };
  const keep = () => run('Saving', async (say) => { const d = store.doc, s = await save(d, say); store.saved = d; await reload(); return s.light ? 'Saved in your library, with a lighter copy for games' : 'Saved in your library'; });
  const close = () => { const t = trial!; setTrial(null); void endTrial(t).then(reload); };
  const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`), cost = !stats.triangles ? '' : stats.triangles > 100_000 || stats.textureBytes > 96 * 1048576 ? 'heavy' : stats.triangles > 25_000 || stats.textureBytes > 32 * 1048576 || stats.draws > 40 ? 'medium' : 'light';
  return <Ctx.Provider value={f}><main className="forge" data-tab={tab}>
    <header className="forge-top"><h1>Forge</h1><input className="forge-name" aria-label="Name of the model" value={doc.name} maxLength={34} onChange={(e) => store.set({ ...doc, name: e.target.value }, 'name')} />
      <button aria-label="Undo" title="Undo (Ctrl Z)" disabled={!store.past.length} onClick={() => store.undo()}>↶</button><button aria-label="Redo" title="Redo (Ctrl Y)" disabled={!store.future.length} onClick={() => store.redo()}>↷</button><button aria-expanded={past} onClick={() => setPast(!past)}>Versions</button>
      <span className="spacer" />{note && <span className={`forge-note${note.bad ? ' bad' : ''}`} role={note.bad ? 'alert' : 'status'}>{busy && <i className="forge-spin" />}{note.text}{share !== undefined && ` ${Math.round(share * 100)}%`}{!busy && note.again && <button onClick={() => { open(D.emptyDoc()); setNote(null); }}>Start new</button>}{!busy && <button className="quiet" aria-label="Dismiss" onClick={() => setNote(null)}>×</button>}</span>}
      {game && games.some((g) => g.id === game) && <Link className="button" href={`/g/${game}`}>Back to {games.find((g) => g.id === game)!.title}</Link>}
      <button disabled={!doc.nodes.length || !!busy} onClick={() => run('Writing the file', async () => { const b = await exportGlb(doc, { hidden: false }), a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${doc.name}.glb`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return `${kb(b.size)} written`; })}>Export .glb</button>
      <button className="primary" disabled={!doc.nodes.length || !!busy || !user} onClick={keep}>Save</button></header>
    {past && <div className="forge-past"><button onClick={() => { const n = window.prompt('Name this version', `Version ${store.versions.length + 1}`); if (n) store.keep(n.slice(0, 40)); }}>Keep this version</button>{store.versions.map((v) => <button key={v.at + v.name} onClick={() => store.set(v.doc)}>{v.name}<small>{new Date(v.at).toLocaleTimeString()}</small></button>)}{!store.versions.length && <small>Named versions stay until you close or reload the page. Save keeps the model for good.</small>}</div>}
    <div className="forge-body">
      <section className="forge-side" aria-label="Tools"><nav aria-label="Steps">{TABS.map(([t, l]) => <button key={t} aria-current={tab === t ? 'step' : undefined} onClick={() => setTab(t)}>{l}</button>)}</nav>
        <div className="forge-panel">{!user && !restoring && <Notice>Sign in to make things with the genie, save and test. Opening and changing a file works without. <button onClick={() => void requireUser().catch(() => {})}>Sign in</button></Notice>}
          <div hidden={tab !== 'create'}><CreatePanel /></div><div hidden={tab !== 'concept'}><ConceptPanel /></div>{tab === 'shape' && <ShapePanel />}{tab === 'paint' && <PaintPanel />}{tab === 'rig' && <RigPanel />}{tab === 'animate' && <AnimatePanel />}{tab === 'behave' && <BehavePanel />}</div></section>
      <section className="forge-view" aria-label="Model">
        <div className="forge-bar"><select aria-label="How it is shown" value={look} onChange={(e) => setLook(e.target.value as Look)}>{LOOKS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <select aria-label="Look from" value="" onChange={(e) => view?.from(e.target.value as 'front')}><option value="">View…</option>{['front', 'back', 'left', 'right', 'top', 'bottom', 'three-quarter'].map((v) => <option key={v}>{v}</option>)}</select>
          <button aria-pressed={flat} onClick={() => { view?.flat(!flat); setFlat(!flat); }}>{flat ? 'Flat' : 'Perspective'}</button><button aria-pressed={spin} onClick={() => setSpin(!spin)}>Turntable</button><button onClick={() => view?.frame()}>Fit</button><button aria-expanded={show} onClick={() => setShow(!show)}>Show and light</button></div>
        {show && <div className="forge-pop">{OVER.map(([k, t]) => <Tick key={k} label={t} on={over[k]} onChange={(on) => setOver({ ...over, [k]: on })} />)}{([['angle', 'Light from', -180, 180, 1], ['height', 'Light height', 0, 90, 1], ['key', 'Main light', 0, 6, 0.1], ['fill', 'Fill light', 0, 4, 0.1], ['rim', 'Rim light', 0, 6, 0.1], ['sky', 'Surroundings', 0, 2, 0.05]] as const).map(([k, t, a, b, s]) => <Slide key={k} label={t} min={a} max={b} step={s} value={light[k]} onChange={(v) => { const l = { ...light, [k]: v }; setLight(l); view?.light(l); }} />)}</div>}
        <div className="forge-canvas"><canvas ref={canvas} aria-label="3D view" />{!doc.nodes.length && !failed && <p className="forge-empty">Say what it should be, or open a model.<br />Drag turns the view, right-drag moves it, the wheel zooms.</p>}{failed && <p className="forge-empty bad">{failed}</p>}</div>
        <dl className="forge-stats" aria-label="Measured">{([['Triangles', stats.triangles.toLocaleString('en')], ['Vertices', stats.points.toLocaleString('en')], ['Meshes', stats.meshes], ['Materials', stats.materials], ['Bones', stats.bones], ['Draw calls', frame.draws], ['Textures', `${stats.textures}, ${kb(stats.textureBytes)}`], ['Size', `${stats.size.map((v) => (Number.isFinite(v) ? Math.max(0, v).toFixed(2) : '0')).join(' × ')} m`], ['Frame', `${frame.fps ? `${frame.fps} fps, ` : ''}${frame.ms.toFixed(1)} ms`], ['In a game', cost || '—']] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {tab === 'animate' && <Timeline />}
      </section>
      <Outline />
    </div>
    {trial && <Modal label="Test in world" onDismiss={close}><div className="forge-trial"><header><strong>Test world</strong><small>Private and temporary. Your game and map are not changed.</small><span className="spacer" /><button className="primary" data-initial-focus onClick={close}>Close the test</button></header>{problem && <Notice bad>{problem}</Notice>}<div className="stage"><GameFrame gameOrigin={config.gameOrigin} gameId={trial.game} version="draft" draftKey={trial.key} draftRevision={trial.draft} player={playerFor(user)} onError={(e) => setProblem(e.message)} /></div></div></Modal>}
  </main></Ctx.Provider>;
}
