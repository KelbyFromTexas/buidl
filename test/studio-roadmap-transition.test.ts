import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {startServers} from '../server/app.ts';
import {emptyStudioBrief} from '../genie/studio-interview.ts';
import type {GenieModule} from '../server/wish.ts';
import type {StudioRoadmap} from '../genie/studio-contract.ts';

test('a guided roadmap can settle and cancel, then a fresh automatic roadmap can start from its verified revision',{timeout:35_000},async t=>{
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-studio-transition-'));
  process.env.DATA_DIR=dir;
  let calls=0,release=()=>{};
  const held=new Promise<void>(resolve=>release=resolve);
  const provider:GenieModule={genieMode:()=> 'api',async grantWish(o){
    const n=++calls;if(n===2)await held;
    o.purse?.spend(.02);o.onEvent({type:'test',ok:true,errors:[]});
    return {code:o.code+'\n// verified transition stage '+n,summary:'fixture stage verified'};
  }};
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{release();try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,
    proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>provider,testCredits:true,requireLoginToWish:false,markup:1,wishers:[],writesPerMinute:5000,readsPerMinute:5000,
    dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100});
  const call=async(p:string,body?:unknown,token?:string,method?:string)=>{
    const res=await fetch(s.appOrigin+'/api/'+p,{method:method??(body===undefined?'GET':'POST'),headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await res.json();assert.ok(res.ok,p+' '+JSON.stringify(value));return value;
  };
  const token=(await call('guest',{name:'Transition fixture'})).token;
  const game=await call('games',{title:'Transition fixture',template:'blank'},token);
  const base='games/'+game.id, endpoint=base+'/studio/roadmap';
  await call(base+'/budget',{on:true,dayLimit:'2',jobLimit:'0.2'},token,'PUT');
  await call(base+'/budget/credits',{amount:'2',ref:'transition-test-credit'},token);
  const make=(autonomy:'guided'|'automatic',revision:number)=>call(endpoint,{goal:'Playable fixture',autonomy,autoResume:false,mentor:false,brief:emptyStudioBrief('Explore and collect'),base:revision,
    stages:[{title:'Playable first stage',goal:'Add exploration',acceptance:'Observe exploration'},{title:'Second stage',goal:'Add collection',acceptance:'Observe collection'}]},token) as Promise<StudioRoadmap>;
  const action=(r:StudioRoadmap,a:string)=>call(endpoint+'/'+r.id+'/action',{revision:r.revision,action:a},token) as Promise<StudioRoadmap>;
  const until=async(id:string,condition:(r:StudioRoadmap)=>boolean)=>{
    let last:StudioRoadmap|undefined;
    for(let i=0;i<200;i++){
      last=(await call(endpoint,undefined,token) as StudioRoadmap[]).find(r=>r.id===id);
      if(last&&condition(last))return last;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    assert.fail('Unexpected roadmap state: '+JSON.stringify(last));
  };
  let guided=await make('guided',1);
  guided=await action(guided,'approve');assert.equal(calls,0);
  guided=await action(guided,'advance');
  guided=await until(guided.id,r=>r.status==='ready'&&r.stages[0]!.status==='done');
  assert.equal(guided.base,2);assert.equal(guided.stages[0]!.version,2);assert.equal(calls,1);
  guided=await action(guided,'pause');guided=await action(guided,'resume');guided=await action(guided,'cancel');
  assert.equal(guided.status,'cancelled');assert.equal(calls,1);
  let automatic=await make('automatic',2);assert.equal(automatic.status,'draft');
  automatic=await action(automatic,'approve');
  automatic=await until(automatic.id,r=>r.status==='running'&&calls===2);
  automatic=await action(automatic,'pause');release();
  automatic=await until(automatic.id,r=>r.status==='paused'&&r.stages[0]!.status==='done');
  assert.equal(automatic.stages[0]!.version,3);assert.equal(automatic.stages[1]!.status,'pending');
  await new Promise(resolve=>setTimeout(resolve,150));assert.equal(calls,2);
  const current=await call(base,undefined,token);assert.equal(current.draft,3);assert.equal(current.live,null);
});
