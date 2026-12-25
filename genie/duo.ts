// Two copies of a game in one page, with a few lines standing in for the room server, so the parts that
// only run with company get run: joining, shared state, events, and the player who is not the host.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { acquireTestSlot, APP, GAME, launch, serve, NO_POINTER_LOCK } from './test-game.ts';
import { isRemote, remote } from './remote.ts';
import type { Browser } from 'playwright-core';

export type DuoSync = { status:'passed'|'failed'|'unverified'; detail:string; samples:number };
export type DuoResult = { ok: boolean; errors: string[]; players: number; messages: Record<string, number>; sync?:DuoSync };

const PARENT = `<!doctype html><meta charset="utf-8"><body style="margin:0;display:flex">
<script>
const frames = [], room = { shared: {}, players: new Map() }, seen = { errors: [], messages: {}, turns: [0, 0], relayed: [null,null] };
window.__duo = () => JSON.stringify({ players: room.players.size, errors: seen.errors, messages: seen.messages, turns: seen.turns, relayed:seen.relayed });
const post = (i, m) => frames[i].contentWindow.postMessage({ genie: 1, ...m }, '*');
const net = (i, msg) => post(i, { type: 'net', msg });
const others = (i, msg) => room.players.forEach((_, j) => j !== i && net(j, msg));
addEventListener('message', (ev) => {
  const i = frames.findIndex((f) => f.contentWindow === ev.source);
  const m = ev.data;
  if (i < 0 || !m || m.genie !== 1) return;
  if (m.type === 'ready') return post(i, { type: 'init', player: { id: 'bot' + i, name: 'Bot ' + (i + 1) } });
  if (m.type === 'error') return void (seen.errors.length < 10 && seen.errors.push('Player ' + (i + 1) + ': ' + String(m.message).slice(0, 500)));
  if (m.type !== 'net' || !m.msg) return;
  const t = String(m.msg.t), me = room.players.get(i), host = () => 'p' + Math.min(...room.players.keys());
  seen.messages[t] = (seen.messages[t] || 0) + 1;
  if (t === 'hello' && !me) {
    const list = [...room.players.values()];
    room.players.set(i, { id: 'p' + i, name: 'Bot ' + (i + 1), state: null });
    net(i, { t: 'welcome', id: 'p' + i, hostId: host(), players: list, shared: room.shared });
    others(i, { t: 'join', player: room.players.get(i) });
    if (frames.length < 2) start();
  } else if (!me) return;
  else if (t === 'state') { seen.turns[i]++; me.state = m.msg.s; seen.relayed[i]=Array.isArray(me.state?.p)&&me.state.p.length===3&&me.state.p.every(Number.isFinite)?me.state.p:null; others(i, { t: 'state', id: me.id, s: m.msg.s }); }
  else if (t === 'shared' && me.id === host()) { room.shared = m.msg.s; others(i, { t: 'shared', s: m.msg.s }); }
  else if (t === 'event') {
    const out = { t: 'event', name: m.msg.name, data: m.msg.data, from: me.id };
    if (m.msg.to == null) others(i, out);
    else room.players.forEach((p, j) => p.id === m.msg.to && j !== i && net(j, out));
  }
});
// Player 2 starts only once player 1 has joined, so player 1 is always the host. Started together,
// either could say hello first and both would be told they are the host.
function start() {
  const f = document.createElement('iframe');
  f.sandbox = 'allow-scripts allow-pointer-lock';
  f.style.cssText = 'width:400px;height:300px;border:0';
  frames.push(f);
  document.body.append(f);
  f.src = '${GAME}/frame?g=testgame00&v=draft';
}
start();
</script>`;

// Capture bounded primitives only, before the untrusted game runs. p.target is the
// received pose, not the visually interpolated p.pos. The latter may intentionally lag.
const PEER_PROBE=`(()=>{
  const apply=Reflect.apply,get=Map.prototype.get,finite=Number.isFinite;
  const pos=p=>{const x=p?.x,y=p?.y,z=p?.z;return finite(x)&&finite(y)&&finite(z)?'['+x+','+y+','+z+']':'null';};
  Object.defineProperty(window,'__qaPeer',{configurable:false,writable:false,value:()=>{
    try{const w=window.__genie?.world;if(!w||!['p0','p1'].includes(w.me?.id))return '';
      const peer=w.me.id==='p0'?'p1':'p0',p=apply(get,w.players,[peer]);
      return '{\"id\":\"'+(peer==='p1'?'p0':'p1')+'\",\"frame\":'+(finite(w.frame)?w.frame:0)+',\"seen\":'+(p?.seen===true)+',\"target\":'+pos(p?.target)+'}';
    }catch{return '';}
  }});
})()`;
type Vec=[number,number,number];
type Peer={id:'p0'|'p1';frame:number;seen:boolean;target:Vec|null};
const vec=(v:unknown):v is Vec=>Array.isArray(v)&&v.length===3&&v.every(n=>typeof n==='number'&&Number.isFinite(n));
export function parsePeer(raw:unknown):Peer|null{
  if(typeof raw!=='string'||raw.length>400)return null;
  try{const p=JSON.parse(raw);return p&&['p0','p1'].includes(p.id)&&Number.isFinite(p.frame)&&typeof p.seen==='boolean'&&(p.target===null||vec(p.target))?p:null;}catch{return null;}
}
export function assessDuoSync(observations:{relayed:unknown;peers:(Peer|null)[]}[]):DuoSync {
  let samples=0, mismatch=0, stableMismatch=0, previousBoundary='';const advancing=new Map<string,number>();
  for(const o of observations){
    if(!Array.isArray(o.relayed)||o.relayed.length!==2||!o.relayed.every(vec)||o.peers.length!==2||o.peers.some(p=>!p)||new Set(o.peers.map(p=>p!.id)).size!==2){stableMismatch=0;previousBoundary='';continue;}
    const peers=o.peers as Peer[];
    if(peers.some(p=>p.frame<=(advancing.get(p.id)??-1))){stableMismatch=0;previousBoundary='';continue;}
    for(const p of peers)advancing.set(p.id,p.frame);
    samples++;
    if(peers.every(p=>p.seen&&p.target&&Math.hypot(...p.target.map((v,i)=>v-o.relayed[p.id==='p0'?1:0][i]))<.04))
      return {status:'passed',samples,detail:'Both advancing clients observed the other player’s last relayed pose in the isolated two-player test relay. This is not production-server or anti-cheat certification.'};
    mismatch++;
    // Three advancing, complete samples with the exact same relay poses and
    // observed target poses constitute persistent replica mismatch, not just a
    // receive/interpolation race. Missing peers and moving boundaries stay unverified.
    const complete=peers.every(p=>p.seen&&p.target);
    const boundary=complete?JSON.stringify([o.relayed,...[...peers].sort((a,b)=>a.id.localeCompare(b.id)).map(p=>p.target)]):'';
    stableMismatch=boundary&&boundary===previousBoundary?stableMismatch+1:boundary?1:0;
    previousBoundary=boundary;
    if(stableMismatch>=3)return {status:'failed',samples,detail:'Both advancing clients retained mismatching receive targets across three identical, stable relay observations. Inspect remote pose application in the isolated two-player relay.'};
  }
  // Dynamic/custom scenes and slow hosts may never yield a stable pair. Report
  // coverage honestly instead of classifying a timing race as a broken game.
  return {status:'unverified',samples,detail:mismatch?'Both peers did not converge to the same sampled relay boundary during the bounded check; inspect timing and custom player projection.':'No complete pair of advancing replica observations.'};
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The optional diagnostic must not hang behind an overloaded or frozen frame. */
function observeWithin<T>(promise:Promise<T>,ms=2500):Promise<T|null>{
  return new Promise(resolve=>{
    let done=false;const finish=(v:T|null)=>{if(done)return;done=true;clearTimeout(timer);resolve(v);};
    const timer=setTimeout(()=>finish(null),ms);
    promise.then(v=>finish(v),()=>finish(null));
  });
}

export async function testDuo(code: string, seconds = 8, signal?: AbortSignal): Promise<DuoResult> {
  if (isRemote()) return remote<DuoResult>('duo', { code, seconds }, signal);
  const frameHtml = await readFile(path.join(import.meta.dirname, '..', 'engine', 'frame.html'), 'utf8');
  const release = await acquireTestSlot(signal);
  let browser: Browser | undefined;
  const stop = () => void browser?.close().catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  try {
    signal?.throwIfAborted();
    browser = await launch();
    signal?.throwIfAborted();
    const context = await browser.newContext({ viewport: { width: 800, height: 300 }, serviceWorkers: 'block', acceptDownloads: false });
    await context.addInitScript(NO_POINTER_LOCK);
    await context.addInitScript(PEER_PROBE);
    const errors: string[] = [];
    await context.route('**/*', (route) => {
      if (route.request().url() === `${APP}/duo`) return route.fulfill({ body: PARENT, contentType: 'text/html' });
      return serve(route, code, frameHtml, (url) => errors.push(`Blocked request: ${url}`),true).catch(() => {});
    });
    await context.routeWebSocket(/.*/, (ws) => void ws.close());
    const page = await context.newPage();
    await page.goto(`${APP}/duo`, { waitUntil: 'commit' });
    const read = async () => JSON.parse(String(await page.evaluate('window.__duo ? window.__duo() : "{}"'))) as Partial<DuoResult> & { turns?: number[]; relayed?:unknown };
    for (let i = 0; i < 100 && ((await read()).players ?? 0) < 2; i++) await sleep(150);
    // On a busy machine the clock runs out before the second player has really played: wait for both, up to a limit.
    // A player who stands still reports only once a second, so that is the rate to count on.
    const start = Date.now();
    const played = async () => {
      const now = await read();
      return !!now.errors?.length || (now.turns ?? []).every((n) => n >= seconds / 2);
    };
    for (let turn = 0; Date.now() - start < seconds * 1000 || (Date.now() - start < seconds * 5000 && !(await played())); turn++) {
      await page.mouse.click(200 + (turn % 2) * 400, 150);
      const key = ['KeyW', 'KeyD', 'KeyA', 'KeyS'][turn % 4]!;
      await page.keyboard.down(key);
      for (const press of ['Space', 'KeyE', 'KeyF']) await page.keyboard.press(press, { delay: 50 });
      await sleep(300);
      await page.keyboard.up(key);
    }
    const observations:{relayed:unknown;peers:(Peer|null)[]}[]=[];
    // Stop input, then compare only samples whose relay boundary is stable
    // before/after reading the two frames. No writes or injected game actions.
    for(let i=0;i<6;i++){
      signal?.throwIfAborted();
      await sleep(200);
      const prior=await observeWithin(read());
      if(!prior){observations.push({relayed:null,peers:[]});break;}
      const frames=page.frames().filter(f=>f.url().startsWith(GAME+'/frame')).slice(0,2);
      if(frames.length!==2){observations.push({relayed:null,peers:[]});continue;}
      const peers=await Promise.all(frames.map(f=>observeWithin(f.evaluate('window.__qaPeer && window.__qaPeer()').then(parsePeer))));
      const after=await observeWithin(read());
      if(!after){observations.push({relayed:null,peers:[]});break;}
      if(JSON.stringify(prior.relayed)===JSON.stringify(after.relayed))observations.push({relayed:after.relayed,peers});else observations.push({relayed:null,peers:[]});
      if(assessDuoSync(observations).status==='passed')break;
    }
    const sync=assessDuoSync(observations);
    const end = await read();
    if(sync.status==='failed')errors.push('Multiplayer synchronization failed: '+sync.detail);
    errors.push(...(end.errors ?? []));
    if ((end.players ?? 0) < 2) errors.push('A second player could not join the game.');
    else if (!errors.length && !(await played())) errors.push('The two-player test was too slow to tell: try it again.');
    return { ok: !errors.length, errors: [...new Set(errors)].slice(0, 10), players: end.players ?? 0, messages: end.messages ?? {}, sync };
  } finally {
    signal?.removeEventListener('abort', stop);
    try {
      await browser?.close().catch(() => {});
    } finally {
      release();
    }
  }
}
