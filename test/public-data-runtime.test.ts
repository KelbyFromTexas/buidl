import assert from 'node:assert/strict';
import {test} from 'node:test';
import { parseFrameMessage } from '../web/src/protocol.ts';
import { createDataClient, createPublicData, parseDataRequest, parseDataAnswer, DATA_MAX_PER_MINUTE } from '../engine/public-data.js';
const weather = { source:'weather', fetchedAt: 10, expiresAt:20, attribution:{name:'Open-Meteo',url:'https://open-meteo.com/',license:'CC BY 4.0'}, data:{latitude:29.7,longitude:-95.3,temperatureC:21,windKph:13,weatherCode:0,isDay:true,observedAt:'2026-12-24T12:00Z'} };
const req={source:'weather',params:{lat:29.7,lon:-95.3}};
test('public data strict named request and reply projection excludes arbitrary endpoints and secrets', async()=>{
  assert.deepEqual(parseFrameMessage({genie:1,type:'public-data',id:1,...req}),{type:'public-data',id:1,...req});
  for (const m of [
    { ...req, id:-1 },
    { ...req, game:'another-game' },
    { ...req, headers:{Authorization:'secret'} },
    { source:'weather',params:{lat:91,lon:0}},
    { source:'weather',params:{lat:NaN,lon:0}},
    { source:'weather',params:{lat:0,lon:0,url:'https://example.com'}},
    { source:'https://example.com',params:{}},
    { source:'encyclopedia',params:{topic:'https://example.com'}},
  ]) assert.equal(parseFrameMessage({genie:1,type:'public-data',id:1,...m}),null);
  assert.equal(parseDataRequest('encyclopedia',{get topic(){throw new Error('getter')}}),null);
  const payload={...weather,token:'secret',data:{...weather.data,privateInfo:'secret'}};
  assert.deepEqual(parseDataAnswer('weather',payload),{ok:true,...weather});
  assert.equal(parseDataAnswer('encyclopedia',weather),null);
  assert.deepEqual(await createPublicData().get('weather',req.params),{ok:false,error:'unavailable'});
  assert.deepEqual(await createPublicData().get('https://evil',{}),{ok:false,error:'invalid-request'});
});
test('runtime request bridge enforces in-flight/rate caps and timeout; ignores stale or mismatched replies',async()=>{
  const sent:any[]=[]; const timers=new Map<number,()=>void>();
  let seq=0, at=0, active=true;
  const client=createDataClient({send:m=>sent.push(m),available:()=>active,now:()=>at,setTimer:f=>{timers.set(++seq,f);return seq},clearTimer:i=>timers.delete(i)});
  const api=createPublicData(client.request);
  active=false; assert.deepEqual(await api.get('weather',req.params),{ok:false,error:'unavailable'});
  active=true;
  const first=api.get('weather',req.params), second=api.get('weather',req.params);
  assert.equal(client.pending,2);
  assert.deepEqual(await api.get('weather',req.params),{ok:false,error:'busy'});
  assert.equal(sent.length,2);
  client.receive(99,{ok:true,...weather});
  assert.equal(client.pending,2);
  client.receive(1,{ok:true,...weather});
  assert.deepEqual(await first,{ok:true,...weather});
  timers.get(2)!();
  assert.deepEqual(await second,{ok:false,error:'timeout'});
  client.receive(2,{ok:true,...weather});
  for(let i=2;i<DATA_MAX_PER_MINUTE;i++) {
    const p=api.get('weather',req.params);client.receive(sent.at(-1).id,{ok:true,source:'encyclopedia'});
    assert.deepEqual(await p,{ok:false,error:'bad-response'});
  }
  assert.deepEqual(await api.get('weather',req.params),{ok:false,error:'rate-limit'});
  at+=60001; const recovered=api.get('weather',req.params);client.receive(sent.at(-1).id,{ok:true,...weather});
  assert.deepEqual(await recovered,{ok:true,...weather});
  assert.equal(client.pending,0);assert.equal(timers.size,0);
});
