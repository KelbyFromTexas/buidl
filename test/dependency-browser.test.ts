// Verify the production-built, lazy wallet bundle evaluates after dependency
// upgrades. No real login or wallet connection, provider keys, or network calls.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';

test('upgraded production wallet bundle imports without module or schema errors',{timeout:90_000},async t=>{
  const dist=path.resolve(import.meta.dirname,'../web/dist');
  if(!existsSync(path.join(dist,'index.html')))return t.skip('Build web first');
  let browser;try{browser=await launchChrome({args:['--mute-audio']});}catch(error){if(process.env.GENIE_CHROME_PATH)throw error;return t.skip('Chromium unavailable');}
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-wallet-bundle-'));process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{force:true,recursive:true});}}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No model calls');}})});
  const ctx=await browser.newContext({reducedMotion:'reduce'});
  await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await ctx.newPage(),errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(s.appOrigin);
  const walletChunks=(await readdir(path.join(dist,'assets'))).filter(n=>/^PrivyBridge-[A-Za-z0-9_-]+\.js$/.test(n));
  assert.equal(walletChunks.length,1,'production contains the lazy wallet bridge chunk');
  const exported=await page.evaluate(async url=>typeof (await import(url)).default,s.appOrigin+'/assets/'+walletChunks[0]);
  assert.equal(exported,'function');assert.deepEqual(errors,[]);
  await ctx.close();
});
