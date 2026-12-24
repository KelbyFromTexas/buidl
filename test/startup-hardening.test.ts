import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deploymentPolicy, startServers, type ServerOptions } from '../server/app.ts';
import { startRemote, isRemote } from '../genie/remote.ts';

const testOptions: ServerOptions = {
  port:0, gamePort:0, host:'127.0.0.1', live:null, privyAppId:'', privyKey:'',
  proxySecret:'', trustProxy:false, gamesRepo:null, oldOrigins:[],
  chain:{networks:[],sponsor:false}, wishers:[], unlimited:[], mainGame:'',
  maker:{meshyKey:'', tripoKey:'', elevenKey:'', blender:null}, loadGenie:async()=>null,
};
const policy = (o:ServerOptions={}, env: NodeJS.ProcessEnv={}) => {
  const p=deploymentPolicy(o,env);
  return [p.protectedDeployment,p.testCredits,p.requireLoginToWish];
};
test('safe defaults for public and real paid configuration, explicit local test options retained',()=>{
  assert.deepEqual(policy(),[false,true,false]);
  assert.deepEqual(policy({host:'0.0.0.0'}),[true,false,true]);
  assert.deepEqual(policy({appOrigin:'https://pump.test'}),[true,false,true]);
  assert.deepEqual(policy({oldOrigins:['https://previous.test']}),[true,false,true]);
  assert.deepEqual(policy({proxySecret:'x'.repeat(32)}),[true,false,true]);
  assert.deepEqual(policy({trustProxy:true}),[true,false,true]);
  assert.deepEqual(policy({}, {NODE_ENV:'production'}),[true,false,true]);
  for(const name of ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_PROFILE','GENIE_X402','GENIE_OPENROUTER_KEY','MESHY_API_KEY','TRIPO_API_KEY','ELEVENLABS_API_KEY'])
    assert.deepEqual(policy({}, {[name]:'fixture-only'}),[true,false,true],name);
  assert.deepEqual(policy({}, {SOLANA_MAINNET_LAUNCHES:'1'}),[true,false,true]);
  assert.deepEqual(policy({}, {GENIE_WEB_SEARCH_ENABLED:'1',BRAVE_SEARCH_API_KEY:'fixture-only'}),[true,false,true]);
  assert.deepEqual(policy({}, {BRAVE_SEARCH_API_KEY:'fixture-only'}),[false,true,false]);
  assert.deepEqual(policy({loadGenie:async()=>null,maker:{meshyKey:'fixture',meshyUrl:'http://127.0.0.1:7878'}}),[false,true,false]);
  assert.deepEqual(policy({loadGenie:async()=>null},{ANTHROPIC_API_KEY:'ignored'}),[false,true,false]);
  assert.deepEqual(policy({host:'0.0.0.0',testCredits:true,requireLoginToWish:false}),[true,true,false]);
  assert.deepEqual(policy({},{NODE_ENV:'production',TEST_CREDITS:'1',GENIE_REQUIRE_LOGIN:'0'}),[true,true,false]);
  // Live provider configuration cannot be used with unsafe dev overrides.
  for (const live of [{ANTHROPIC_API_KEY:'fixture-only'},{GENIE_X402:'fixture-only'},{GENIE_WEB_SEARCH_ENABLED:'1',BRAVE_SEARCH_API_KEY:'fixture-only'},{MESHY_API_KEY:'fixture-only'},{SOLANA_MAINNET_SENDS:'1'},{NODE_ENV:'production',GENIE_LOCAL_CLI:'1'}]) {
    assert.throws(()=>policy({}, {...live,TEST_CREDITS:'1'}), /TEST_CREDITS must be 0 when real paid/);
    assert.throws(()=>policy({}, {...live,GENIE_REQUIRE_LOGIN:'0',GENIE_WISHERS:'one-account'}), /GENIE_REQUIRE_LOGIN must be 1 when real paid/);
    assert.throws(()=>policy({testCredits:true},live), /TEST_CREDITS must be 0 when real paid/);
  }
  assert.deepEqual(policy({loadGenie:async()=>null,testCredits:true,requireLoginToWish:false},{NODE_ENV:'production',ANTHROPIC_API_KEY:'ignored'}),[true,true,false]);
  assert.throws(()=>policy({}, {TEST_CREDITS:'yes'}),/TEST_CREDITS must be 0 or 1/);
  assert.throws(()=>policy({}, {GENIE_REQUIRE_LOGIN:'false'}),/GENIE_REQUIRE_LOGIN must be 0 or 1/);
});
async function bound(port=0):Promise<Server>{
  const s=createServer();
  await new Promise<void>((resolve,reject)=>{s.once('error',reject); s.listen(port,'127.0.0.1',resolve);});
  return s;
}
const portOf=(s:Server)=>(s.address() as AddressInfo).port;
const close=(s:Server)=>new Promise<void>((resolve,reject)=>s.close(e=>e?reject(e):resolve()));
async function ports():Promise<[number,number]>{
  const a=await bound(),b=await bound();
  const result:[number,number]=[portOf(a),portOf(b)];
  await Promise.all([close(a),close(b)]);
  return result;
}
async function assertRebind(port:number,gamePort:number){
  const a=await bound(port);
  try { const b=await bound(gamePort); await close(b); }
  finally { await close(a); }
}
async function isolated(fn:(dir:string)=>Promise<void>){
  const prior=process.env.DATA_DIR;
  const dir=await mkdtemp(path.join(tmpdir(),'pump-startup-hardening-'));
  process.env.DATA_DIR=dir;
  try{ await fn(dir); }
  finally{
    if(prior===undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR=prior;
    await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
}
test('invalid configured origins fail before binding; rollback frees ports after later errors',async()=>isolated(async dir=>{
  const [port,gamePort]=await ports();
  const opts={...testOptions,port,gamePort};
  for(const broken of [
    {appOrigin:'not-a-url'},{gameOrigin:'file:///tmp/test'},
    {oldOrigins:['https://username:secret-password@domain.test']},
    {oldOrigins:['https://domain.test?key=secret-password']},
    {appOrigin:'https://domain.test',gameOrigin:'https://domain.test/'},
    {appOrigin:'https://domain.test/path'}, {gameOrigin:'https://domain.test#fragment'},
  ]){
    await assert.rejects(startServers({...opts,...broken}),e=>{
      assert.ok(e instanceof Error); assert.doesNotMatch(e.message,/secret-password/); return true;
    });
    await assertRebind(port,gamePort);
  }
  // The second TCP bind can fail after the first has succeeded.
  const occupying=await bound(gamePort);
  try {
    await assert.rejects(startServers(opts),/EADDRINUSE/);
    const released=await bound(port); await close(released);
  } finally { await close(occupying); }
  // An error occurring during auth occurs after both listeners are bound.
  await assert.rejects(startServers({...opts,privyAppId:'test',privyKey:'not a key'}),/PRIVY_VERIFICATION_KEY/);
  await assertRebind(port,gamePort);
  // Ledger construction can fail with invalid markup after opening its DB.
  await assert.rejects(startServers({...opts,markup:0}),/PRICE_MARKUP/);
  await assertRebind(port,gamePort);
  // Much later, the social DB opens only after ledger, roadmap and room
  // resources have been created. Corrupt it so rollback has to cover all.
  const brokenDb=path.join(dir,'social.sqlite');
  await writeFile(brokenDb,'invalid sqlite data for the startup test');
  await assert.rejects(startServers(opts));
  await assertRebind(port,gamePort);
  await rm(brokenDb);
  // Restart on identical ports and data directory after failed startup.
  const restarted=await startServers(opts);
  try { assert.equal((await fetch(`http://127.0.0.1:${port}/api/config`)).status,200); }
  finally { await Promise.all([restarted.close(),restarted.close()]); }
  await assertRebind(port,gamePort);
}));

test('the auxiliary PC tester really binds, reports bind failure, and releases its listener', async()=>{
  const [port]=await ports();
  const ocupying=await bound(port);
  try {
    await assert.rejects(startRemote('x'.repeat(32),port),/EADDRINUSE/);
    assert.equal(isRemote(),false);
  } finally { await close(ocupying); }
  const service=await startRemote('x'.repeat(32),port);
  try { assert.equal(isRemote(),true); }
  finally { await Promise.all([service.close(),service.close()]); }
  assert.equal(isRemote(),false);
  const released=await bound(port); await close(released);
});

test('public configuration allows manual guests but refuses guest wishes and test-credit issuance by default',async()=>isolated(async()=>{
  let providerCalls=0;
  const s=await startServers({...testOptions,appOrigin:'https://public.test',gameOrigin:'https://games.public.test',loadGenie:async()=>({
    genieMode:()=> 'api', async grantWish(){providerCalls++;throw Error('Unexpected provider call');},
  })});
  try{
    assert.deepEqual([s.settings.testCredits,s.settings.requireLoginToWish],[false,true]);
    const api=async(p:string,body?:unknown,token?:string,method=body===undefined?'GET':'POST')=>{
      const response=await fetch(`http://127.0.0.1:${s.port}/api/${p}`,{method,body:body===undefined?undefined:JSON.stringify(body),
        headers:token?{Authorization:`Bearer ${token}`}:{}});
      return {status:response.status,json:JSON.parse(await response.text())};
    };
    const guest=await api('guest',{name:'manual creator'});
    assert.equal(guest.status,200);
    const token=guest.json.token;
    const project=await api('games',{title:'Manual start'},token);
    assert.equal(project.status,201);
    const game='games/'+project.json.id;
    assert.equal((await api(game+'/wish',{text:'Build me a game'},token)).status,403);
    assert.equal((await api(game+'/budget/credits',{amount:'5',ref:'invalid-test-credits'},token)).status,403);
    assert.equal((await api(game+'/code',undefined,token)).status,200);
    assert.equal(providerCalls,0);
  }finally{await s.close();}
}));

test('a wallet-linked account qualifies as verified and unlinking revokes wishes without touching a chain', async()=>isolated(async()=>{
  const {generateKeyPairSync,sign}=await import('node:crypto');
  const {getBase58Decoder}=await import('@solana/kit');
  let providerCalls=0;
  const s=await startServers({...testOptions,appOrigin:'https://public.test',gameOrigin:'https://games.public.test',loadGenie:async()=>({
    genieMode:()=> 'api', async grantWish({code}){providerCalls++;return{code,summary:'Fixture wish approved'};},
  })});
  try{
    const api=async(p:string,body?:unknown,token?:string,method=body===undefined?'GET':'POST')=>{
      const response=await fetch(`http://127.0.0.1:${s.port}/api/${p}`,{method,body:body===undefined?undefined:JSON.stringify(body),
        headers:token?{Authorization:`Bearer ${token}`}:{}});
      const text=await response.text();let json:any;try{json=JSON.parse(text);}catch{}
      return {status:response.status,text,json};
    };
    const guest=await api('guest',{name:'wallet-linked guest'});assert.equal(guest.status,200);
    const token=guest.json.token;
    const {id}= (await api('games',{title:'Manual project'},token)).json;
    const wish=()=>api('games/'+id+'/wish',{text:'Mock a new collectible'},token);
    assert.equal((await wish()).status,403);
    const {publicKey,privateKey}=generateKeyPairSync('ed25519');
    const address=getBase58Decoder().decode(new Uint8Array(publicKey.export({format:'der',type:'spki'}).subarray(-32)));
    const challenge=await api('wallets/ask',{address},token);assert.equal(challenge.status,200);
    const signature=sign(null,Buffer.from(challenge.json.text),privateKey).toString('base64');
    const linked=await api('wallets/prove',{nonce:challenge.json.nonce, signature},token);
    assert.equal(linked.status,200);assert.equal(linked.json.user.id,guest.json.user.id);
    const granted=await wish();assert.equal(granted.status,200,granted.text);assert.match(granted.text,/"type":"done"/);
    assert.equal(providerCalls,1);
    assert.equal((await api('wallets/'+address,undefined,token,'DELETE')).status,200);
    assert.equal((await wish()).status,403);assert.equal(providerCalls,1);
  }finally{await s.close();}
}));
