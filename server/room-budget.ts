// Advisory measurements of the relay, not a browser/GPU profiler or billing system.
export const ROOM_WINDOW_MS = 10_000;
export type Counters = { received: number; receivedBytes: number; sent: number; sentBytes: number; dropped: number; backpressure: number; handlerMs: number };
type Thresholds = { ingressPerSec: number; egressBytesPerSec: number; handlerFraction: number; dropsPerSec: number };
export const DEFAULT_ROOM_THRESHOLDS: Readonly<Thresholds> = Object.freeze({
  ingressPerSec: 700, egressBytesPerSec: 2_000_000, handlerFraction: .15, dropsPerSec: 5,
});
const empty = (): Counters => ({received:0, receivedBytes:0, sent:0, sentBytes:0, dropped:0, backpressure:0, handlerMs:0});
export function createRoomBudget(now = performance.now(), options: Partial<Thresholds> = {}) {
  const limits = Object.fromEntries(Object.entries(DEFAULT_ROOM_THRESHOLDS).map(([k,v])=>{
    const proposed = options[k as keyof Thresholds];
    return [k, typeof proposed === 'number' && Number.isFinite(proposed) && proposed > 0 ? proposed : v];
  })) as Thresholds;
  let start=now, current=empty(), prior=empty(), streak=0, priorReasons:string[]=[];
  let completed=0;
  const reasons=(c:Counters,ms:number) => {
    const s=Math.max(ms/1000,1);const r:string[]=[];
    if(c.received/s>limits.ingressPerSec)r.push('ingress-rate');
    if(c.sentBytes/s>limits.egressBytesPerSec)r.push('egress-bytes');
    if(c.handlerMs/Math.max(ms,1000)>limits.handlerFraction)r.push('handler-time');
    if(c.dropped/s>limits.dropsPerSec)r.push('rate-limit-drops');
    if(c.backpressure>0)r.push('socket-backpressure');
    return r;
  };
  function rotate(t:number) {
    if (!Number.isFinite(t) || t < start + ROOM_WINDOW_MS) return;
    const elapsed=Math.floor((t-start)/ROOM_WINDOW_MS);
    completed+=elapsed;
    // If nobody called us for an entire extra window, pressure cannot be sustained.
    if (elapsed>1) {prior=empty();priorReasons=[];streak=0;}
    else {
      prior=current;priorReasons=reasons(prior,ROOM_WINDOW_MS);
      streak=priorReasons.some(x=>x==='egress-bytes'||x==='handler-time')?Math.min(streak+1,100):0;
    }
    current=empty();start+=elapsed*ROOM_WINDOW_MS;
  }
  function record(values:Partial<Counters>,t=performance.now()) {
    rotate(t);
    for(const k of Object.keys(values) as (keyof Counters)[]) {
      if(!Object.hasOwn(current,k))continue;
      const n=values[k]; if(typeof n==='number'&&Number.isFinite(n)&&n>=0)
        current[k]=Math.min(Number.MAX_SAFE_INTEGER,current[k]+n);
    }
  }
  function snapshot(players:number,t=performance.now()) {
    rotate(t);
    const sampleMs=Math.min(ROOM_WINDOW_MS,Math.max(0,t-start));
    const activeReasons=sampleMs>=1000?reasons(current,sampleMs):[];
    const scaleRecommended=players>=2&&streak>=2;
    const status=scaleRecommended?'scale':priorReasons.length||activeReasons.length?'watch':'healthy';
    return {windowMs:ROOM_WINDOW_MS, completedWindows:completed, sampleMs:Math.floor(sampleMs), stats:{...current}, previous:{...prior}, reasons:[...new Set([...priorReasons,...activeReasons])], sustainedPressureWindows:streak, scaleRecommended,status};
  }
  return {record,snapshot};
}
