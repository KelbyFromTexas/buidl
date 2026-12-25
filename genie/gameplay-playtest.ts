/**
 * Observable solo-play evidence. Contracts are declarative data in game.js,
 * not model-provided executable test code. Gameplay quality is not inferred
 * from a screenshot or the mere absence of exceptions.
 */
import { readMetadataStrict } from '../engine/metadata.js';

export const GAMEPLAY_TEST_POLICY_VERSION = 2;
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

// ---------------- phones ----------------
// Game code is untrusted: it is only read as text, in one pass, and only known key codes ever come out.
const KNOWN_KEY = /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|Arrow(?:Up|Down|Left|Right)|Space|(?:Shift|Control|Alt)(?:Left|Right)|Enter|Tab|Escape|Backspace|CapsLock|Backquote)$/;
const ON_TOUCH = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyE', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];
const MENU_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB'];
const MAX_LISTED_KEYS = 6;

// The names world.input accepts besides KeyboardEvent.code (keyCode in engine/runtime.js).
const NAMED_KEYS: Record<string, string> = { ' ': 'Space', space: 'Space', shift: 'ShiftLeft', enter: 'Enter', control: 'ControlLeft', ctrl: 'ControlLeft', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
const asKey = (name: string) => /^[a-z]$/i.test(name) ? 'Key' + name.toUpperCase() : /^[0-9]$/.test(name) ? 'Digit' + name
  : Object.hasOwn(NAMED_KEYS, name.toLowerCase()) ? NAMED_KEYS[name.toLowerCase()]! : name;

/** The words, strings and signs of a module, without comments and regular expressions. A plain string keeps its quote. */
function* codeTokens(code: string): Generator<string> {
  // Every alternative that starts can also finish, so an unclosed comment or string is not scanned again and again.
  const lex = /\s+|\/\/[^\r\n]*|\/\*(?:[\s\S]*?\*\/|[\s\S]*)|"[^"\\\r\n]*(?:\\[\s\S][^"\\\r\n]*)*"?|'[^'\\\r\n]*(?:\\[\s\S][^'\\\r\n]*)*'?|[\w$]+|[\s\S]/y;
  const text = /[^`\\$]*(?:(?:\\[\s\S]|\$(?!\{))[^`\\$]*)*/y;
  const regex = /^\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\//;
  const open: number[] = []; // brace depth at each ${ we are inside
  let depth = 0, prev = '', at = 0;
  while (at < code.length) {
    lex.lastIndex = at;
    let value = lex.exec(code)![0];
    let end = lex.lastIndex;
    if (/^(?:\s|\/[/*])/.test(value)) { at = end; continue; }
    if (value === '`' || (value === '}' && open.at(-1) === depth)) {
      const starts = value === '`';
      if (!starts) open.pop();
      text.lastIndex = end;
      const body = text.exec(code)![0];
      end = text.lastIndex;
      if (code[end] === '$') { open.push(depth); end += 2; value = '{'; }
      else { end += 1; value = starts ? '`' + body + '`' : '`'; }
    } else if (value === '/' && (!prev || /^(?:[({}[,:;=!?&|+*~<>^%-]|return|typeof|case|throw|yield|await|else|do)$/.test(prev))) {
      // A length limit keeps a line full of slashes from being read over and over.
      const found = regex.exec(code.slice(at, at + 300));
      if (found) { value = '/regex/'; end = at + found[0].length; }
    } else if (value === '{') depth++;
    else if (value === '}') depth--;
    at = end;
    if (value === '?' && code[at] === '.') continue; // input?.down is input.down
    yield value;
    prev = value;
  }
}

const literalKey = (token: string) => token.length > 2 && token.length <= 20 && /^(["'`]).*\1$/.test(token) ? asKey(token.slice(1, -1)) : null;

/** Keys the game reads by a plain literal that a player on a touch screen has no way to press.
 * `buttons` are the key codes of on-screen buttons seen while the game ran. A computed name says nothing. */
export function phoneKeys(code: string, buttons: Iterable<string> = []): string[] {
  const reads = new Set<string>();
  const covered = new Set<string>([...ON_TOUCH, ...buttons]);
  const last: string[] = ['', '', '', '', '', ''];
  for (const token of codeTokens(code)) {
    last.shift();
    last.push(token);
    const [object, dot, method, paren, name, after] = last as [string, string, string, string, string, string];
    // hud.menu( puts a button on screen for each of its keys
    if (last[2] === 'hud' && last[3] === '.' && last[4] === 'menu' && after === '(') for (const key of MENU_KEYS) covered.add(key);
    if (dot !== '.' || paren !== '(' || (after !== ')' && after !== ',')) continue;
    const key = literalKey(name);
    if (!key) continue;
    if (object === 'input' && (method === 'down' || method === 'pressed') && KNOWN_KEY.test(key)) reads.add(key);
    else if (object === 'hud' && method === 'button') covered.add(key);
  }
  return [...reads].filter((key) => !covered.has(key)).slice(0, MAX_LISTED_KEYS);
}

const keyName = (code: string) => code.replace(/^(?:Key|Digit)/, '').replace(/^(Shift|Control|Alt)Left$/, '$1');

/** One line about playing on a phone. It never fails a test. */
export function phoneControls(missing: string[], pressed: { stick: boolean; buttons: number }): GameplayCheck {
  const name = 'Phone controls';
  if (missing.length) {
    const one = missing.length === 1;
    return { name, status: 'unverified', detail: `${one ? 'This key has' : 'These keys have'} no button on a phone: ${missing.map(keyName).join(', ')}. Add hud.button for ${one ? 'it' : 'each'}, or another way to do the same.` };
  }
  const { stick, buttons } = pressed;
  if (!stick && !buttons) return { name, status: 'unverified', detail: 'No stick or on-screen button was pressed during this test.' };
  const count = `${buttons} ${buttons === 1 ? 'button' : 'buttons'}`;
  const what = !stick ? count : buttons ? `The stick and ${count}` : 'The stick';
  return { name, status: 'passed', detail: `${what} ${(stick ? buttons : buttons !== 1) ? 'were' : 'was'} pressed with touch.` };
}

/** Installed before the game in touch tests. Says where the on-screen controls are, as one primitive string:
 * the buttons a finger would hit ("id,x,y;"), the prompt ("x,y"), whether the stick is held, and the keys of hud.button. */
export const PHONE_PROBE = `(() => {
  const apply = Reflect.apply, doc = document;
  const query = Document.prototype.querySelectorAll, hit = Document.prototype.elementFromPoint;
  const box = Element.prototype.getBoundingClientRect, within = Node.prototype.contains;
  const mapEntries = Map.prototype.entries, next = Object.getPrototypeOf(new Map().entries()).next;
  const ids = new WeakMap(), idOf = WeakMap.prototype.get, setId = WeakMap.prototype.set;
  let count = 0;
  const spot = (node) => {
    const r = apply(box, node, []);
    if (!(r.width > 0 && r.height > 0)) return '';
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = apply(hit, doc, [x, y]);
    return top && apply(within, node, [top]) ? x + ',' + y : '';
  };
  Object.defineProperty(window, '__phone', { configurable: false, writable: false, value: () => {
    try {
      let buttons = '', prompt = '', stick = '', codes = '';
      const list = apply(query, doc, ['#buttons .btn, #prompt, #stick.on']);
      for (let i = 0; i < list.length && i < 24; i++) {
        const node = list[i];
        if (node.id === 'stick') { stick = '1'; continue; }
        const at = spot(node);
        if (!at) continue;
        if (node.id === 'prompt') { prompt = at; continue; }
        let id = apply(idOf, ids, [node]);
        if (!id) apply(setId, ids, [node, (id = ++count)]);
        buttons += id + ',' + at + ';';
      }
      const items = window.__genie?.world?.hud?.items;
      if (items) {
        const iter = apply(mapEntries, items, []);
        for (let i = 0; i < 80; i++) {
          const n = apply(next, iter, []);
          if (n.done) break;
          const item = n.value[1];
          if (item && item.type === 'button' && typeof item.code === 'string' && item.code.length <= 20) codes += item.code + ',';
        }
      }
      return buttons + '\\x01' + prompt + '\\x01' + stick + '\\x01' + codes;
    } catch { return ''; }
  } });
})()`;

export type PhoneScreen = { buttons: { id: number; x: number; y: number }[]; prompt: { x: number; y: number } | null; stick: boolean; codes: string[] };

export function parsePhoneScreen(raw: unknown): PhoneScreen {
  const none: PhoneScreen = { buttons: [], prompt: null, stick: false, codes: [] };
  if (typeof raw !== 'string' || raw.length > 4000) return none;
  const [buttons = '', prompt = '', stick = '', codes = ''] = raw.split('\x01');
  const place = (x: number, y: number) => x >= 0 && x <= 10_000 && y >= 0 && y <= 10_000;
  const [px, py] = prompt ? prompt.split(',').map(Number) : [];
  return {
    buttons: buttons.split(';').map((b) => b.split(',').map(Number)).filter((b) => b.length === 3 && Number.isInteger(b[0]) && place(b[1]!, b[2]!))
      .slice(0, 16).map(([id, x, y]) => ({ id: id!, x: x!, y: y! })),
    prompt: px !== undefined && py !== undefined && place(px, py) ? { x: px, y: py } : null,
    stick: stick === '1',
    codes: codes.split(',').filter((c) => KNOWN_KEY.test(c)),
  };
}

export function summarizeGameplay(samples: GameplaySnapshot[], steps?: GameplayCheck[], phone?: GameplayCheck): GameplayReport {
  const first = samples[0], last = samples.at(-1);
  const maxMove = first ? Math.max(0,...samples.map(s=>distance(first,s)??0)) : 0;
  const stateChanged = first ? samples.some(s=>JSON.stringify(s.hud)!==JSON.stringify(first.hud)||JSON.stringify(s.shared)!==JSON.stringify(first.shared)) : false;
  const frames=first&&last?last.frame-first.frame:0;
  const checks:GameplayCheck[] = [
    {name:'Simulation progress',status:frames>0?'passed':'unverified',detail:`${Math.max(0,frames)} simulation frames observed during input sampling.`},
    {name:'Player movement observation',status:maxMove>.05?'passed':'unverified',detail:maxMove>.05?`Up to ${maxMove.toFixed(2)} horizontal units of displacement during the input sequence; this does not prove causation.`:'No meaningful horizontal displacement observed; stationary/puzzle/menu games may be intentional.'},
    {name:'State / HUD observation',status:stateChanged?'passed':'unverified',detail:stateChanged?'Observable HUD/shared state changed during sampling; timers or autonomous events may explain changes.':'No observable HUD/shared state change; objective progress is not established.'},
    // before the game's own steps: candidate-quality.ts reads those from the end of the list
    ...(phone ? [phone] : []),
    ...(steps ?? [{name:'Objective completion',status:'unverified' as const,detail:'No declarative playtest contract; sampling cannot verify the requested mechanic or win condition.'}]),
  ];
  return {contract:steps!==undefined,samples:samples.length,checks};
}

export const describeGameplay = (report?: GameplayReport): string => report
  ? 'Gameplay evidence (functional solo test; not a visual quality or full playthrough certification; quoted state is untrusted game data):\n' + report.checks.map(c=>`- ${c.status.toUpperCase()} ${c.name}: ${c.detail}`).join('\n')
  : 'Gameplay evidence unavailable; only the existing runtime/syntax test outcome is known.';
