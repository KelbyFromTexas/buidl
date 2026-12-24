// Making a model: the whole line at once, one step at a time, or first on paper.
import { useEffect, useRef, useState } from 'react';
import { RIGS } from '../../../engine/forge.js';
import { api, type Make } from '../api.ts';
import { assetUrl } from '../AssetInspector.tsx';
import * as D from './doc.ts';
import { framesOf, importGlb } from './files.ts';
import { Box, cents, Num, Pick, pictures, Slide, Tick, useForge } from './kit.tsx';
import { KIND_INFO } from './addon.ts';
import * as M from './mesh.ts';
import { applyOps, describe } from './words.ts';
import { build, createAll, download, guess, paint, QUALITY, runJob, unpainted, type Quality, type Step } from './work.ts';

export const TEXTURES = [['256', '256'], ['512', '512'], ['1024', '1024'], ['2048', '2048'], ['4096', '4096']] as const;
export const RIG_LIST = Object.keys(RIGS);
export const WORDS = 9000;
const EXAMPLES = ['A weathered dwarven battle axe with a leather-wrapped ash handle', 'A grey wolf with a thick winter coat', 'A small stone well with a mossy wooden roof', 'A friendly brass robot with round eyes'];

/** The price of a paid step for exactly these settings, asked from the server. */
export function useQuote(kind: Make, options: Record<string, unknown>, from: string | undefined, on: boolean) {
  const [price, setPrice] = useState<number | null>(null), key = JSON.stringify([kind, options, from]);
  useEffect(() => { setPrice(null); if (!on) return; let live = true; const t = setTimeout(() => void api.quote(kind, { prompt: 'a model', from, options }).then((q) => { if (live) setPrice(q.price); }, () => {}), 300); return () => { live = false; clearTimeout(t); }; }, [key, on]);
  return price;
}
/** Pictures to work from: uploads, frames of a video, or ones in the library. */
export function References({ list, onChange }: { list: string[]; onChange(l: string[]): void }) {
  const f = useForge(), file = useRef<HTMLInputElement>(null);
  const add = (files: File[]) => f.run('Adding pictures', async (say) => {
    const found: File[] = []; for (const x of files) if (x.type.startsWith('video/')) { say('Taking pictures from the video'); found.push(...await framesOf(x, 4)); } else found.push(x);
    const ids = [...list]; for (const x of found.slice(0, 4)) { say(`Uploading ${x.name}`); const a = await api.upload(x); if (a.kind === 'picture' && !ids.includes(a.id)) ids.push(a.id); } await f.reload(); onChange(ids.slice(-4));
  });
  return <div className="forge-refs">
    {list.map((id) => <span key={id} className="forge-ref"><img src={assetUrl(f.origin, id)} alt="Reference" /><button className="quiet" aria-label="Remove this picture" onClick={() => onChange(list.filter((x) => x !== id))}>×</button></span>)}
    <input ref={file} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,video/*" aria-label="Reference pictures or video" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) add(l); }} />
    <button disabled={!!f.busy || list.length >= 4} onClick={() => file.current?.click()}>Add pictures or a video</button>
    {pictures(f.lib).length > 0 && <select aria-label="A picture from your library" value="" disabled={list.length >= 4} onChange={(e) => { if (e.target.value) onChange([...list, e.target.value].slice(0, 4)); }}><option value="">From library…</option>{pictures(f.lib).filter((a) => !list.includes(a.id)).slice(-60).reverse().map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
  </div>;
}

export function CreatePanel() {
  const f = useForge(), [prompt, setPrompt] = useState(''), [quality, setQuality] = useState<Quality>('mid'), [texture, setTexture] = useState('1024'), [rig, setRig] = useState('auto'), [kind, setKind] = useState('auto'), [how, setHow] = useState<'genie' | 'meshy'>('genie'), [sheet, setSheet] = useState(false), [place, setPlace] = useState(false);
  const [refs, setRefs] = useState<string[]>([]), [steps, setSteps] = useState<Step[]>([]), [triangles, setTriangles] = useState<number>(QUALITY.mid.triangles), [words, setWords] = useState(''), stop = useRef(false), file = useRef<HTMLInputElement>(null);
  const can = f.lib?.can, able = how === 'genie' ? !!can?.sculpt : !!can?.model, approved = Object.values(f.sheet.views).filter((v) => v.approved).map((v) => v.asset), using = [...approved, ...refs].slice(0, 4);
  const modelPrice = useQuote('model', { triangles, pbr: true, more: using.slice(1), ...(texture === '4096' ? { texture: 4096 } : {}) }, using[0], how === 'meshy' && !!can?.model), sheetPrice = useQuote('concept', { views: ['front', 'back', 'left', 'three-quarter'] }, undefined, sheet && !!can?.concept), cost = (how === 'meshy' ? modelPrice : 0), total = cost === null || (sheet && sheetPrice === null) ? null : cost + (sheet ? sheetPrice! : 0);
  const all = () => f.run('Ultimate Create', async (say) => {
    stop.current = false; let first = true;
    const show = (d: D.Doc) => { if (first) { f.open(d); first = false; } else f.store.set(d, true); };
    const d = await createAll({ prompt, quality, texture: +texture, kind, rig, how, pictures: using, sheet, game: place && f.game ? f.game : null, origin: f.origin }, (s) => { setSteps(s); const now = s.find((x) => x.state === 'working'); if (now) say(now.note || now.title, now.share); }, show, () => stop.current);
    f.store.saved = d; f.store.set(d, true); f.store.keep('Ultimate Create'); await f.reload(); if (d.clips[0]) { f.setClip(d.clips[0].id); f.setPlaying(true); } return 'Finished. Everything can still be changed.';
  });
  const model = () => f.run('Making the model', async (say) => {
    const base = { prompt, ...(using[0] ? { from: using[0] } : {}) };
    if (how === 'genie') { const j = await runJob('sculpt', { ...base, ...(rig !== 'auto' ? { rig } : {}), options: { triangles, more: using.slice(1) } }, say); say('Building the shape'); const d = await build({ ...j.result!.recipe, triangles }); d.behaviour.kind = kind === 'auto' ? guess(prompt, d.rig?.kind ?? null) : kind; f.open(d); return String(j.result!.note ?? 'Ready'); }
    const j = await runJob('model', { ...base, options: { triangles, pbr: true, more: using.slice(1), ...(texture === '4096' ? { texture: 4096 } : {}) } }, say); say('Reading the model'); f.open(D.recentre(await importGlb(await download(f.origin, j.assets[0]!), prompt.slice(0, 34)))); await f.reload(); return 'Ready';
  });
  const change = () => f.run('Changing the model', async (say) => {
    const d = f.store.doc, only = f.sel.node ? [d.nodes.find((n) => n.id === f.sel.node)!.name] : [], byRecipe = !!d.recipe && !d.nodes.some((n) => n.own && (!only.length || only.includes(n.name)));
    const j = await runJob('adjust', { prompt: words, select: only, ...(byRecipe ? { recipe: d.recipe } : { model: describe(d) }), ...(d.rig ? { rig: d.rig.kind } : {}) }, say), r = j.result!; let next: D.Doc;
    if (r.recipe) { say('Building the changed parts'); next = await build(r.recipe, d); } else { const { doc, done } = await applyOps(d, r.ops ?? [], only); if (!done) return 'The genie found nothing to change'; next = { ...doc, recipe: null }; }
    f.store.keep(`Before “${words.slice(0, 30)}”`); f.store.set(next); const again = unpainted(next), was = d.mats.find((m) => m.maps.base)?.maps.base?.width; if (was && again.length) f.store.set(await paint(next, again, was, say), true); setWords(''); return String(r.note ?? 'Changed');
  });
  const open = (list: File[]) => f.run('Opening', async (say) => { const x = list[0]!; if (x.size > 60 * 1024 * 1024) throw new Error('That file is over 60 MB'); say('Reading the model'); f.open(await importGlb(await x.arrayBuffer(), x.name.replace(/\.\w+$/, ''))); });
  const models = (f.lib?.assets ?? []).filter((a) => a.kind === 'model');
  return <>
    <div className="forge-hero">
      <label className="forge-words"><span>What should it be?</span><textarea rows={5} maxLength={WORDS} value={prompt} placeholder={EXAMPLES[0]} onChange={(e) => setPrompt(e.target.value)} /><small>{prompt.length.toLocaleString('en')} / 9,000</small></label>
      {!prompt && <div className="forge-chips">{EXAMPLES.map((x) => <button key={x} className="quiet" onClick={() => setPrompt(x)}>{x}</button>)}</div>}
      <References list={refs} onChange={setRefs} />{approved.length > 0 && <small>{approved.length} approved concept views are used too.</small>}
      <div className="forge-seg" role="group" aria-label="Quality">{(Object.keys(QUALITY) as Quality[]).map((k) => <button key={k} aria-pressed={quality === k} title={QUALITY[k].about} onClick={() => { setQuality(k); setTriangles(QUALITY[k].triangles); setTexture(String(QUALITY[k].texture)); }}>{QUALITY[k].title}</button>)}</div>
      <small>{QUALITY[quality].about} triangles</small>
      <div className="forge-row"><Num label="Triangles" value={triangles} step={500} onChange={(v) => setTriangles(Math.round(Math.max(300, Math.min(200_000, v))))} /><Pick label="Textures" value={texture} options={TEXTURES} onChange={setTexture} /></div>
      <div className="forge-row"><Pick label="Skeleton" value={rig} options={[['auto', 'Let it decide'], ['none', 'None'], ...RIG_LIST.map((r) => [r, r] as [string, string])]} onChange={setRig} /><Pick label="What it does" value={kind} options={[['auto', 'Guess from the words'], ...Object.entries(KIND_INFO).map(([k, v]) => [k, v.title] as [string, string])]} onChange={setKind} /></div>
      <Pick<string> label="Made by" value={how} options={[['genie', 'The genie, as parts you can edit'], ['meshy', `Meshy, as one detailed scan${modelPrice ? ` (${cents(modelPrice)})` : ''}`]]} onChange={(v) => setHow(v as 'genie' | 'meshy')} />
      <Tick label={`Draw concept pictures first${sheetPrice ? ` (${cents(sheetPrice)})` : ''}`} on={sheet} onChange={setSheet} />
      {f.game && <Tick label="Put it in the game I picked when it is done" on={place} onChange={setPlace} />}
      <button className="forge-ultimate" disabled={!!f.busy || !prompt.trim() || !able || (sheet && !can?.concept)} onClick={all}>ULTIMATE CREATE<small>{total === null ? 'asking the price…' : total ? `Uses Meshy, ${cents(total)}` : 'Model, textures, skeleton, movements, behaviour'}</small></button>
      <button disabled={!!f.busy || !prompt.trim() || !able} onClick={model}>Only the model</button>
      {f.lib && !able && <small className="bad">{how === 'genie' ? 'The genie is asleep, so nothing can be made from words now. Everything else here works.' : 'Meshy is not set up on this server.'}</small>}
    </div>
    {steps.length > 0 && <ol className="forge-steps" aria-label="Progress">{steps.map((s) => <li key={s.id} data-state={s.state}><strong>{s.title}</strong><span>{s.state === 'waiting' ? 'waiting' : s.note || s.state}{s.share !== undefined && s.state === 'working' ? ` ${Math.round(s.share * 100)}%` : ''}</span></li>)}</ol>}
    {f.busy === 'Ultimate Create' && <button onClick={() => { stop.current = true; f.tell('It stops after this step'); }}>Stop after this step</button>}
    {f.doc.nodes.length > 0 && <Box title="Change it in words">
      <textarea rows={3} maxLength={WORDS} aria-label="What to change" value={words} placeholder="Make the shoulders 20 percent wider" onChange={(e) => setWords(e.target.value)} />
      <small>{f.sel.node ? `Only “${f.doc.nodes.find((n) => n.id === f.sel.node)?.name}” may change.` : 'Pick a part first to keep all the others as they are.'}</small>
      <button className="primary" disabled={!!f.busy || !words.trim() || !can?.adjust} onClick={change}>Change it</button>
    </Box>}
    <Box title="Open a model" open={!f.doc.nodes.length}>
      <input ref={file} type="file" hidden accept=".glb" aria-label="Open a .glb file" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) open(l); }} />
      <div className="forge-row"><button disabled={!!f.busy} onClick={() => file.current?.click()}>Open a .glb file</button>
        <select aria-label="Open from library" value="" disabled={!!f.busy || !models.length} onChange={(e) => { const a = models.find((x) => x.id === e.target.value); if (a) f.run('Opening', async (say) => { say(`Reading ${a.name}`); f.open(await importGlb(await download(f.origin, a.id), a.name)); }); }}><option value="">{models.length ? 'From library…' : 'No models in your library'}</option>{[...models].reverse().map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      <div className="forge-chips" role="group" aria-label="Start from a shape">{(['box', 'ball', 'cylinder', 'cone', 'ring'] as const).map((t) => <button key={t} disabled={!!f.busy} onClick={() => f.run('Adding a shape', async () => { const made = await build({ name: f.doc.name, triangles: 1200, parts: [{ name: t, shapes: [SHAPE[t]] }] }), d = f.store.doc, n = made.nodes[0]!, mat = d.mats[0] ?? made.mats[0]!; let mesh = n.mesh; if (d.rig) mesh = M.copySkin(D.seen(d.nodes[0]!), mesh); const node = D.newNode(D.freeName(t, d.nodes.map((x) => x.name)), mesh, mat.id, { own: true }); f.store.set({ ...d, recipe: null, nodes: [...d.nodes, node], mats: d.mats.length ? d.mats : [mat] }); f.select({ node: node.id }); if (d.nodes.length === 0) f.view?.frame(); })}>+ {t}</button>)}</div>
    </Box>
  </>;
}
const SHAPE = { box: { type: 'box', at: [0, 0.5, 0], size: [1, 1, 1], round: 0.05 }, ball: { type: 'ball', at: [0, 0.5, 0], size: [1, 1, 1] }, cylinder: { type: 'cylinder', at: [0, 0.5, 0], r: 0.4, h: 1, round: 0.03 }, cone: { type: 'cylinder', at: [0, 0.5, 0], r: 0.45, r2: 0.02, h: 1 }, ring: { type: 'torus', at: [0, 0.1, 0], r: 0.4, r2: 0.1 } } as const;

const SIDES = [['front', 'Front'], ['back', 'Rear'], ['left', 'Left'], ['right', 'Right'], ['three-quarter', 'Three-quarter'], ['top', 'Top'], ['bottom', 'Bottom']] as const;
const DIALS = [['Proportions', ['as described', 'realistic', 'heroic', 'stocky', 'slender', 'big head, small body']], ['Silhouette', ['as described', 'simple and bold', 'spiky', 'rounded', 'layered']], ['Art direction', ['as described', 'realistic', 'hand-painted fantasy', 'clean low-poly', 'cartoon', 'dark gothic', 'science fiction', 'anime']], ['Symmetry', ['as described', 'symmetrical', 'asymmetrical']]] as const;
const LEVELS = [['Detail', 'detail density'], ['Damage', 'surface damage'], ['Age', 'age and weathering'], ['Stylised', 'stylisation'], ['Anatomy', 'anatomical accuracy']] as const;

export function ConceptPanel() {
  const f = useForge(), s = f.sheet, [want, setWant] = useState<string[]>(['front', 'back', 'left', 'three-quarter']), [dials, setDials] = useState<Record<string, string>>({}), [levels, setLevels] = useState<Record<string, number>>({}), [palette, setPalette] = useState(''), [stuff, setStuff] = useState(''), [edit, setEdit] = useState<{ view: string; words: string } | null>(null), [big, setBig] = useState<string | null>(null);
  const can = !!f.lib?.can.concept, price = useQuote('concept', { views: want }, s.refs[0], can && want.length > 0), one = useQuote('concept', { views: ['front'] }, undefined, can);
  const text = [s.prompt.trim(), ...DIALS.flatMap(([k]) => (dials[k] && dials[k] !== 'as described' ? [`${k}: ${dials[k]}`] : [])), ...(palette ? [`Colours: ${palette}`] : []), ...(stuff ? [`Materials: ${stuff}`] : []), ...LEVELS.flatMap(([k, w]) => (levels[k] !== undefined ? [`${w}: ${Math.round(levels[k]! * 100)} percent`] : []))].join('. ');
  const draw = (views: string[], from: string | undefined, prompt: string) => f.run('Drawing', async (say) => {
    const order = SIDES.map(([v]) => v as string).filter((v) => views.includes(v)), j = await runJob('concept', { prompt: prompt.slice(0, WORDS), ...(from ? { from } : {}), options: { views: order, ...(from ? { more: s.refs.filter((r) => r !== from).slice(0, 3) } : {}) } }, say);
    f.setSheet((x) => ({ ...x, views: { ...x.views, ...Object.fromEntries(j.assets.map((a, i) => [order[i] ?? order[0]!, { asset: a, approved: false }])) } })); await f.reload(); return `${j.assets.length} picture${j.assets.length === 1 ? '' : 's'} drawn`;
  });
  const good = SIDES.filter(([v]) => s.views[v]?.approved);
  return <>
    <label className="forge-words"><span>Describe it</span><textarea rows={6} maxLength={WORDS} value={s.prompt} placeholder="A scarred old wolf with a torn ear, thick grey coat, pale eyes…" onChange={(e) => f.setSheet((x) => ({ ...x, prompt: e.target.value }))} /><small>{s.prompt.length.toLocaleString('en')} / 9,000</small></label>
    <References list={s.refs} onChange={(refs) => f.setSheet((x) => ({ ...x, refs }))} />
    <Box title="Look"><div className="forge-two">{DIALS.map(([k, o]) => <Pick key={k} label={k} value={dials[k] ?? 'as described'} options={o.map((x) => [x, x] as [string, string])} onChange={(v) => setDials({ ...dials, [k]: v })} />)}</div>
      <label className="forge-num"><span>Colours</span><input value={palette} maxLength={200} placeholder="ash grey, bone, rust red" onChange={(e) => setPalette(e.target.value)} /></label><label className="forge-num"><span>Materials</span><input value={stuff} maxLength={200} placeholder="fur, worn leather, iron" onChange={(e) => setStuff(e.target.value)} /></label>
      {LEVELS.map(([k]) => <Slide key={k} label={k} min={0} max={1} step={0.05} value={levels[k] ?? 0.5} onChange={(v) => setLevels({ ...levels, [k]: v })} />)}</Box>
    <div className="forge-chips" role="group" aria-label="Views">{SIDES.map(([v, t]) => <button key={v} aria-pressed={want.includes(v)} onClick={() => setWant(want.includes(v) ? want.filter((x) => x !== v) : [...want, v])}>{t}</button>)}</div>
    <button className="primary" disabled={!!f.busy || !can || !want.length || !s.prompt.trim()} onClick={() => draw(want, s.refs[0], text)}>Draw {want.length} view{want.length === 1 ? '' : 's'}{price !== null ? ` · ${cents(price)}` : ''}</button>
    {f.lib && !can && <small className="bad">Concept pictures need Meshy, which is not set up on this server. You can still add your own pictures.</small>}
    <div className="forge-sheet">{SIDES.filter(([v]) => s.views[v]).map(([v, t]) => { const x = s.views[v]!; return <figure key={v} data-ok={x.approved}>
      <button className="quiet" aria-label={`Look at the ${t} view`} onClick={() => setBig(x.asset)}><img src={assetUrl(f.origin, x.asset)} alt={`${t} view`} /></button><figcaption>{t}{x.approved && ' ✓'}</figcaption>
      <div className="forge-chips"><button aria-pressed={x.approved} onClick={() => f.setSheet((q) => ({ ...q, views: { ...q.views, [v]: { ...x, approved: !x.approved } } }))}>{x.approved ? 'Approved' : 'Approve'}</button><button disabled={!!f.busy || !can} onClick={() => draw([v], v === 'front' ? s.refs[0] : s.views.front?.asset, text)}>Redraw</button><button onClick={() => setEdit({ view: v, words: '' })}>Edit</button></div>
      {edit?.view === v && <><input autoFocus aria-label={`What to change in the ${t} view`} placeholder="Give it a longer tail" maxLength={600} value={edit.words} onChange={(e) => setEdit({ view: v, words: e.target.value })} /><button disabled={!!f.busy || !can || !edit.words.trim()} onClick={() => { draw([v], x.asset, `Keep everything the same except: ${edit.words}`); setEdit(null); }}>Change this view{one !== null ? ` · ${cents(one)}` : ''}</button></>}
    </figure>; })}</div>
    {good.length > 0 && <button className="primary" onClick={() => f.setTab('create')}>Make a model from {good.length} approved view{good.length === 1 ? '' : 's'}</button>}
    {big && <button className="forge-big" aria-label="Close the picture" onClick={() => setBig(null)}><img src={assetUrl(f.origin, big)} alt="" /></button>}
  </>;
}
