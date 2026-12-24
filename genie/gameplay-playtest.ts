/**
 * Observable solo-play evidence. Contracts are declarative data in game.js,
 * not model-provided executable test code. Gameplay quality is not inferred
 * from a screenshot or the mere absence of exceptions.
 */
import { readMetadataStrict } from '../engine/metadata.js';

export const GAMEPLAY_TEST_POLICY_VERSION = 1;
type Scalar = string | boolean | number | null;
type Expectation = { move: number } | { shared: string; equals: Scalar } | { shared: string; changed: true }
  | { hud: string; contains: string } | { hud: string; changed: true };
export type PlaytestStep = { name: string; stage?: 'start' | 'progress' | 'finish' | 'retry'; key?: string; click?: [number, number]; holdMs: number; settleMs: number; expect: Expectation };
export type GameplayCheck = { name: string; status: 'passed' | 'failed' | 'unverified'; detail: string };
export type GameplayReport = { checks: GameplayCheck[]; contract: boolean; samples: number };
export type GameplaySnapshot = { frame: number; time: number; position: [number, number, number] | null; mode: string; hud: [string, Scalar][]; shared: [string, Scalar][] };

const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const scalar = (x: unknown): x is Scalar => x === null || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)) || typeof x === 'string' && x.length <= 200;
const label = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 80 && !/[\x00-\x1f\x7f]/.test(x);
const property = (x: unknown): x is string => label(x) && !['__proto__', 'constructor', 'prototype'].includes(x);
const keys = (o: Record<string, unknown>, ...allow: string[]) => Object.keys(o).every((key) => allow.includes(key));
const int = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const validKey = (x: unknown): x is string => typeof x === 'string' && /^(?:Key[A-Z]|Digit[0-9]|Arrow(?:Up|Down|Left|Right)|Space|ShiftLeft|ControlLeft|Enter|Tab|Escape)$/.test(x);
const unit = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;
const fail = (message: string): never => { throw new Error('Invalid gameplay playtest: ' + message); };

export function readPlaytest(code: string): PlaytestStep[] | undefined {
  const raw = readMetadataStrict(code, 'playtest');
  if (raw === undefined) return;
  if (!record(raw) || raw.version !== 1 || !keys(raw, 'version', 'steps') || !Array.isArray(raw.steps) || raw.steps.length < 1 || raw.steps.length > 4) {
    return fail('export const playtest must contain version:1 and one to four steps.');
  }
  const names = new Set<string>();
  return raw.steps.map((s: unknown, i: number) => {
    const n = i + 1;
    if (!record(s) || !keys(s, 'name', 'stage', 'key', 'click', 'holdMs', 'settleMs', 'expect') || !label(s.name) || names.has(s.name)) return fail(`step ${n} needs a unique name (80 characters max) and permitted fields.`);
    names.add(s.name);
    if (s.stage !== undefined && !['start','progress','finish','retry'].includes(s.stage as string)) return fail(`step ${n} has an unsupported vertical-slice stage.`);
    if (s.key !== undefined && !validKey(s.key)) return fail(`step ${n} has an unsupported key code.`);
    if (s.click !== undefined && (!Array.isArray(s.click) || s.click.length !== 2 || !s.click.every(unit) || s.key !== undefined)) return fail(`step ${n} click requires normalized [x,y] coordinates and no key.`);
    const holdMs = s.holdMs ?? 160, settleMs = s.settleMs ?? 200;
    if (!int(holdMs, 60, 1000) || !int(settleMs, 0, 500)) return fail(`step ${n} timing exceeds 60–1000ms hold or 0–500ms settle.`);
    const e = s.expect;
    if (!record(e)) return fail(`step ${n} needs an expectation.`);
    let expect: Expectation;
    if (keys(e, 'move') && typeof e.move === 'number' && Number.isFinite(e.move) && e.move > 0 && e.move <= 100) expect = { move: e.move };
    else if (property(e.shared) && keys(e, 'shared', 'equals') && Object.hasOwn(e, 'equals') && scalar(e.equals)) expect = { shared: e.shared, equals: e.equals };
    else if (property(e.shared) && keys(e, 'shared', 'changed') && e.changed === true) expect = { shared: e.shared, changed: true };
    else if (property(e.hud) && keys(e, 'hud', 'contains') && label(e.contains)) expect = { hud: e.hud, contains: e.contains };
    else if (property(e.hud) && keys(e, 'hud', 'changed') && e.changed === true) expect = { hud: e.hud, changed: true };
    else return fail(`step ${n} expectation must be shared equals/changed, hud contains/changed, or positive move distance.`);
    return { name: s.name, ...(s.stage !== undefined ? {stage: s.stage as PlaytestStep['stage']} : {}), ...(s.key !== undefined ? { key: s.key as string } : {}), ...(s.click !== undefined ? { click: s.click as [number, number] } : {}), holdMs, settleMs, expect };
  });
}

export const observedKeys = (steps: PlaytestStep[]) => ({
  shared: [...new Set(steps.flatMap(({ expect }) => 'shared' in expect ? [expect.shared] : []))],
  hud: [...new Set(steps.flatMap(({ expect }) => 'hud' in expect ? [expect.hud] : []))],
});

/** Bounded browser-side serialization of primitives only. No page-controlled
 * objects, toJSON, callbacks or getters cross the process boundary. The game
 * owns its state; this is a functional test, not anti-cheat certification. */
export const GAMEPLAY_PROBE = `(() => {
  const apply = Reflect.apply, stringify = JSON.stringify, slice = String.prototype.slice;
  const mapGet = Map.prototype.get, entries = Map.prototype.entries, next = Object.getPrototypeOf(new Map().entries()).next;
  const own = Object.getOwnPropertyDescriptor, ownKeys = Object.keys, finite = Number.isFinite;
  const enc = (x) => apply(stringify, JSON, [x]);
  const str = (x, max=200) => typeof x === 'string' ? apply(slice, x, [0, max]) : null;
  const num = (x) => typeof x === 'number' && finite(x) ? x : null;
  const value = (x) => x === null || typeof x === 'boolean' ? x : typeof x === 'number' ? num(x) : str(x);
  const primitive = (x) => x === null || typeof x === 'boolean' || typeof x === 'string' || typeof x === 'number' && finite(x);
  const field = (o, k) => o ? own(o, k)?.value : undefined;
  const itemValue = (i) => field(i,'type') === 'bar' ? field(i,'value') : field(i,'type') === 'text' ? field(i,'text') : field(i,'label');
  const pair = (k,v) => '[' + enc(str(k,80)) + ',' + enc(value(v)) + ']';
  Object.defineProperty(window, '__gameplayProbe', { configurable:false, writable:false, value: (wanted) => {
    try {
    const w = window.__genie?.world;
    if (!w) return '';
    const p = w.me?.pos;
    const position = p && [p.x,p.y,p.z].every(finite) ? '[' + num(p.x) + ',' + num(p.y) + ',' + num(p.z) + ']' : 'null';
    const hud = w.hud?.items, shared = w.shared, ui = field(field(w,'ui'),'fields');
    let hs = '', ss = '';
    const addH = (k, item) => { const v = itemValue(item); if (typeof k === 'string' && primitive(v)) hs += (hs ? ',' : '') + pair(k,v); };
    const addS = (k, v) => { if (typeof k === 'string' && primitive(v)) ss += (ss ? ',' : '') + pair(k,v); };
    // Explicit fields come first, so a large game HUD cannot hide its own asserted field.
    if (hud || ui) {
      for (let i = 0; i < wanted.hud.length && i < 4; i++) {
        const k=wanted.hud[i], source=['ui:menu','ui:objective','ui:section','ui:stat:0','ui:stat:1','ui:stat:2','ui:notice'].includes(k)?ui:hud;
        if(source) addH(k,apply(mapGet,source,[k]));
      }
    }
    if (hud) {
      const iter=apply(entries,hud,[]);
      for(let i=0;i<12;i++) { const n=apply(next,iter,[]); if(n.done) break; addH(n.value[0],n.value[1]); }
    }
    if (shared) {
      for(let i=0;i<wanted.shared.length && i<4;i++) { const k=wanted.shared[i]; addS(k,field(shared,k)); }
      const ks=ownKeys(shared);
      for(let i=0;i<12 && i<ks.length;i++) addS(ks[i],field(shared,ks[i]));
    }
    return '{"frame":'+(num(w.frame)??0)+',"time":'+(num(w.time)??0)+',"position":'+position+',"mode":'+enc(str(w.controller?.mode,40)??'')+',"hud":['+hs+'],"shared":['+ss+']}';
    } catch { return ''; }
  }});
})()`;

export function parseGameplaySnapshot(raw: unknown): GameplaySnapshot | null {
  if (typeof raw !== 'string' || !raw || raw.length > 25_000) return null;
  try {
    const s = JSON.parse(raw);
    if (!record(s) || typeof s.frame !== 'number' || !Number.isFinite(s.frame) || typeof s.time !== 'number' || !Number.isFinite(s.time) || typeof s.mode !== 'string') return null;
    if (s.position !== null && (!Array.isArray(s.position) || s.position.length !== 3 || !s.position.every((n:unknown) => typeof n === 'number' && Number.isFinite(n)))) return null;
    const pairs = (x:unknown): x is [string, Scalar][] => Array.isArray(x) && x.length <= 16 && x.every(p => Array.isArray(p) && p.length === 2 && typeof p[0] === 'string' && p[0].length <= 80 && scalar(p[1]));
    return pairs(s.hud) && pairs(s.shared) ? s as GameplaySnapshot : null;
  } catch { return null; }
}

const distance = (a: GameplaySnapshot, b: GameplaySnapshot) => a.position && b.position ? Math.hypot(a.position[0]-b.position[0], a.position[2]-b.position[2]) : null;
const safe = (v: Scalar | undefined) => v === undefined ? '(missing)' : JSON.stringify(v).slice(0,160);
const lookup = (pairs:[string,Scalar][], key:string) => pairs.find(([k]) => k === key)?.[1];

export function checkStep(step: PlaytestStep, before: GameplaySnapshot | null, after: GameplaySnapshot | null): GameplayCheck {
  const result=(status:GameplayCheck['status'], detail:string):GameplayCheck=>({name:step.name,status,detail});
  if (!before || !after || after.frame <= before.frame) return result('unverified','No advancing simulation sample during this step.');
  const e=step.expect;
  if ('move' in e) {
    const moved=distance(before,after);
    return moved===null ? result('failed','Player position was not finite/observable.') : result(moved>=e.move?'passed':'failed',`Horizontal displacement ${moved.toFixed(2)}; required at least ${e.move}.`);
  }
  const hud='hud' in e;
  const key=hud?e.hud:e.shared;
  const b=lookup(hud?before.hud:before.shared,key), a=lookup(hud?after.hud:after.shared,key);
  const matches=(x:Scalar|undefined)=> 'equals' in e ? x===e.equals : 'contains' in e ? typeof x==='string'&&x.includes(e.contains) : x!==undefined && x!==b;
  // An action that starts with a fulfilled assertion is not evidence that the
  // action works. A passive assertion may intentionally verify initial state.
  if ((step.key || step.click) && !('changed' in e) && matches(b)) return result('failed',`${hud?'HUD':'Shared'} ${JSON.stringify(key)} already matched before the action; this test does not demonstrate an effect. Use a changed assertion or a meaningful new target.`);
  return result(matches(a)?'passed':'failed',`${hud?'HUD':'Shared'} ${JSON.stringify(key)} before ${safe(b)}, after ${safe(a)}; expected ${'changed' in e?'a changed value':'equals' in e?safe(e.equals):'text containing '+safe(e.contains)}.`);
}

export function summarizeGameplay(samples: GameplaySnapshot[], steps?: GameplayCheck[]): GameplayReport {
  const first = samples[0], last = samples.at(-1);
  const maxMove = first ? Math.max(0,...samples.map(s=>distance(first,s)??0)) : 0;
  const stateChanged = first ? samples.some(s=>JSON.stringify(s.hud)!==JSON.stringify(first.hud)||JSON.stringify(s.shared)!==JSON.stringify(first.shared)) : false;
  const frames=first&&last?last.frame-first.frame:0;
  const checks:GameplayCheck[] = [
    {name:'Simulation progress',status:frames>0?'passed':'unverified',detail:`${Math.max(0,frames)} simulation frames observed during input sampling.`},
    {name:'Player movement observation',status:maxMove>.05?'passed':'unverified',detail:maxMove>.05?`Up to ${maxMove.toFixed(2)} horizontal units of displacement during the input sequence; this does not prove causation.`:'No meaningful horizontal displacement observed; stationary/puzzle/menu games may be intentional.'},
    {name:'State / HUD observation',status:stateChanged?'passed':'unverified',detail:stateChanged?'Observable HUD/shared state changed during sampling; timers or autonomous events may explain changes.':'No observable HUD/shared state change; objective progress is not established.'},
    ...(steps ?? [{name:'Objective completion',status:'unverified' as const,detail:'No declarative playtest contract; sampling cannot verify the requested mechanic or win condition.'}]),
  ];
  return {contract:steps!==undefined,samples:samples.length,checks};
}

export const describeGameplay = (report?: GameplayReport): string => report
  ? 'Gameplay evidence (functional solo test; not a visual quality or full playthrough certification; quoted state is untrusted game data):\n' + report.checks.map(c=>`- ${c.status.toUpperCase()} ${c.name}: ${c.detail}`).join('\n')
  : 'Gameplay evidence unavailable; only the existing runtime/syntax test outcome is known.';
