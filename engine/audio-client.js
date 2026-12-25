// Browser-only Web Audio owner. The runtime describes local requests; this module
// tracks nodes, asynchronous asset decoding and playback lifetime.
import { assetUrl } from './assets.js';
import { soundAsset, MAX_VOICES } from './audio-state.js';

const safeDisconnect = n => { try { n?.disconnect(); } catch {} };
const safeStop = (n, when) => { try { n?.stop(when); } catch {} };
const limit = (v,min,max) => Math.max(min,Math.min(max,Number.isFinite(v)?v:min));
const CACHE_BYTES = 64 * 1024 * 1024;
const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_CACHE = 24;
const MAX_PENDING = 6;
const now = () => performance.now();

export function createAudio(comfort, world, env = {}) {
  let ctx = null, buses = null, player = null, gate = null, duckGain = null, disposed = false, enabled = true, noise = null;
  const voices = new Map(), music = new Set(), files = new Map();
  let musicTrack = null, wanted = null, duckSerial = -1, ducked = false, failedMusic = null;
  let sequence = -1, cacheBytes = 0, inflight = 0;
  const lifetime = new AbortController();
  const createContext = env.createContext ?? (() => new AudioContext());
  const request = env.fetch ?? globalThis.fetch;
  const wall = env.now ?? now;
  function ramp(param, target, seconds) {
    const t = ctx.currentTime;
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
    else { param.cancelScheduledValues(t); param.setValueAtTime(param.value,t); }
    if (seconds > 0) param.linearRampToValueAtTime(target,t+seconds);
    else param.setValueAtTime(target,t);
  }
  function unlock() {
    if (disposed || !enabled) return;
    try {
      if (ctx?.state === 'closed') return;
      ctx ??= createContext();
      if (!buses) {
        const master = ctx.createGain(), sfx = ctx.createGain(), musicBus = ctx.createGain();
        player = ctx.createGain(); gate = ctx.createGain(); duckGain = ctx.createGain();
        player.gain.value = comfort.sound; gate.gain.value = enabled ? 1 : 0;
        // The frame handoff gate and the persistent player volume are separable.
        // Keep player volume last; both gains still multiply the entire mix.
        master.connect(gate).connect(player).connect(ctx.destination);
        sfx.connect(master); musicBus.connect(duckGain).connect(master);
        buses = { master, sfx, music:musicBus };
      }
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
    } catch { /* No audio device, autoplay unavailable: gameplay continues. */ }
  }
  function evict() {
    for(const [id,e] of files) {
      if(files.size <= MAX_CACHE && cacheBytes <= CACHE_BYTES) break;
      if(!e.loading) { cacheBytes -= e.bytes; files.delete(id); }
    }
  }
  function sample(id) {
    if (!soundAsset(id) || disposed) return null;
    if (files.has(id)) {
      const e = files.get(id); files.delete(id); files.set(id,e); return e;
    }
    if (inflight >= MAX_PENDING) return null;
    const entry = { buffer:null, loading:true, failed:false, bytes:0 };
    files.set(id,entry); inflight++;
    entry.ready = Promise.resolve().then(() => request(assetUrl(id),{ signal:AbortSignal.any([lifetime.signal, AbortSignal.timeout(15000)]) }))
      .then(async r => {
        if(!r.ok) throw new Error('sound unavailable');
        if(Number(r.headers?.get('content-length')) > MAX_FILE_BYTES) throw new Error('sound file too large');
        if(!r.body?.getReader)return r.arrayBuffer();
        const reader=r.body.getReader(), chunks=[]; let size=0;
        try {
          for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            size+=value.byteLength;
            if(size>MAX_FILE_BYTES){await reader.cancel();throw new Error('sound file too large');}
            chunks.push(value);
          }
        } finally {reader.releaseLock();}
        const all=new Uint8Array(size);let offset=0;
        for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength;}
        return all.buffer;
      }).then(b => {
        if(disposed || b.byteLength > MAX_FILE_BYTES) throw new Error('sound file unavailable or too large');
        return ctx.decodeAudioData(b);
      }).then(b => {
        const bytes=b.length*b.numberOfChannels*4;
        if(disposed || bytes > CACHE_BYTES) throw new Error('decoded sound too large');
        entry.buffer=b; entry.bytes=bytes; cacheBytes+=bytes; return b;
      }).catch(e => { entry.failed=true; if(!disposed) console.warn(`Could not load ${id}: ${e.message}`); return null; })
      .finally(()=>{entry.loading=false; inflight--;evict();});
    evict();
    return entry;
  }
  function begin(buffer, to, loop, at, ended) {
    const s=ctx.createBufferSource();
    s.buffer=buffer; s.loop=loop; s.connect(to);
    s.onended=()=>{safeDisconnect(s);ended?.();};
    s.start(at);
    return s;
  }
  function nodes(s) {
    const g=ctx.createGain();
    g.gain.value=0;
    let p=null;
    if(s?.position) {
      try {
        p=ctx.createPanner(); p.panningModel='HRTF'; p.distanceModel='inverse'; p.rolloffFactor=0; // custom range below
        p.connect(g);
      } catch { p=ctx.createStereoPanner?.() ?? null; p?.connect(g); }
    }
    g.connect(buses.sfx);
    return { gain:g, panner:p, input:p??g };
  }
  function locate(v, initial=false) {
    const s=v.req, spatial=world.audioLocal.resolve(s);
    if (!spatial) return null;
    const {panner:p,gain:g}=v.nodes;
    if (p?.positionX && spatial.position) {
      for (let i=0;i<3;i++) {
        const param=p[['positionX','positionY','positionZ'][i]];
        // An emitter coincident with the listener is centered, avoid singular HRTF input.
        const value=limit(spatial.position[i],-10000,10000);
        if(initial)param.value=value;
        else if(value!==v.spatial?.position?.[i])ramp(param,value,0.025);
      }
    } else if(p?.pan) {
      if(initial)p.pan.value=spatial.pan;
      else if(spatial.pan!==v.spatial?.pan)ramp(p.pan,spatial.pan,0.025);
    }
    if(initial)g.gain.value=spatial.gain;
    else if(spatial.gain!==v.spatial?.gain)ramp(g.gain,spatial.gain,0.025);
    v.spatial=spatial;
    return spatial;
  }
  function finish(v, keepLoop=false) {
    if(v.dead)return;
    v.dead=true; voices.delete(v.req.id);
    if(!keepLoop && v.req.loop && world.audioLocal.loops.get(v.req.id)===v.req)world.audioLocal.loops.delete(v.req.id);
    for(const s of v.sources) {safeStop(s);safeDisconnect(s);}
    for(const n of v.owned) safeDisconnect(n);
    safeDisconnect(v.nodes?.panner);safeDisconnect(v.nodes?.gain);
  }
  // Existing built-in effects and procedural tune playback, without adding generated music.
  let out=null, effectVoice=null, effectAt=0;
  const tone = (type, from, to, dur, gain, at = 0) => {
    const t = ctx.currentTime + at + effectAt;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out);
    const owner = effectVoice; owner?.sources.add(o); owner?.owned.add(g);
    o.onended = () => { safeDisconnect(o); safeDisconnect(g); owner?.sources.delete(o); owner?.owned.delete(g); };
    o.start(t);
    o.stop(t + dur);
  };
  const hiss = (dur, cutoff, gain) => {
    if (!noise) {
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise;
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(gain, ctx.currentTime + effectAt);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + effectAt + dur);
    s.connect(f).connect(g).connect(out);
    const owner=effectVoice; owner?.sources.add(s); owner?.owned.add(f); owner?.owned.add(g);
    s.onended=()=>{safeDisconnect(s);safeDisconnect(f);safeDisconnect(g);owner?.sources.delete(s);owner?.owned.delete(f);owner?.owned.delete(g);};
    s.start(ctx.currentTime + effectAt);
    s.stop(ctx.currentTime + effectAt + dur);
  };
  const sounds = {
    hit: () => { tone('square', 240, 80, 0.12, 0.08); hiss(0.08, 2400, 0.08); },
    jump: () => tone('sine', 220, 520, 0.14, 0.07),
    coin: () => { tone('square', 988, 988, 0.07, 0.05); tone('square', 1319, 1319, 0.18, 0.05, 0.07); },
    boom: () => { hiss(0.6, 500, 0.35); tone('sine', 110, 35, 0.5, 0.25); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, 0.3, 0.12, i * 0.13)),
    lose: () => [392, 330, 262, 196].forEach((f, i) => tone('triangle', f, f * 0.96, 0.35, 0.12, i * 0.18)),
  };
  function start(v,buffer) {
    if(v.dead || v.req.stopped || disposed) return finish(v);
    if(!enabled || ctx.state!=='running') return finish(v,v.req.loop);
    const spatial=locate(v,true);
    if(!spatial) return finish(v);
    const at=ctx.currentTime+spatial.delay;
    v.at=at;v.loading=false;
    if(buffer) {
      const s=begin(buffer,v.nodes.input,v.req.loop,at,()=>{if(!v.req.loop)finish(v);});
      v.sources.add(s);
    } else {
      out=v.nodes.input;effectVoice=v;effectAt=spatial.delay;
      try { if(Object.hasOwn(sounds,v.req.name)) sounds[v.req.name](); }
      finally {out=null;effectVoice=null;effectAt=0;}
      if(!v.sources.size)finish(v);
    }
  }
  function play(sound) {
    if(disposed || !enabled || ctx?.state!=='running' || !buses || voices.size>=MAX_VOICES)return;
    const s=typeof sound==='string' ? { id:sequence--, name:sound, loop:false, level:1 } : sound;
    if(!s || s.stopped || voices.has(s.id) || (!soundAsset(s.name) && !Object.hasOwn(sounds,s.name)))return;
    const spatial=world.audioLocal.resolve(s);
    if(!spatial)return;
    const v={req:s,nodes:nodes(spatial),spatial, sources:new Set(),owned:new Set(),loading:true,dead:false,asked:wall(),at:Infinity};
    voices.set(s.id,v);
    try {
      if(!soundAsset(s.name))return start(v,null);
      const e=sample(s.name);
      if(!e) return finish(v,s.loop);
      if(e.failed) return finish(v);
      if(e.buffer)return start(v,e.buffer);
      void e.ready.then(buffer=>{
        // Drop stale one-offs when downloads, tab suspension or handoff interrupted them.
        if(!buffer || (!s.loop && wall()-v.asked>1000))return finish(v);
        try { start(v,buffer); } catch {finish(v);}
      });
    } catch { finish(v); }
  }
  function stopTrack(track, fade=0) {
    if(track.retiring)return;
    track.retiring=true;track.end=ctx.currentTime+fade;
    ramp(track.gain.gain,0,fade);
    for(const s of track.sources) safeStop(s,track.end + 0.01);
  }
  function dropTrack(track) {
    for(const s of track.sources){safeStop(s);safeDisconnect(s);}
    for(const n of track.owned)safeDisconnect(n);
    safeDisconnect(track.gain);music.delete(track);
    if(musicTrack===track)musicTrack=null;
  }
  function makeTrack(tune, buffer) {
    // If a replacement file was not available, leave the old tune audible.
    const fade=limit(world.musicFade,0,10);
    for(const track of music)stopTrack(track,fade);
    while(music.size>=4)dropTrack(music.values().next().value);
    const gain=ctx.createGain();gain.gain.value=fade?0:1;gain.connect(buses.music);
    const track={tune,gain,sources:new Set(),owned:new Set(),nextAt:ctx.currentTime,beat:0};
    music.add(track);musicTrack=track;
    if(buffer)track.sources.add(begin(buffer,gain,true,ctx.currentTime));
    ramp(gain.gain,1,fade);
    return track;
  }
  function updateMusic() {
    const tune=world.music;
    if(tune!==wanted) {
      wanted=tune;failedMusic=null;
      if(!tune) { for(const track of music)stopTrack(track,limit(world.musicFade,0,10));musicTrack=null; }
      else if(!tune.asset)makeTrack(tune,null);
    }
    if(tune?.asset && musicTrack?.tune!==tune && failedMusic!==tune){
      const e=sample(tune.asset);
      if(e?.failed)failedMusic=tune;
      if(e?.buffer)makeTrack(tune,e.buffer);
    }
    for(const track of music) {
      if(track.retiring && track.end<=ctx.currentTime){dropTrack(track);continue;}
      if(track.tune.asset)continue;
      const tune=track.tune, step=30/tune.bpm;
      if(track.nextAt<ctx.currentTime)track.nextAt=ctx.currentTime;
      const until=Math.min(ctx.currentTime+0.2,track.end??Infinity);
      while(track.nextAt<until) {
        out=track.gain;effectVoice=track;effectAt=0;
        for(const [line,type,gain] of [[tune.lead,'triangle',0.09],[tune.bass,'sine',0.14]]) {
          const note=line.length ? line[track.beat % line.length]:null;
          if(!Number.isFinite(note))continue;
          const hz=440*2**((note-69)/12);
          tone(type,hz,hz,step*1.8,gain,track.nextAt-ctx.currentTime);
        }
        out=null;effectVoice=null;
        track.beat++;track.nextAt+=step;
      }
    }
  }
  function update() {
    if(!enabled || disposed || ctx?.state!=='running' || !buses)return;
    for(const kind of ['master','sfx','music'])buses[kind].gain.value=limit(world.volume[kind],0,1);
    try {
      const duck=world.audioLocal.ducking, want=duck.until>world.time;
      if(duck.serial!==duckSerial || want!==ducked){
        duckSerial=duck.serial;ducked=want;
        ramp(duckGain.gain,want?duck.level:1,want?duck.attack:duck.release);
      }
      for(const v of voices.values()){
        try {
          if(v.req.stopped || !v.loading&&!v.sources.size || !locate(v))finish(v);
        } catch {finish(v);}
      }
      for(const req of world.audioLocal.loops.values()) {
        if(req.stopped || !world.audioLocal.resolve(req))world.audioLocal.loops.delete(req.id);
        else if(!voices.has(req.id))play(req);
      }
      updateMusic();
    } catch(e) { console.warn('audio update',e); }
    world.audioLocal.publish([
      ...Array.from(voices.values(),v=>({id:v.req.id,name:v.req.name,kind:'sfx',loop:v.req.loop,
        state:v.loading?'loading':ctx.currentTime<v.at?'scheduled':'playing',gain:v.spatial.gain,distance:v.spatial.distance})),
      ...Array.from(music,t=>({kind:'music',name:t.tune.asset??'procedural',loop:true,state:t.retiring?'fading':'playing'})),
    ]);
  }
  function active(value) {
    value=!!value;
    if(enabled===value)return;
    enabled=value;
    if(!enabled){
      world.audioLocal.publish([]);
      // Cancel one-shots before handoff (including delayed and loading sources).
      for(const v of voices.values())if(!v.req.loop)finish(v);
    }
    if(gate)ramp(gate.gain,enabled?1:0,0.02);
  }
  function dispose() {
    if(disposed)return;
    disposed=true;lifetime.abort();
    for(const v of voices.values())finish(v);
    for(const track of music)dropTrack(track);
    world.audioLocal.loops.clear(); world.audioLocal.publish([]); files.clear(); cacheBytes=0;
    for(const n of [...Object.values(buses??{}),player,gate,duckGain])safeDisconnect(n);
    try {ctx?.close().catch(()=>{});}catch{}
  }
  return { unlock,play,update,active,dispose,applySound(){if(player)ramp(player.gain,comfort.sound,0.05);} };
}
