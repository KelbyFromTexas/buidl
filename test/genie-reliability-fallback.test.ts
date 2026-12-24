import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import {grantWish} from '../genie/index.ts';

test('provider failover must retain every failed validation profile and retest the exact replacement on them',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'pump-genie-failover-reliability-'));
  const keys=['DATA_DIR','ANTHROPIC_API_KEY','GENIE_MODEL','GENIE_FALLBACK_MODEL','GENIE_DAILY_BUDGET_USD'] as const;
  const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  Object.assign(process.env,{DATA_DIR:dir,ANTHROPIC_API_KEY:'mock-no-network',GENIE_MODEL:'claude-opus-fixture',GENIE_FALLBACK_MODEL:'claude-sonnet-fixture',GENIE_DAILY_BUDGET_USD:'1000'});
  t.after(async()=>{for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}await rm(dir,{recursive:true,force:true});});

  const base='export default {title:"base",setup(){},update(){}};';
  const fragile=base.replace('base','fragile'),repaired=base.replace('base','repaired');
  let seq=0,primaryTurns=0,fallbackTurns=0;
  const tool=(name:string,input:Record<string,unknown>={})=>({type:'tool_use',name,id:'fixture-'+(++seq),input});
  const say=(text:string)=>({type:'text',text});
  const content=(stop:string,...blocks:any[])=>({stop_reason:stop,content:blocks});
  const requests:any[]=[];
  // The first provider discovers two concrete failures, then the service fails
  // before it repairs them. The fallback initially tests only standard, and must
  // not declare completion until it has also tested the replacement in both
  // known failing contexts.
  const client={messages:{
    create(){assert.fail('unexpected classifier request');},
    stream(params:any){
      requests.push(structuredClone(params));
      const handlers=new Map<string,(x:any)=>void>();
      return {
        on(name:string,cb:(x:any)=>void){handlers.set(name,cb)},
        async finalMessage(){
          let reply:any;
          if(params.model==='claude-opus-fixture'){
            if(primaryTurns++!==0)throw new Anthropic.APIConnectionError({message:'fixture provider network outage'});
            reply=content('tool_use',tool('write_game',{code:fragile}),tool('test_game'),tool('test_game',{profile:'compact'}),tool('test_game',{profile:'extended',seed:731}));
          }else{
            assert.equal(params.model,'claude-sonnet-fixture');
            const n=fallbackTurns++;
            if(n===0)reply=content('tool_use',tool('write_game',{code:repaired}),tool('test_game'));
            else if(n===1)reply=content('end_turn',say('Finished.'));
            else if(n===2)reply=content('tool_use',tool('test_game',{profile:'compact'}),tool('test_game',{profile:'extended',seed:731}));
            else if(n===3)reply=content('end_turn',say('Verified.'));
            else assert.fail('unbounded fallback model calls');
          }
          for(const block of reply.content){
            if(block.type==='tool_use')handlers.get('streamEvent')?.({type:'content_block_start',content_block:block});
            handlers.get('contentBlock')?.(block);
          }
          return reply;
        }
      };
    },
  }} as any;
  const observations:{candidate:string;profile:string;ok:boolean}[]=[];
  const routeLog:string[]=[];
  const result=await grantWish({gameId:'failover-fixture',code:base,wish:'Refine this existing world without replacing its player controls. '.repeat(8),history:[],
    onEvent:e=>{if(e.type==='route')routeLog.push(e.route);},
  },{client,test:async(candidate,opts)=>{
    const profile=opts?.viewport?'compact':opts?.bot?'extended seed '+opts.seed:'standard';
    const ok=candidate!==fragile||profile==='standard';
    observations.push({candidate,profile,ok});
    return {ok,errors:ok?[]:[profile+' fixture movement failure']};
  }});
  assert.equal(result.code,repaired);
  assert.ok(routeLog.includes('deep>fallback'),'fixture must cross actual grantWish failover boundary');
  assert.deepEqual(observations.filter(o=>o.candidate===fragile).map(o=>[o.profile,o.ok]),[
    ['standard',true],['compact',false],['extended seed 731',false],
  ]);
  const verified=observations.filter(o=>o.candidate===repaired&&o.ok).map(o=>o.profile);
  assert.ok(verified.includes('standard'));
  assert.ok(verified.includes('compact'),'successful standard test alone must not erase compact failure from earlier provider');
  assert.ok(verified.includes('extended seed 731'),'the exact previously failed extended input seed must pass');
  assert.ok(fallbackTurns<=4);
});
