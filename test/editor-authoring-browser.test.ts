import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import { startServers } from '../server/app.ts';

const code=`
import * as THREE from 'three';
let board;
export default {
 title:'Isolated authoring regression',handoffClock:true,
 async setup(world){
  world.controller.mode='top';world.controller.speed=0;world.ground(()=>0);world.me.pos.set(0,0,0);world.me.data.score=0;
  const floor=new THREE.Mesh(new THREE.BoxGeometry(25,.25,25),new THREE.MeshBasicMaterial({color:0x335577}));floor.position.y=-.125;world.add(floor);
  board=world.thing('board',{make:()=>new THREE.Mesh(new THREE.BoxGeometry(1,.2,2),new THREE.MeshBasicMaterial({color:0xffb000})),state:{x:2,y:.2,z:0}});
  if(world.me.id==='studio-preview'){
    world.save.set({authorProbe:true});world.award('author-probe','Editor must not award');world.send('author-probe',{editor:true});
    await world.wallet.connect();
    // A game might bypass the engine bridge. Parent source allowlist must
    // still reject these side effects from the editor-only iframe.
    for(const message of [{type:'save',data:{forgedAuthorProbe:true}},{type:'award',id:'author-forged',title:'Forbidden'},{type:'net',msg:{t:'event',name:'author-forged',data:null}},{type:'wallet',id:99,ask:{do:'connect'}}])window.parent.postMessage({genie:1,...message},'*');
  }
 },
 update(world){
  if(world.isHost)world.shared.score??=0;
  if(world.input.pressed('KeyF')&&world.isHost){world.me.data.score=17;world.shared.score=29;world.me.pos.set(4,0,3);board.state.x=7;}
  world.hud.text('author-audit','score='+world.me.data.score+' shared='+world.shared.score+' board='+board.state.x+' pos='+Math.round(world.me.pos.x)+','+Math.round(world.me.pos.z)+' tick='+world.frame+' player='+world.me.id,'top-left');
 }
};
`;
const root=path.resolve(import.meta.dirname,'..');
test('isolated editor leaves original active iframe ticking; saved layout activates without score, room or wallet loss',{timeout:120000},async t=>{
  if(!existsSync(path.join(root,'web','dist','index.html'))){t.skip('web app not built (npm run build)');return;}
  const browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']}).catch(()=>null);
  if(!browser){t.skip('Chrome-compatible browser could not launch in this environment');return;}
  const dir=await mkdtemp(path.join(tmpdir(),'buidl-authoring-browser-'));
  const oldData=process.env.DATA_DIR, oldTemplates=process.env.TEMPLATES_DIR;
  process.env.DATA_DIR=dir;delete process.env.TEMPLATES_DIR;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();await server?.close();}finally{if(oldData===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=oldData;if(oldTemplates!==undefined)process.env.TEMPLATES_DIR=oldTemplates;await rm(dir,{recursive:true,force:true,maxRetries:20,retryDelay:100});}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No external model');}})});
  async function api(route:string, method='GET',body?:unknown,token?:string){
    const res=await fetch(s.appOrigin+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const data=await res.json();assert.ok(res.ok,JSON.stringify(data));return data;
  }
  const guest=await api('/api/guest','POST',{name:'Author tester'});
  const game=await api('/api/games','POST',{title:'Isolated editor test',template:'blank'},guest.token);
  const seed=await api('/api/games/'+game.id+'/code','PUT',{base:game.draft,code},guest.token);
  const rev=Number(seed.version);
  const context=await browser.newContext({viewport:{width:1360,height:880}});
  await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:guest.token,user:guest.user}});
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const page=await context.newPage(), sockets:string[]=[],sent:string[]=[],events:string[]=[];
  page.on('websocket',ws=>{const u=new URL(ws.url());if(u.pathname!=='/ws'||u.searchParams.get('g')!==game.id)return;sockets.push(ws.url());ws.on('framesent',({payload})=>{try{const m=JSON.parse(typeof payload==='string'?payload:payload.toString());sent.push(m.t);if(m.t==='event')events.push(m.name);}catch{}});});
  await page.goto(s.appOrigin+'/g/'+game.id);
  const old=page.locator('iframe[data-game-frame="active"][data-revision="'+rev+'"]');
  await old.waitFor({state:'attached',timeout:30000});const handle=await old.elementHandle();assert.ok(handle);const first=await handle.contentFrame();assert.ok(first);
  await first.getByText(/score=0 shared=0 board=2 pos=0,0 tick=/).waitFor({timeout:30000});
  await first.locator('#view').click();await page.keyboard.press('KeyF');
  const progressed=first.getByText(/score=17 shared=29 board=7 pos=4,3 tick=/);
  await progressed.waitFor({timeout:10000});
  const before=(await progressed.innerText()).match(/tick=(\d+) player=(\S+)/)!;
  await page.getByRole('button',{name:/^(Edit world|Edit)$/i}).first().click();
  const editor=page.locator('iframe[data-game-frame="editor"]');await editor.waitFor({state:'visible',timeout:30000});
  await page.getByRole('heading',{name:/Scene explorer/}).waitFor({timeout:30000});
  assert.equal(await handle.evaluate(el=>el.isConnected&&el.getAttribute('data-game-frame')==='active'),true);
  await page.waitForTimeout(300);
  assert.ok(Number((await progressed.innerText()).match(/tick=(\d+)/)![1])>Number(before[1]),'old game must keep simulating while authoring');
  assert.equal(sockets.length,1);
  await page.getByRole('button',{name:'block',exact:true}).click();
  // The editor's normal 3-second autosave triggers handoff through the real
  // Studio route; the author iframe must not pretend it edited the live game.
  const promoted=page.locator('iframe[data-game-frame="active"][data-revision="'+(rev+1)+'"]');
  await promoted.waitFor({state:'attached',timeout:45000});
  assert.equal(await handle.evaluate(el=>el.isConnected),false,'old iframe is removed only after successful handoff');
  const nextHandle=await promoted.elementHandle();assert.ok(nextHandle);const next=await nextHandle.contentFrame();assert.ok(next);
  const after=next.getByText(/score=17 shared=29 board=7 pos=4,3 tick=/);await after.waitFor({timeout:15000});
  const result=(await after.innerText()).match(/tick=(\d+) player=(\S+)/)!;assert.equal(result[2],before[2]);assert.ok(Number(result[1])>Number(before[1]));
  const layout=await api('/api/games/'+game.id+'/layout','GET',undefined,guest.token);assert.ok(layout.layout.added.some((a:any)=>a.what==='block'),'real layout saved');
  assert.equal(sockets.length,1);assert.equal(sent.filter(x=>x==='hello').length,1);assert.ok(!events.includes('author-probe')&&!events.includes('author-forged'));
  assert.equal((await api('/api/games/'+game.id+'/save','GET',undefined,guest.token)).data?.authorProbe,undefined);
  assert.equal((await api('/api/games/'+game.id+'/save','GET',undefined,guest.token)).data?.forgedAuthorProbe,undefined);
  assert.equal((await api('/api/me','GET',undefined,guest.token)).achievements?.[game.id]?.['author-probe'],undefined);
  assert.equal(await page.getByRole('dialog',{name:'Wallet'}).count(),0);
  // If the refreshed shell keeps edit mode open, close only the isolated
  // preview; the promoted multiplayer game stays attached.
  if(await editor.count()) await page.getByRole('button',{name:'Play',exact:true}).first().click();
  assert.equal(await nextHandle.evaluate(el=>el.isConnected),true);
  await context.close();
});
