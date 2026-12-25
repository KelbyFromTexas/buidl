import { validateSpatial, type SpatialEvidence } from '../../engine/spatial-evidence.js';

// Pure helpers for the two untrusted-ish inputs: the game frame and the wish event stream.

export const MAX_NET_BYTES = 8 * 1024;

export type Place = { x: number; y: number; z: number; yaw: number };

export type Inspection = {
  lines: { level: string; text: string }[];
  dropped: number;
  spatial?: SpatialEvidence | null;
  count: number;
  things: { id: string; x: number; y: number; z: number; state: string }[];
  stats: Record<'fps' | 'ms' | 'calls' | 'triangles' | 'objects' | 'geometries' | 'textures', number>;
  profile: FrameProfile | null;
};
/** Where a frame's time and the memory go (engine/profile.js). `gpu` is null where the graphics card cannot be timed. */
export type FrameProfile = {
  frame: Record<'middle' | 'slow' | 'worst' | 'count', number>;
  cpu: [string, number][]; gpu: [string, number][] | null; gpuTotal: number;
  long: { ms: number; part: string; partMs: number; shaders: number; textures: number }[];
  memory: { exact: boolean; total: number; textures: number; shapes: number; page: number; largest: { kind: string; name: string; bytes: number }[] };
};

export type SceneInfo = {
  items: { key: string; label: string; group: string; kind?: string; ambiguous?: boolean; changed?: boolean; locked?: boolean; hidden?: boolean }[];
  selected: Selected | null;
  selection?: Selected[];
  total?: number;
  snapSettings?: { move: number; turn: number; size: number };
  space?: 'world' | 'local';
  camera?: { position: number[]; target: number[]; projection: 'perspective' | 'ortho'; zoom: number };
  editError?: string;
  tool: string;
  snap: boolean;
  land: boolean;
  lost: number;
  prefabs: string[];
};
export type Selected = {
  key: string; x: number; z: number; r: number; s: number; h: number; radius: number; color: number;
  what: string; name: string; text: string; does: string;
};

/** What a game may ask of the player's wallet. Every one but refresh and spend is shown to the player first. */
export type WalletAsk =
  | { do: 'connect' }
  | { do: 'refresh' }
  | { do: 'end' }
  | { do: 'prove' }
  | { do: 'buy'; id: string }
  | { do: 'use'; id: string }
  | { do: 'claim'; id: string }
  | { do: 'burn'; amount: string; mint: string; note: string }
  | { do: 'send'; to: string; amount: string; mint?: string; note: string }
  | { do: 'session'; to: string; amount: string; mint: string; minutes: number; note: string }
  | { do: 'spend'; amount: string };

import { parseDataRequest, type DataRequest } from '../../engine/public-data.js';

export type FrameMessage =
  | ({ type: 'public-data'; id: number } & DataRequest)
  | { type: 'wallet'; id: number; ask: WalletAsk | null }
  | { type: 'scene'; data: SceneInfo }
  | { type: 'layout'; layout: Record<string, unknown> }
  | { type: 'undo'; redo: boolean }
  | { type: 'inspect'; data: Inspection }
  | { type: 'ready' }
  | { type: 'prepared' }
  | { type: 'handoff-state'; id: string; state: ReturnType<typeof validateHandoff> }
  | { type: 'handoff-restored'; id: string }
  | { type: 'handoff-activated'; id: string }
  | { type: 'tweaks-applied'; id: string }
  | { type: 'handoff-failed'; id: string; message: string }
  | { type: 'summon' }
  | { type: 'graphics-lost' }
  | { type: 'where'; at: Place }
  | { type: 'save'; data: unknown }
  | { type: 'award'; id: string; title: string }
  | { type: 'net'; wire: string; t: string }
  | { type: 'error'; message: string; stack: string };

import { cleanLayout } from '../../engine/layout.js';
import { validateHandoff } from '../../engine/handoff.js';

const encoder = new TextEncoder();
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const AMOUNT = /^\d{1,20}(\.\d{1,18})?$/;
function parseAsk(a: unknown): WalletAsk | null {
  if (!isObject(a)) return null;
  if (a.do === 'connect' || a.do === 'refresh' || a.do === 'end' || a.do === 'prove') return { do: a.do };
  if (a.do === 'buy' || a.do === 'use' || a.do === 'claim') return typeof a.id === 'string' && /^[a-z0-9-]{1,30}$/.test(a.id) ? { do: a.do, id: a.id } : null;
  if (typeof a.amount !== 'string' || !AMOUNT.test(a.amount)) return null;
  if (a.do === 'spend') return { do: 'spend', amount: a.amount };
  const mint = typeof a.mint === 'string' && ADDRESS.test(a.mint) ? a.mint : undefined;
  if (a.mint !== undefined && !mint) return null;
  // the game's words, without anything that could hide or reorder the rest of the line
  const note = typeof a.note === 'string' ? a.note.replace(/[^\P{C}]|\p{Default_Ignorable_Code_Point}/gu, '').slice(0, 80) : '';
  if (a.do === 'burn') return mint ? { do: 'burn', amount: a.amount, mint, note } : null;
  if (typeof a.to !== 'string' || !ADDRESS.test(a.to)) return null;
  if (a.do === 'send') return { do: 'send', to: a.to, amount: a.amount, mint, note };
  if (a.do !== 'session' || !mint) return null;
  const minutes = typeof a.minutes === 'number' && a.minutes >= 1 ? Math.min(240, Math.round(a.minutes)) : 30;
  return { do: 'session', to: a.to, amount: a.amount, mint, minutes, note };
}

// Unlike `$`, a negated alphabet check cannot accept a terminal line break.
const handoffId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 64 && !/[^a-zA-Z0-9_-]/.test(v);
/** Strict handshake envelopes: no extra fields, getters, symbols, or inherited data. */
function handoffEnvelope(data: Record<string, unknown>, keys: string[]): boolean {
  const names = Reflect.ownKeys(data);
  return names.length === keys.length && keys.every(key => {
    const d = Object.getOwnPropertyDescriptor(data, key);
    return !!d?.enumerable && Object.hasOwn(d, 'value');
  });
}

/** Validates a message from the game frame. Anything unexpected is dropped. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  try { return parseFrameMessageInner(data); } catch { return null; }
}

function parseFrameMessageInner(data: unknown): FrameMessage | null {
  if (!isObject(data) || ![Object.prototype, null].includes(Object.getPrototypeOf(data))) return null;
  const marker = Object.getOwnPropertyDescriptor(data, 'genie');
  const messageType = Object.getOwnPropertyDescriptor(data, 'type');
  if (!marker || !Object.hasOwn(marker, 'value') || marker.value !== 1 || !messageType || !Object.hasOwn(messageType, 'value') || typeof messageType.value !== 'string') return null;
  if (messageType.value === 'prepared') return handoffEnvelope(data, ['genie', 'type']) ? { type: 'prepared' } : null;
  if (messageType.value === 'handoff-state') {
    if (!handoffEnvelope(data, ['genie', 'type', 'id', 'state']) || !handoffId(data.id)) return null;
    return { type: 'handoff-state', id: data.id, state: validateHandoff(data.state) };
  }
  if (messageType.value === 'handoff-restored' || messageType.value === 'handoff-activated' || messageType.value === 'tweaks-applied') {
    if (!handoffEnvelope(data, ['genie', 'type', 'id']) || !handoffId(data.id)) return null;
    return { type: messageType.value, id: data.id };
  }
  if (messageType.value === 'handoff-failed') {
    if (!handoffEnvelope(data, ['genie', 'type', 'id', 'message']) || !handoffId(data.id) || typeof data.message !== 'string' || !data.message.trim()) return null;
    return { type: 'handoff-failed', id: data.id, message: data.message.slice(0, 500) };
  }
  if (data.type === 'ready') return { type: 'ready' };
  if (data.type === 'summon') return { type: 'summon' };
  if (data.type === 'graphics-lost') return { type: 'graphics-lost' };
  if (data.type === 'where') {
    const at = data.at;
    if (!isObject(at) || ![at.x, at.y, at.z, at.yaw].every(Number.isFinite)) return null;
    return { type: 'where', at: { x: at.x, y: at.y, z: at.z, yaw: at.yaw } as Place };
  }
  if (data.type === 'public-data') {
    if (!handoffEnvelope(data, ['genie', 'type', 'id', 'source', 'params']) || !Number.isSafeInteger(data.id) || Number(data.id) <= 0) return null;
    const request = parseDataRequest(data.source, data.params);
    return request ? { type: 'public-data', id: data.id as number, ...request } : null;
  }
  if (data.type === 'wallet') return Number.isSafeInteger(data.id) ? { type: 'wallet', id: data.id as number, ask: parseAsk(data.ask) } : null;
  if (data.type === 'layout') return { type: 'layout', layout: cleanLayout(data.layout) };
  if (data.type === 'undo') return { type: 'undo', redo: data.redo === true };
  if (data.type === 'scene') {
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const text = (v: unknown, max = 60) => (typeof v === 'string' ? v.slice(0, max) : '');
    const selected = (s: unknown): Selected | null => isObject(s) ? {
      key: text(s.key), x: num(s.x), z: num(s.z), r: num(s.r), s: num(s.s) || 1, h: num(s.h), radius: num(s.radius), color: num(s.color),
      what: text(s.what), name: text(s.name), text: text(s.text, 100), does: text(s.does),
    } : null;
    const camera = data.camera;
    const vector = (x: unknown): x is number[] => Array.isArray(x) && x.length === 3 && x.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 100_000);
    const snap = isObject(data.snapSettings) ? data.snapSettings : undefined;
    return {
      type: 'scene',
      data: {
        items: (Array.isArray(data.items) ? data.items : []).slice(0, 1800).filter(isObject).map((i) => ({ key: text(i.key), label: text(i.label), group: text(i.group), kind: text(i.kind), ambiguous: i.ambiguous === true, changed: i.changed === true, locked: i.locked === true, hidden: i.hidden === true })),
        selected: selected(data.selected),
        selection: (Array.isArray(data.selection) ? data.selection : []).slice(0, 300).map(selected).filter((s): s is Selected => s !== null),
        total: Math.max(0, Math.min(10_000_000, num(data.total))),
        snapSettings: snap ? { move: Math.max(.01, Math.min(100, num(snap.move))), turn: Math.max(1, Math.min(180, num(snap.turn))), size: Math.max(.01, Math.min(10, num(snap.size))) } : undefined,
        space: data.space === 'local' ? 'local' : 'world',
        camera: isObject(camera) && vector(camera.position) && vector(camera.target) && typeof camera.zoom === 'number' && camera.zoom > 0 && camera.zoom < 10_000 ? { position: camera.position, target: camera.target, projection: camera.projection === 'ortho' ? 'ortho' : 'perspective', zoom: camera.zoom } : undefined,
        editError: text(data.editError, 200),
        tool: text(data.tool), snap: data.snap === true, land: data.land === true, lost: num(data.lost),
        prefabs: (Array.isArray(data.prefabs) ? data.prefabs : []).slice(0, 40).map((v) => text(v, 40)).filter(Boolean),
      },
    };
  }
  if (data.type === 'inspect') {
    const { stats } = data;
    const frameProfile = (p: unknown): FrameProfile | null => {
      if (!isObject(p) || !isObject(p.frame) || !isObject(p.memory)) return null;
      const { frame: f, memory: m } = p, parts = (o: unknown): [string, number][] => (isObject(o) ? Object.entries(o).slice(0, 24).map(([k, v]) => [text(k, 40), num(v)]) : []);
      const list = (v: unknown, most: number) => (Array.isArray(v) ? v : []).slice(0, most).filter(isObject);
      return {
        frame: { middle: num(f.middle), slow: num(f.slow), worst: num(f.worst), count: num(f.count) }, cpu: parts(p.cpu), gpu: isObject(p.gpu) ? parts(p.gpu) : null, gpuTotal: num(p.gpuTotal),
        long: list(p.long, 8).map((l) => ({ ms: num(l.ms), part: text(l.part, 40), partMs: num(l.partMs), shaders: num(l.shaders), textures: num(l.textures) })),
        memory: { exact: m.exact === true, total: num(m.total), textures: num(m.textures), shapes: num(m.shapes), page: num(m.page), largest: list(m.largest, 6).map((l) => ({ kind: text(l.kind, 20), name: text(l.name, 60), bytes: num(l.bytes) })) },
      };
    };
    if (!Array.isArray(data.lines) || !Array.isArray(data.things) || !isObject(stats)) return null;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    return {
      type: 'inspect',
      data: {
        lines: data.lines.slice(0, 30).filter(isObject).map((l) => ({
          level: ['info', 'warn', 'error'].includes(l.level as string) ? (l.level as string) : 'log', text: text(l.text, 500),
        })),
        spatial: validateSpatial(data.spatial),
        dropped: num(data.dropped),
        count: num(data.count),
        things: data.things.slice(0, 100).filter(isObject).map((t) => ({ id: text(t.id, 60), x: num(t.x), y: num(t.y), z: num(t.z), state: text(t.state, 300) })),
        stats: {
          fps: num(stats.fps), ms: num(stats.ms), calls: num(stats.calls), triangles: num(stats.triangles),
          objects: num(stats.objects), geometries: num(stats.geometries), textures: num(stats.textures),
        },
        profile: frameProfile(data.profile),
      },
    };
  }
  if (data.type === 'save') {
    try {
      const text = JSON.stringify(data.data);
      if (typeof text !== 'string' || encoder.encode(text).length > 16 * 1024) return null;
      return { type: 'save', data: JSON.parse(text) };
    } catch {
      return null;
    }
  }
  if (data.type === 'award') {
    if (typeof data.id !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(data.id) || typeof data.title !== 'string') return null;
    return { type: 'award', id: data.id, title: data.title.slice(0, 60) };
  }
  if (data.type === 'error') {
    if (typeof data.message !== 'string') return null;
    return {
      type: 'error',
      message: data.message.slice(0, 500),
      stack: typeof data.stack === 'string' ? data.stack.slice(0, 1500) : '',
    };
  }
  if (data.type === 'net') {
    let msg = data.msg;
    let wire: string;
    try {
      if (typeof msg === 'string') {
        if (msg.length > MAX_NET_BYTES) return null;
        wire = msg;
        msg = JSON.parse(msg);
      } else wire = JSON.stringify(msg);
    } catch {
      return null;
    }
    if (!isObject(msg) || typeof msg.t !== 'string' || typeof wire !== 'string') return null;
    // The trusted outer app alone may request a room resynchronization. A game
    // frame must never smuggle a reserved handoff control into the socket.
    if (msg.t === 'resync' || msg.t === 'prepared' || msg.t === 'tweaks-applied' || msg.t === 'handoff' || msg.t.startsWith('handoff-')) return null;
    if (wire.length > MAX_NET_BYTES || encoder.encode(wire).length > MAX_NET_BYTES) return null;
    return { type: 'net', wire, t: msg.t };
  }
  return null;
}

const MAX_ERROR_TEXT = 700;

/**
 * The wish offered for "Fix this". The errors are chosen by untrusted game code, so they are stripped of
 * invisible characters, "@" (path mentions), draft keys and anything that could close the data block, cut
 * short, and put in the composer for the owner to read before sending.
 */
export function errorWish(errors: { message: string; stack: string }[]): string {
  const text = errors
    .map((e) => [e.message, ...e.stack.split('\n').filter((l) => !l.includes(e.message)).slice(0, 2)].join('\n'))
    .join('\n')
    .replace(/\?k=[\w.\-]+/g, '')
    .replace(/[^\P{C}\n]/gu, ' ')
    .replace(/[@<>]|\p{Default_Ignorable_Code_Point}/gu, '')
    .slice(0, MAX_ERROR_TEXT)
    .trim();
  return `The game threw an error. Please fix it.\n<error_output>\n${text}\n</error_output>`;
}

export type GenieEvent =
  | { type: 'status'; text: string }
  | { type: 'say'; text: string }
  | { type: 'test'; ok: boolean; errors: string[] }
  | { type: 'route'; route: string; model?: string }
  | { type: 'review'; summary: string }
  | { type: 'done'; version?: number; summary: string; tweaks?: Record<string, unknown> }
  | { type: 'error'; message: string };

/** Incremental server-sent-events reader: feed it text chunks, get each event's JSON data. */
export function sseParser(onEvent: (e: GenieEvent) => void): (chunk: string) => void {
  let buffer = '';
  return (chunk) => {
    buffer += chunk;
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data) continue;
      try {
        const event: unknown = JSON.parse(data);
        if (isObject(event) && typeof event.type === 'string') onEvent(event as GenieEvent);
      } catch {
        // A malformed event is skipped; the stream carries on.
      }
    }
  };
}
