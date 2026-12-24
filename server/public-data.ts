// A deliberately small, read-only public-data broker. Game code can name a
// source and submit its typed parameters; it can never choose a network URL,
// verb, host, headers, credentials, or a response projection.
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { HttpError } from './errors.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
export const SOURCES = ['weather', 'encyclopedia'] as const;
export type Source = typeof SOURCES[number];
export type PublicDataResult = { source: Source; fetchedAt: number; expiresAt: number; attribution: {name:string;url:string;license:string}; data: Record<string, string | number | boolean> };

type Prepared = { source: Source; url: URL; key: string; ttl: number; project(raw: unknown): PublicDataResult['data'] };
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
function exact(v: unknown, fields: string[]): v is Record<string, unknown> {
  return record(v) && Object.keys(v).length === fields.length && fields.every(k => Object.hasOwn(v,k));
}
function number(v: unknown, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new HttpError(400, 'Invalid public data parameters');
  return Math.round(v * 1000) / 1000;
}
function upstreamNumber(v: unknown, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw badUpstream();
  return v;
}
function badUpstream() { return new HttpError(502, 'Public data source returned an unavailable or invalid response'); }
function plain(v: unknown, max: number): string {
  if (typeof v !== 'string') throw badUpstream();
  return v.replace(/[\p{Cc}\p{Cf}]/gu,' ').trim().slice(0,max);
}
function prepared(source: unknown, params: unknown): Prepared {
  if (source === 'weather') {
    if (!exact(params,['lat','lon'])) throw new HttpError(400,'Weather requires numeric lat and lon');
    const lat = number(params.lat,-90,90), lon = number(params.lon,-180,180);
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({ latitude: String(lat), longitude: String(lon), current: 'temperature_2m,wind_speed_10m,weather_code,is_day', timezone: 'UTC', temperature_unit:'celsius', wind_speed_unit:'kmh' }).toString();
    return { source, url, key: `weather:${lat}:${lon}`, ttl: 5*MINUTE, project(raw) {
      if (!record(raw) || !record(raw.current)) throw badUpstream();
      const c = raw.current;
      if (typeof c.time !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(c.time) || !Number.isFinite(Date.parse(c.time+'Z'))) throw badUpstream();
      const isDay = upstreamNumber(c.is_day,0,1), weatherCode = upstreamNumber(c.weather_code,0,99);
      if (!Number.isInteger(isDay) || !Number.isInteger(weatherCode)) throw badUpstream();
      return { latitude: lat, longitude: lon, temperatureC: upstreamNumber(c.temperature_2m,-150,100),
        windKph: upstreamNumber(c.wind_speed_10m,0,600), weatherCode, isDay: isDay === 1, observedAt: c.time+'Z' };
    }};
  }
  if (source === 'encyclopedia') {
    if (!exact(params,['topic']) || typeof params.topic !== 'string' || params.topic.length > 96 || /[\p{Cc}\p{Cf}]/u.test(params.topic)) throw new HttpError(400,'Encyclopedia requires a short topic');
    const topic = params.topic.normalize('NFC').trim().replace(/ +/g,' ');
    if (!topic || !/^[\p{L}\p{M}\p{N} .,'()_–-]+$/u.test(topic)) throw new HttpError(400,'Invalid encyclopedia topic');
    const url = new URL('https://en.wikipedia.org/w/api.php');
    url.search = new URLSearchParams({ action:'query', prop:'extracts|description', exintro:'1', explaintext:'1', exchars:'1200', titles:topic, redirects:'1', format:'json', formatversion:'2' }).toString();
    return { source, url, key:`encyclopedia:${topic}`, ttl: 60*MINUTE, project(raw) {
      if (!record(raw) || !record(raw.query) || !Array.isArray(raw.query.pages) || raw.query.pages.length!==1) throw badUpstream();
      const page: unknown = raw.query.pages[0];
      if (!record(page)) throw badUpstream();
      if (page.missing === true) throw new HttpError(404,'No encyclopedia entry for that topic');
      return { title:plain(page.title,160), description:page.description === undefined ? '' : plain(page.description,240), extract:plain(page.extract,1200) };
    }};
  }
  throw new HttpError(400,'Unknown public data source');
}

// IPv4 only for now; do not accept ambiguous encodings, mapped IPv6, private,
// multicast, loopback, carrier NAT, link-local, benchmarking or reserved space.
export function publicIpv4(ip: string): boolean {
  if (isIP(ip) !== 4) return false;
  const [a,b,c] = ip.split('.').map(Number);
  return a! > 0 && a! < 224 && a !== 10 && a !== 127
    && !(a===100 && b!>=64 && b!<=127)
    && !(a===169 && b===254)
    && !(a===172 && b!>=16 && b!<=31)
    && !(a===192 && (b===0 || b===168 || (b===88 && c===99)))
    && !(a===198 && (b===18 || b===19 || (b===51 && c===100)))
    && !(a===203 && b===0 && c===113);
}

const MAX_BYTES = 64 * 1024;
const HOST_PATHS: Record<string,string> = { 'api.open-meteo.com':'/v1/forecast', 'en.wikipedia.org':'/w/api.php' };
type Resolver = (host:string)=>Promise<string[]>;
type ReadJson = (url:URL,signal:AbortSignal)=>Promise<unknown>;
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve,reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) { work.catch(()=>{}); abort(); return; }
    signal.addEventListener('abort',abort,{once:true});
    work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}

/** Resolve once, reject all suspicious records, and connect only to that fixed
 * address with TLS verification/SNI for the audited hostname. No second DNS
 * lookup, system proxy routing, cookies, redirects or compressed payloads. */
export function pinnedReader(resolve: Resolver = async host => (await lookup(host,{family:4,all:true})).map(x=>x.address), send: typeof request = request): ReadJson {
  return async (url,signal) => {
    if (url.protocol!=='https:' || url.port || url.username || url.password || url.hash || !Object.hasOwn(HOST_PATHS,url.hostname) || HOST_PATHS[url.hostname]!==url.pathname) throw badUpstream();
    signal.throwIfAborted();
    const addresses = await abortable(resolve(url.hostname),signal);
    if (!addresses.length || !addresses.every(publicIpv4)) throw badUpstream();
    signal.throwIfAborted();
    const address = addresses[0]!;
    return new Promise((resolve,reject)=>{
      const req = send({ protocol:'https:', hostname:address, port:443, servername:url.hostname,
        path:url.pathname+url.search, method:'GET', agent:false, rejectUnauthorized:true, signal,
        headers:{Host:url.hostname, Accept:'application/json', 'Accept-Encoding':'identity', 'User-Agent':'PumpEngine-PublicData/1.0 (+https://pumpengine.org)'} },res=>{
        const fail = () => { res.destroy(); reject(badUpstream()); };
        const length = res.headers['content-length'];
        if (res.statusCode!==200 || !/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']??'')
            || (res.headers['content-encoding'] && res.headers['content-encoding']!=='identity')
            || (length!==undefined && (!/^\d+$/.test(length)||Number(length)>MAX_BYTES))) { fail(); return; }
        const chunks: Buffer[]=[]; let bytes=0;
        res.on('data',(chunk:Buffer)=>{
          bytes+=chunk.length;
          if (bytes>MAX_BYTES) { fail(); return; }
          chunks.push(chunk);
        });
        res.on('error',()=>reject(badUpstream()));
        res.on('aborted',()=>reject(badUpstream()));
        res.on('end',()=>{try {resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));} catch {reject(badUpstream());}});
      });
      req.on('error',()=>reject(badUpstream()));
      req.end();
    });
  };
}

export type PublicDataOptions = { sources?: readonly Source[]; reader?: ReadJson; now?: ()=>number; timeoutMs?:number };
export function configuredSources(raw: string | undefined): Source[] {
  if (raw===undefined) return ['encyclopedia'];
  if (!raw.trim()) return [];
  const values = raw.split(',').map(x=>x.trim());
  if (!values.every(x=>(SOURCES as readonly string[]).includes(x))) throw new Error('PUBLIC_DATA_SOURCES must contain only supported public source names');
  return [...new Set(values)] as Source[];
}
export function createPublicData(o: PublicDataOptions = {}) {
  const enabled = new Set(o.sources ?? ['encyclopedia']);
  const read = o.reader ?? pinnedReader();
  const now = o.now ?? Date.now;
  const cache = new Map<string,PublicDataResult>();
  const active = new Set<AbortController>();
  let generation = now(), total = 0, upstream = 0, closed = false;
  let upstreamDay = Math.floor(now()/86_400_000);
  const daily = new Map<Source,number>();
  const ipHits = new Map<string,number>(), gameHits = new Map<string,number>(), userHits = new Map<string,number>();
  function take(map:Map<string,number>,key:string,max:number) {
    if ((map.get(key)??0)>=max || (!map.has(key)&&map.size>=4096)) throw new HttpError(429,'Public data rate limit reached');
    map.set(key,(map.get(key)??0)+1);
  }
  function rate(ip:string,game:string,user:string|null) {
    const t=now();
    if (t-generation>=MINUTE || t<generation) { generation=t; total=0; upstream=0; ipHits.clear(); gameHits.clear(); userHits.clear(); }
    if (total>=600) throw new HttpError(429,'Public data rate limit reached');
    total++;
    take(ipHits,ip,30); take(gameHits,game,120); if (user) take(userHits,user,30);
  }
  return {
    async get(input:{source:unknown;params:unknown;ip:string;game:string;user:string|null;signal?:AbortSignal}): Promise<PublicDataResult> {
      if (closed) throw new HttpError(503,'Public data broker is unavailable');
      if (input.signal?.aborted) throw new HttpError(408,'Public data request cancelled');
      const p=prepared(input.source,input.params);
      if (!enabled.has(p.source)) throw new HttpError(503,'Public data source is disabled');
      rate(input.ip,input.game,input.user);
      const hit=cache.get(p.key);
      if (hit && hit.expiresAt>now()) { cache.delete(p.key);cache.set(p.key,hit); return structuredClone(hit); }
      cache.delete(p.key);
      if (active.size>=4 || upstream>=60) throw new HttpError(429,'Public data source is busy');
      const day=Math.floor(now()/86_400_000);
      if (day!==upstreamDay) {upstreamDay=day;daily.clear();}
      if ((daily.get(p.source)??0)>=3000) throw new HttpError(429,'Public data source has reached its daily allowance');
      daily.set(p.source,(daily.get(p.source)??0)+1);
      upstream++;
      const controller=new AbortController();
      active.add(controller);
      const timer=setTimeout(()=>controller.abort(),Math.max(1,Math.min(o.timeoutMs??5000,5000)));
      const cancel=()=>controller.abort();
      input.signal?.addEventListener('abort',cancel,{once:true});
      try {
        const data=p.project(await abortable(read(p.url,controller.signal),controller.signal));
        if (controller.signal.aborted) throw badUpstream();
        const attribution = p.source==='weather'
          ? {name:'Open-Meteo (converted and rounded)',url:'https://open-meteo.com/',license:'CC BY 4.0'}
          : {name:'Wikipedia contributors (excerpt, normalized)',url:'https://en.wikipedia.org/wiki/'+encodeURIComponent(String(data.title).replace(/ /g,'_')),license:'CC BY-SA 4.0'};
        const fetchedAt=now(), result={source:p.source,fetchedAt,expiresAt:fetchedAt+p.ttl,data,attribution};
        if (cache.size>=256) cache.delete(cache.keys().next().value!);
        cache.set(p.key,result);
        return structuredClone(result);
      } catch (err) {
        if (input.signal?.aborted) throw new HttpError(408,'Public data request cancelled');
        if (controller.signal.aborted) throw new HttpError(503,'Public data source timed out or stopped');
        if (err instanceof HttpError && [404,502].includes(err.status)) throw err;
        throw badUpstream();
      } finally {
        clearTimeout(timer);input.signal?.removeEventListener('abort',cancel);active.delete(controller);
      }
    },
    close() { closed=true;for (const controller of active) controller.abort();cache.clear(); },
  };
}
