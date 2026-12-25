// Public, read-only external data. No caller-supplied URLs, headers or credentials.
// The trusted outer app owns the network request; headless and staged worlds fail closed.
export const DATA_TIMEOUT_MS = 10000;
export const DATA_MAX_PENDING = 2;
export const DATA_MAX_PER_MINUTE = 12;
export const DATA_MAX_BYTES = 8192;

const plain = v => !!v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const exact = (v, keys) => plain(v) && Reflect.ownKeys(v).length === keys.length &&
  keys.every(k => { const d = Object.getOwnPropertyDescriptor(v, k); return d?.enumerable && Object.hasOwn(d, 'value'); });
const number = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const cleanText = (v, max) => typeof v === 'string' && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
export function parseDataRequest(source, params) {
  if (source === 'weather' && exact(params, ['lat', 'lon']) && number(params.lat,-90,90) && number(params.lon,-180,180))
    return { source, params: { lat: params.lat, lon: params.lon } };
  if (source === 'encyclopedia' && exact(params, ['topic']) && typeof params.topic === 'string' &&
      params.topic.length >= 1 && params.topic.length <= 96 && /^[\p{L}\p{N}\p{M} .,'’()_–-]+$/u.test(params.topic) && params.topic.trim())
    return { source, params: { topic: params.topic.normalize('NFC').replace(/’/g,"'").trim().replace(/ +/g,' ') } };
  return null;
}

const errors = new Set(['invalid-request','unavailable','busy','rate-limit','timeout','offline','forbidden','not-found','bad-response']);
export const dataFailure = error => ({ ok: false, error: errors.has(error) ? error : 'unavailable' });
export function parseDataAnswer(source, payload) {
  if (!plain(payload) || payload.source !== source || !Number.isSafeInteger(payload.fetchedAt) ||
      !Number.isSafeInteger(payload.expiresAt) || payload.fetchedAt < 0 || payload.expiresAt < payload.fetchedAt || !plain(payload.data)) return null;
  const {data, attribution} = payload;
  if (!plain(attribution) || !cleanText(attribution.name,100) || !cleanText(attribution.license,150) ||
      !cleanText(attribution.url,500)) return null;
  let url;
  try { url = new URL(attribution.url); } catch { return null; }
  const host = source === 'weather' ? 'open-meteo.com' : source === 'encyclopedia' ? 'en.wikipedia.org' : '';
  if (!host || url.protocol !== 'https:' || url.hostname !== host || url.port || url.username || url.password ||
      url.search || url.hash || (source === 'weather' ? url.pathname !== '/' : url.pathname !== '/' && !url.pathname.startsWith('/wiki/'))) return null;
  let result;
  if (source === 'weather' && number(data.latitude,-90,90) && number(data.longitude,-180,180) &&
      number(data.temperatureC,-150,100) && number(data.windKph,0,600) &&
      Number.isInteger(data.weatherCode) && number(data.weatherCode,0,99) &&
      typeof data.isDay === 'boolean' &&
      typeof data.observedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(data.observedAt) && Number.isFinite(Date.parse(data.observedAt)))
    result = { latitude:data.latitude, longitude:data.longitude, temperatureC:data.temperatureC, windKph:data.windKph,
      weatherCode:data.weatherCode, isDay:!!data.isDay, observedAt:data.observedAt };
  else if (source === 'encyclopedia' && cleanText(data.title,160) && cleanText(data.description,240) && cleanText(data.extract,1200))
    result = { title:data.title, description:data.description, extract:data.extract };
  if (!result) return null;
  return { ok:true, source, fetchedAt:payload.fetchedAt, expiresAt:payload.expiresAt, attribution:{name:attribution.name,url:url.href,license:attribution.license}, data:result };
}

export function createPublicData(request) {
  return Object.freeze({
    async get(source, params) {
      let parsed;
      try { parsed = parseDataRequest(source, params); } catch { /* malformed object */ }
      if (!parsed) return dataFailure('invalid-request');
      if (!request) return dataFailure('unavailable');
      try {
        const answer = await request(parsed);
        return answer?.ok === true ? parseDataAnswer(source, answer) ?? dataFailure('bad-response') : dataFailure(answer?.error);
      } catch { return dataFailure('unavailable'); }
    },
  });
}

/** Frame-side bounded request table. Browser-only timers are injected for tests. */
export function createDataClient({send, available, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout}) {
  const pending = new Map();
  let sequence=0, times=[];
  const finish = (id, result) => {
    const item=pending.get(id);
    if (!item) return;
    pending.delete(id); clearTimer(item.timer); item.resolve(result);
  };
  return {
    get pending() { return pending.size; },
    request(parsed) {
      if (!available()) return Promise.resolve(dataFailure('unavailable'));
      if (pending.size >= DATA_MAX_PENDING) return Promise.resolve(dataFailure('busy'));
      const at=now(); times=times.filter(t=>at-t<60000);
      if (times.length >= DATA_MAX_PER_MINUTE) return Promise.resolve(dataFailure('rate-limit'));
      times.push(at);
      return new Promise(resolve=>{
        const id=++sequence;
        const timer=setTimer(()=>finish(id,dataFailure('timeout')),DATA_TIMEOUT_MS);
        pending.set(id,{timer,resolve,source:parsed.source});
        try { send({ id, ...parsed }); } catch { finish(id,dataFailure('unavailable')); }
      });
    },
    receive(id, answer) {
      const item=pending.get(id);
      if (!item) return;
      finish(id,answer?.ok===true ? parseDataAnswer(item.source,answer) ?? dataFailure('bad-response') : dataFailure(answer?.error));
    },
  };
}
