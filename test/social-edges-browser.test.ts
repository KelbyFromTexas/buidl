// Exercise the actual application and loopback server with privacy changes
// between visits. No provider, wallet, production data or game renderer needed.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';

test('private-room labels, unavailable events and invite revocation are reflected in the real UI',{timeout:120_000},async t=>{
  if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web first');
  let browser;try{browser=await launchChrome({args:['--mute-audio']});}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-social-edges-browser-'));process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true});}}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,
    proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('No model calls');}}),testCredits:true,requireLoginToWish:false,markup:1,wishers:[]});
  async function call(route:string,token?:string,body?:unknown,method=body===undefined?'GET':'POST'){
    const res=await fetch(s.appOrigin+'/api/'+route,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await res.json();assert.ok(res.ok,route+' '+JSON.stringify(value));return value;
  }
  const owner=await call('guest',undefined,{name:'Session creator'}),friend=await call('guest',undefined,{name:'Session attendee'});
  const world=await call('games',owner.token,{title:'World for a public event',template:'blank'});
  await call('games/'+world.id+'/publish',owner.token,{});
  const prefs={public:true,discoverable:true,achievements:false,allowContact:true};
  await call('social/profiles/me',friend.token,prefs,'PUT');
  const event=await call('social/events/sessions',owner.token,{game:world.id,title:'Meet the crew',description:'Public gathering',start:Date.now()+3600_000,end:Date.now()+7200_000,capacity:4});
  await call('social/events/sessions/'+event.id+'/rsvp',friend.token,{});
  await call('social/parties/create',owner.token,{});
  await call('social/parties/invite',owner.token,{userId:friend.user.id});
  async function context(person:any){
    const ctx=await browser.newContext({viewport:{width:1000,height:700},reducedMotion:'reduce'});
    await ctx.addInitScript(({origin,session})=>{if(location.origin===origin)localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:person.token,user:person.user}});
    await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
    const page=await ctx.newPage();page.setDefaultTimeout(15_000);return {ctx,page};
  }
  const attendee=await context(friend),host=await context(owner);
  const errors:string[]=[];for(const p of [attendee.page,host.page])p.on('pageerror',e=>errors.push(e.message));
  await attendee.page.goto(s.appOrigin+'/events');
  await attendee.page.getByRole('heading',{name:'Meet the crew'}).waitFor();
  await attendee.page.getByRole('button',{name:'Withdraw RSVP'}).waitFor();
  await call('games/'+world.id+'/multiplayer',owner.token,{access:'invite',maxPlayers:4},'PUT');
  await attendee.page.reload();
  await attendee.page.getByText('The game now uses private rooms only; public sessions are unavailable.',{exact:true}).waitFor();
  assert.equal(await attendee.page.getByRole('link',{name:'Play World for a public event'}).count(),0);
  await attendee.page.goto(s.appOrigin+'/discover');
  const tile=attendee.page.locator('.discovery-tile').filter({hasText:'World for a public event'});
  await tile.getByText('Private rooms only · start your own room',{exact:true}).waitFor();
  await tile.getByRole('link',{name:/Play game/}).waitFor();
  await attendee.page.goto(s.appOrigin+'/parties');
  await attendee.page.getByText('Session creator invited you',{exact:true}).waitFor();
  await call('social/profiles/me',friend.token,{...prefs,allowContact:false},'PUT');
  await call('social/profiles/me',friend.token,prefs,'PUT');
  await attendee.page.reload();
  await attendee.page.getByText('No pending invitations.',{exact:true}).waitFor();
  await host.page.goto(s.appOrigin+'/events');
  await host.page.getByText('The game now uses private rooms only; public sessions are unavailable.',{exact:true}).waitFor();
  host.page.once('dialog',dialog=>void dialog.accept());
  await host.page.getByRole('button',{name:'Cancel event'}).click();
  const history=host.page.getByRole('region',{name:'Your cancelled and past sessions'});
  await history.getByRole('heading',{name:'Meet the crew'}).waitFor();
  await history.getByText('The host cancelled this event.',{exact:true}).waitFor();
  assert.equal(await host.page.getByRole('region',{name:'Multiplayer sessions'}).getByRole('heading',{name:'Meet the crew'}).count(),0);
  await attendee.page.goto(s.appOrigin+'/events');
  const attendeeHistory=attendee.page.getByRole('region',{name:'Your cancelled and past sessions'});
  await attendeeHistory.getByRole('heading',{name:'Meet the crew'}).waitFor();
  await attendeeHistory.getByRole('button',{name:'Withdraw RSVP'}).click();
  await attendeeHistory.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  await attendee.ctx.close();await host.ctx.close();
});
