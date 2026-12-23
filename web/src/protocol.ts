// Pure helpers for the two untrusted-ish inputs: the game frame and the wish event stream.

export const MAX_NET_BYTES = 8 * 1024;

export type Place = { x: number; y: number; z: number; yaw: number };

export type Inspection = {
  lines: { level: string; text: string }[];
  dropped: number;
  count: number;
  things: { id: string; x: number; y: number; z: number; state: string }[];
  stats: Record<'fps' | 'ms' | 'calls' | 'triangles' | 'objects' | 'geometries' | 'textures', number>;
};

export type FrameMessage =
  | { type: 'inspect'; data: Inspection }
  | { type: 'ready' }
  | { type: 'summon' }
  | { type: 'where'; at: Place }
  | { type: 'save'; data: unknown }
  | { type: 'award'; id: string; title: string }
  | { type: 'net'; wire: string; t: string }
  | { type: 'error'; message: string; stack: string };

const encoder = new TextEncoder();
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validates a message from the game frame. Anything unexpected is dropped. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!isObject(data) || data.genie !== 1) return null;
  if (data.type === 'ready') return { type: 'ready' };
  if (data.type === 'summon') return { type: 'summon' };
  if (data.type === 'where') {
    const at = data.at;
    if (!isObject(at) || ![at.x, at.y, at.z, at.yaw].every(Number.isFinite)) return null;
    return { type: 'where', at: { x: at.x, y: at.y, z: at.z, yaw: at.yaw } as Place };
  }
  if (data.type === 'inspect') {
    const { stats } = data;
    if (!Array.isArray(data.lines) || !Array.isArray(data.things) || !isObject(stats)) return null;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
    return {
      type: 'inspect',
      data: {
        lines: data.lines.slice(0, 30).filter(isObject).map((l) => ({
          level: ['info', 'warn', 'error'].includes(l.level as string) ? (l.level as string) : 'log', text: text(l.text, 500),
        })),
        dropped: num(data.dropped),
        count: num(data.count),
        things: data.things.slice(0, 100).filter(isObject).map((t) => ({ id: text(t.id, 60), x: num(t.x), y: num(t.y), z: num(t.z), state: text(t.state, 300) })),
        stats: {
          fps: num(stats.fps), ms: num(stats.ms), calls: num(stats.calls), triangles: num(stats.triangles),
          objects: num(stats.objects), geometries: num(stats.geometries), textures: num(stats.textures),
        },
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
