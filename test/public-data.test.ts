import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {EventEmitter} from 'node:events';
import type {request as HttpsRequest} from 'node:https';
import path from 'node:path';
import {configuredSources,createPublicData,pinnedReader,publicIpv4} from '../server/public-data.ts';
import {startServers} from '../server/app.ts';
import {createGame,publish,unpublish} from '../server/store.ts';
import * as builders from '../server/builders.ts';
import {writeAtomic} from '../server/files.ts';

const weather={current:{temperature_2m:25,wind_speed_10m:12,weather_code:2,is_day:1,time:'2025-01-01T09:30',secret:'never forwarded'},private:'discarded'};
const encyclopedia={query:{pages:[{title:'Earth',description:'The planet',extract:'Hello Earth\u0000!',untrustedUrl:'http://127.0.0.1'}]},private:'discarded'};
const input={source:'weather',params:{lat:30.12345,lon:-95.1},ip:'fixture-network',game:'fixture-game',user:null};
const status=(n:number)=>(error:any)=>error?.status===n;
test('fixed public destinations, operator enablement, strict inputs and sanitized projections/cache',async()=>{
  assert.deepEqual(configuredSources(undefined),['encyclopedia']);
  assert.deepEqual(configuredSources(''),[]);
  assert.throws(()=>configuredSources('https://internal.invalid/'));
  const disabled=createPublicData({reader:async()=>{throw Error('must not request');}});
  await assert.rejects(disabled.get(input),status(503)); disabled.close();
  let now=1000,calls=0; const hits:URL[]=[];
  const broker=createPublicData({sources:['weather','encyclopedia'],now:()=>now,reader:async url=>{calls++;hits.push(url);return url.hostname==='api.open-meteo.com'?weather:encyclopedia;}});
  try {
    for (const params of [{lat:91,lon:0},{lat:-91,lon:0},{lat:0,lon:181},{lat:'1',lon:2},{lat:1,lon:2,url:'http://127.0.0.1'},{lat:NaN,lon:2}]) await assert.rejects(broker.get({...input,params}),status(400));
    await assert.rejects(broker.get({...input,source:'http://127.0.0.1'}),status(400));
    const a=await broker.get(input);assert.equal(a.source,'weather');
    assert.deepEqual(a.data,{latitude:30.123,longitude:-95.1,temperatureC:25,windKph:12,weatherCode:2,isDay:true,observedAt:'2025-01-01T09:30Z'});
    assert.deepEqual(a.attribution,{name:'Open-Meteo (converted and rounded)',url:'https://open-meteo.com/',license:'CC BY 4.0'});
    assert.equal(hits[0]!.origin,'https://api.open-meteo.com');assert.equal(hits[0]!.pathname,'/v1/forecast');
    const outbound=hits[0]!.href;assert.ok(!outbound.includes(input.ip)&&!outbound.includes(input.game));
    a.data.temperatureC=100;const b=await broker.get(input);assert.equal(b.data.temperatureC,25);assert.equal(calls,1);
    now=b.expiresAt;await broker.get(input);assert.equal(calls,2);
    const other={...input,source:'encyclopedia',params:{topic:' Earth '}};
    for(const topic of ['https://internal.invalid','Earth&action=edit','Earth|Mars','Earth\n','x'.repeat(97)]) await assert.rejects(broker.get({...other,params:{topic}}),status(400));
    const c=await broker.get(other);
    assert.equal(hits[2]!.origin,'https://en.wikipedia.org');assert.equal(hits[2]!.pathname,'/w/api.php');
    assert.equal(hits[2]!.searchParams.get('titles'),'Earth');
    assert.deepEqual(c.data,{title:'Earth',description:'The planet',extract:'Hello Earth !'});
    assert.equal(c.attribution.url,'https://en.wikipedia.org/wiki/Earth');assert.equal(c.attribution.license,'CC BY-SA 4.0');
    assert.ok(!JSON.stringify(c).includes('untrustedUrl'));
  }finally{broker.close();}
});
test('SSRF address filtering, fixed host/path, DNS pin rejects mixed or private answers before transport',async()=>{
  for(const ip of ['0.0.0.0','10.1.2.3','127.0.0.1','169.254.169.254','172.16.0.1','192.168.1.1','100.64.0.1','198.19.0.1','224.0.0.1','255.255.255.255','192.0.0.1','192.0.2.2','198.51.100.1','203.0.113.4','::1','::ffff:8.8.8.8','0177.0.0.1'])assert.equal(publicIpv4(ip),false,ip);
  assert.equal(publicIpv4('8.8.8.8'),true);
  const signal=new AbortController().signal;
  let resolves=0;
  const reader=pinnedReader(async()=>{resolves++;return ['8.8.8.8','127.0.0.1'];});
  for(const url of ['http://api.open-meteo.com/v1/forecast','https://localhost/v1/forecast','https://api.open-meteo.com:8443/v1/forecast','https://api.open-meteo.com/other','https://evil:pw@api.open-meteo.com/v1/forecast','https://api.open-meteo.com/v1/forecast#hash'])
    await assert.rejects(reader(new URL(url),signal),status(502));
  assert.equal(resolves,0);
  await assert.rejects(reader(new URL('https://api.open-meteo.com/v1/forecast'),signal),status(502));assert.equal(resolves,1);
});
test('pinned HTTPS requests refuse redirects, compressed or oversized bodies without forwarding credentials',async()=>{
  const target=new URL('https://en.wikipedia.org/w/api.php?format=json');
  async function simulate(statusCode:number,headers:Record<string,string>,chunks:Buffer[]){
    let requests=0, destroyed=false;
    const fake=((options:any,onResponse:(response:any)=>void)=>{
      requests++;
      assert.equal(options.hostname,'8.8.8.8');assert.equal(options.servername,'en.wikipedia.org');
      assert.equal(options.rejectUnauthorized,true);assert.equal(options.agent,false);
      assert.equal(options.method,'GET');assert.equal(options.path,'/w/api.php?format=json');
      assert.equal(options.headers.Host,'en.wikipedia.org');
      assert.equal(options.headers.Cookie,undefined);assert.equal(options.headers.Authorization,undefined);
      const req=Object.assign(new EventEmitter(),{end(){
        const res=Object.assign(new EventEmitter(),{statusCode,headers,destroy(){destroyed=true;}});
        onResponse(res);
        for(const chunk of chunks)if(!destroyed)res.emit('data',chunk);
        if(!destroyed)res.emit('end');
      }});
      return req;
    }) as unknown as typeof HttpsRequest;
    const read=pinnedReader(async()=>['8.8.8.8'],fake);
    const result=await read(target,new AbortController().signal).catch(error=>error);
    assert.equal(requests,1);
    return {result,destroyed};
  }
  for(const [code,headers,chunks] of [
    [302,{location:'http://127.0.0.1','content-type':'application/json'},[]],
    [200,{'content-type':'text/html'},[]],
    [200,{'content-type':'application/json','content-encoding':'gzip'},[]],
    [200,{'content-type':'application/json','content-length':'65537'},[]],
    [200,{'content-type':'application/json'},[Buffer.alloc(32768),Buffer.alloc(32769)]],
  ] as [number,Record<string,string>,Buffer[]][]){
    const got=await simulate(code,headers,chunks);assert.equal(got.result.status,502);assert.equal(got.destroyed,true);
  }
  const good=await simulate(200,{'content-type':'application/json; charset=utf-8'},[Buffer.from('{"valid":true}')]);
  assert.deepEqual(good.result,{valid:true});assert.equal(good.destroyed,false);
});
test('hard bounds, timeout, caller cancellation, concurrency, shutdown and provider errors',async()=>{
  let now=1000,calls=0;
  const fast=createPublicData({sources:['weather'],now:()=>now,reader:async()=>{calls++;return weather;}});
  for(let i=0;i<30;i++)await fast.get(input);
  await assert.rejects(fast.get(input),status(429));assert.equal(calls,1);
  now+=60_000;await fast.get(input);assert.equal(calls,1);
  fast.close();await assert.rejects(fast.get(input),status(503));
  const bad=createPublicData({sources:['weather'],reader:async()=>{throw Error('private upstream credentials');}});
  await assert.rejects(bad.get(input),(error:any)=>error.status===502&&!error.message.includes('credentials'));bad.close();
  const malformed=createPublicData({sources:['weather'],reader:async()=>({current:{...weather.current,is_day:'untrusted'}})});
  await assert.rejects(malformed.get(input),status(502));malformed.close();
  const slow=createPublicData({sources:['weather'],timeoutMs:20,reader:()=>new Promise(()=>{})});
  await assert.rejects(slow.get(input),status(503));slow.close();
  const pending=createPublicData({sources:['weather'],reader:()=>new Promise(()=>{})});
  const controller=new AbortController();
  const cancelled=pending.get({...input,signal:controller.signal});
  controller.abort();await assert.rejects(cancelled,status(408));
  const waiting=Array.from({length:4},(_,i)=>pending.get({...input,params:{lat:i,lon:0}}));
  const stopped=Promise.all(waiting.map(x=>assert.rejects(x,status(503))));
  await assert.rejects(pending.get(input),status(429));pending.close();await stopped;
});
test('public-data API authenticates private versions, rejects keys/foreign origins and does not widen iframe network policy',{timeout:25_000},async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-public-data-http-'));process.env.DATA_DIR=dir;
  let calls=0;
  const server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>({genieMode:()=> 'off',grantWish:async()=>{throw Error('No provider should be called');}}),testCredits:true,requireLoginToWish:false,writesPerMinute:5000,readsPerMinute:5000,
    publicData:{sources:['encyclopedia'],reader:async()=>{calls++;return encyclopedia;}}});
  t.after(async()=>{try{await server.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}});
  async function call(p:string,body:unknown,token?:string,expect=200,origin?:string){
    const response=await fetch(server.appOrigin+'/api/'+p,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...(origin?{origin}:{})},body:JSON.stringify(body)});
    const value=await response.json();assert.equal(response.status,expect,p+' '+JSON.stringify(value));return value;
  }
  const owner=await call('guest',{name:'Data creator'}),visitor=await call('guest',{name:'Data visitor'});
  const game=await createGame({ownerId:owner.user.id,title:'Private game',template:'blank'});
  const body={game:game.id,version:'draft',source:'encyclopedia',params:{topic:'Earth'}};
  await call('public-data',body,undefined,404);
  await call('public-data',body,visitor.token,404);
  await call('public-data',body,owner.token,403,'https://foreign.invalid');
  await call('public-data',{...body,url:'http://127.0.0.1'},owner.token,400);
  const draft=await call('public-data',body,owner.token);
  assert.equal(draft.data.title,'Earth');assert.equal(calls,1);
  const {invite}=await builders.invite(game,owner.user);await builders.join(game,visitor.user,invite);
  await call('public-data',body,visitor.token);
  const {key}=await call('keys',{name:'robot',scopes:['read','edit']},owner.token,201);
  await call('public-data',body,key,403);
  await publish(game.id);
  await call('public-data',{...body,version:'live'});
  await call('public-data',{...body,version:game.draft});
  await call('public-data',{...body,version:999},owner.token,404);
  const frame=await fetch(server.gameOrigin+'/frame?g='+game.id+'&v=live');
  assert.equal(frame.status,200);assert.ok(!frame.headers.get('content-security-policy')!.includes('/public-data'));
  await writeAtomic(path.join(dir,'tokens',game.id+'.json'),JSON.stringify({door:'vip',gates:[{id:'vip',title:'VIP',mint:'fixture',min:'1'}],mint:'fixture',symbol:'TEST'}));
  await call('public-data',{...body,version:'live'},undefined,403);
  await call('public-data',{...body,version:'live',playKey:'fake'},visitor.token,403);
  const admitted=await fetch(server.appOrigin+'/api/games/'+game.id+'/token/pass',{headers:{authorization:'Bearer '+owner.token}});
  assert.equal(admitted.status,200);
  const {key:playKey}=await admitted.json();assert.ok(playKey.startsWith('p'));
  const gated=await call('public-data',{...body,version:'live',playKey},owner.token);
  assert.ok(!JSON.stringify(gated).includes(playKey));
  await call('public-data',{...body,version:'draft',playKey},undefined,404);
  await unpublish(game.id);
  await call('public-data',{...body,version:'live'},undefined,404);
  assert.equal(calls,1,'shared bounded cache should not forward identity or game metadata');
});
