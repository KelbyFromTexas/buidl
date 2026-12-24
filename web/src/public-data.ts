import { auth, getToken } from './auth.ts';
import { DATA_MAX_BYTES, DATA_MAX_PENDING, DATA_MAX_PER_MINUTE, dataFailure, parseDataAnswer, type DataAnswer, type DataRequest } from '../../engine/public-data.js';
type Scope = { game: string; version: 'live'|'draft'|number; playKey?: string };
type Message = DataRequest & { id: number };
type Flight = { controller: AbortController; timer:number; resolve: (answer:DataAnswer)=>void };
const TIMEOUT = 8000;

async function fetchAnswer(scope:Scope, request:DataRequest, signal:AbortSignal):Promise<DataAnswer> {
  const session=auth.get().session;
  const token=await getToken();
  if (signal.aborted || auth.get().session !== session) return dataFailure('unavailable');
  const response=await fetch('/api/public-data', {
    method:'POST', headers:{'content-type':'application/json', ...(token ? {authorization:'Bearer '+token} : {})},
    credentials:'same-origin', redirect:'error', cache:'no-store', signal,
    body:JSON.stringify({...scope, source:request.source, params:request.params}),
  });
  if (auth.get().session !== session) { await response.body?.cancel(); return dataFailure('unavailable'); }
  if (!response.ok) {
    await response.body?.cancel();
    return dataFailure(response.status===429?'rate-limit':response.status===401||response.status===403?'forbidden':response.status===404?'not-found':response.status===400?'invalid-request':response.status===504?'timeout':'unavailable');
  }
  // Even same-origin replies are limited. Never pass headers or raw error bodies to the game.
  const reader=response.body?.getReader();
  if (!reader) return dataFailure('bad-response');
  let total=0, text='';
  const decoder=new TextDecoder();
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      total+=value.length;
      if (total>DATA_MAX_BYTES) { await reader.cancel(); return dataFailure('bad-response'); }
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    if (auth.get().session!==session) return dataFailure('unavailable');
    return parseDataAnswer(request.source,JSON.parse(text))??dataFailure('bad-response');
  } catch { return dataFailure('bad-response'); }
  finally { reader.releaseLock(); }
}

/** One controller per running GameFrame. The scope and destination are captured by the app,
 * never supplied by game code. This remains authoritative even if a game forges messages. */
export function publicDataBridge() {
  const flights=new Map<number,Flight>();
  let closed=false, times:number[]=[];
  function finish(id:number,answer:DataAnswer, expected?:AbortController) {
    const flight=flights.get(id);
    if (!flight || (expected && expected !== flight.controller)) return;
    flights.delete(id); clearTimeout(flight.timer); flight.controller.abort(); flight.resolve(answer);
  }
  return {
    get pending(){ return flights.size; },
    request(scope:Scope, message:Message):Promise<DataAnswer>|null {
      if (closed || flights.has(message.id)) return null;
      if (flights.size>=DATA_MAX_PENDING) return Promise.resolve(dataFailure('busy'));
      const now=performance.now(); times=times.filter(t=>now-t<60000);
      if(times.length>=DATA_MAX_PER_MINUTE) return Promise.resolve(dataFailure('rate-limit'));
      if(navigator.onLine===false) return Promise.resolve(dataFailure('offline'));
      times.push(now);
      const controller=new AbortController();
      return new Promise(resolve=>{
        const timer=window.setTimeout(()=>finish(message.id,dataFailure('timeout'),controller),TIMEOUT);
        flights.set(message.id,{controller,timer,resolve});
        void fetchAnswer(scope,message,controller.signal).then(answer=>finish(message.id,answer,controller),()=>finish(message.id,dataFailure(navigator.onLine?'unavailable':'offline'),controller));
      });
    },
    close() {
      closed=true;
      for (const id of flights.keys()) finish(id,dataFailure('unavailable'));
    },
  };
}
