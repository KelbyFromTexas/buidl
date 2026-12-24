// Real creator route: hold the resumed hello long enough to verify the old
// iframe continues drawing but does not advance gameplay without authority.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { launchChrome } from '../genie/browser.ts';
import { startServers } from '../server/app.ts';
import { NO_POINTER_LOCK } from './no-pointer-lock.ts';

const fixture=`import * as T from 'three';
export default {
  title:'Draft room fixture',
  setup(w){
    w.controller.mode='top'; w.controller.speed=0; w.controller.genie=false;
    w.ground(()=>0); w.sky(0x24313d,0xa1b1bb);
    w.scene.add(new T.HemisphereLight(0xffffff,0x555555,2));
    const floor=new T.Mesh(new T.BoxGeometry(20,.2,20),new T.MeshStandardMaterial({color:0x657688}));
    floor.position.y=-.1; w.add(floor);
    w.me.data.score=0;
  },
  update(w){
    if(w.isHost){w.shared.score??=0;
      if(w.input.pressed('KeyF')){w.shared.score=29;w.me.data.score=17;w.me.pos.set(4,0,3);}}
    w.hud.text('audit','score='+w.me.data.score+' shared='+(w.shared.score??0)+' tick='+w.frame+' id='+w.me.id+' pos='+Math.round(w.me.pos.x)+','+Math.round(w.me.pos.z),'top-left');
  }
};`;

test('real Studio pauses authority until reconnect welcome, keeps the exact old iframe and state, and resumes the same seat',{timeout:120_000},async t=>{
  if(!existsSync(path.resolve(import.meta.dirname,'../web/dist/index.html'))) return t.skip('Build web first');
  let browser;
  try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});}
  catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome unavailable');}
  const previous=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-draft-room-browser-'));
  process.env.DATA_DIR=dir;let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(previous===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=previous;await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:150});}}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',loadGenie:async()=>null});
  async function api(route:string,method='GET',body?:unknown,token?:string){
    const r=await fetch(s.appOrigin+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const raw=await r.json();assert.ok(r.ok,route+' '+r.status+' '+JSON.stringify(raw)); return raw as any;
  }
  const guest=await api('/api/guest','POST',{name:'Draft room test'});
  const game=await api('/api/games','POST',{title:'Draft room test',template:'blank'},guest.token);
  const {version}=await api('/api/games/'+game.id+'/code','PUT',{code:fixture,base:game.draft},guest.token);
  const ctx=await browser.newContext({viewport:{width:900,height:640},reducedMotion:'reduce'});
  await ctx.addInitScript(NO_POINTER_LOCK);
  await ctx.addInitScript(({origin,session})=>{
    if(location.origin!==origin)return;
    localStorage.setItem('genie.session',JSON.stringify(session));
    if(top!==self)return;
    const Real=window.WebSocket, realSend=Real.prototype.send;
    const win=window as any;win.__draftTestHold=false;
    window.WebSocket=class extends Real {
      constructor(url:string|URL,protocols?:string|string[]){
        super(url,protocols);
        if(new URL(String(url)).pathname==='/ws')win.__draftTestWire=this;
      }
      send(data:any){
        if(win.__draftTestHold && this===win.__draftTestWire && typeof data==='string' && JSON.parse(data).t==='hello'){
          win.__draftTestRelease=()=>realSend.call(this,data);return;
        }
        return realSend.call(this,data);
      }
    };
  },{origin:s.appOrigin,session:{mode:'guest',token:guest.token,user:guest.user}});
  await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  const page=await ctx.newPage(),errors:string[]=[],urls:string[]=[],welcomes:any[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('websocket',w=>{
    if(new URL(w.url()).pathname!=='/ws')return;
    urls.push(w.url());w.on('framereceived',({payload})=>{try{const m=JSON.parse(String(payload));if(m.t==='welcome')welcomes.push(m);}catch{}});
  });
  await page.goto(s.appOrigin+'/g/'+game.id);
  const frameNode=page.locator('iframe[data-game-frame="active"][data-revision="'+version+'"]');
  await frameNode.waitFor({state:'visible',timeout:35_000});
  const handle=await frameNode.elementHandle(),frame=await handle?.contentFrame();assert.ok(frame);assert.ok(handle);
  await page.getByText('1 here',{exact:true}).waitFor({timeout:35_000});
  await frame.getByText(/score=0 shared=0 tick=/).waitFor();
  const firstId=welcomes[0]!.id;
  await frame.locator('#view').click();
  await page.keyboard.press('KeyF');
  const hud=frame.getByText(/score=17 shared=29 tick=/);
  await hud.waitFor();
  const before=(await hud.innerText());assert.match(before,/pos=4,3/);
  await page.waitForTimeout(1500); // the host sends shared state a few times a second; let the score reach the room
  await page.evaluate(()=>{const w=window as any; w.__draftTestHold=true;w.__draftTestWire.close(1000,'Test disconnect');});
  await page.getByText('Reconnecting… preview paused',{exact:true}).waitFor({timeout:20_000});
  await page.waitForFunction(()=>typeof (window as any).__draftTestRelease==='function',undefined,{timeout:20_000});
  const readTick=async()=>Number((await hud.innerText()).match(/tick=(\d+)/)?.[1]);
  // Frame draws still proceed, proving the unchanged simulation tick is not
  // merely a side effect of a suspended tab or stalled browser.
  const draw0=await frame.evaluate(()=>(window as any).__genie.frames);
  await frame.waitForFunction(f=>(window as any).__genie.frames>f+2,draw0);
  const stable=await readTick();
  const draw1=await frame.evaluate(()=>(window as any).__genie.frames);
  await frame.waitForFunction(f=>(window as any).__genie.frames>f+3,draw1);
  assert.equal(await readTick(),stable);
  await page.evaluate(()=>{const w=window as any;w.__draftTestHold=false;w.__draftTestRelease();});
  await page.getByText('1 here',{exact:true}).waitFor();
  await frame.waitForFunction(f=>Number(document.body.textContent?.match(/score=17 shared=29 tick=(\d+)/)?.[1])>f,stable);
  assert.equal((await frameNode.elementHandle())!==null,true);assert.equal(await handle.evaluate(el=>el.isConnected),true);
  assert.match(await hud.innerText(),/pos=4,3/);
  assert.equal(welcomes.at(-1)!.id,firstId);
  assert.equal(welcomes.at(-1)!.resumed,true);
  assert.ok(urls.every(u=>!new URL(u).searchParams.has('r')));
  assert.deepEqual(errors,[]);
});
