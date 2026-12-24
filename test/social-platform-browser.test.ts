import assert from 'node:assert/strict';
import {test} from 'node:test';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {launchChrome} from '../genie/browser.ts';
import {startServers} from '../server/app.ts';
import {NO_POINTER_LOCK} from './no-pointer-lock.ts';

test('real browser community navigation, discovery, privacy, parties, chat, events and creator feedback on desktop and phone',{timeout:240_000},async t=>{
  if(!existsSync(new URL('../web/dist/index.html',import.meta.url)))return t.skip('Build web first');
  let browser;
  try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium unavailable');}
  const old=process.env.DATA_DIR,dir=await mkdtemp(path.join(tmpdir(),'pump-social-browser-'));
  const shots=process.env.SOCIAL_SCREEN_DIR??path.join(tmpdir(),'pump-social-browser-evidence');
  await mkdir(shots,{recursive:true});process.env.DATA_DIR=dir;
  let server:Awaited<ReturnType<typeof startServers>>|undefined;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});}}});
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,
    proxySecret:'',trustProxy:false,gamesRepo:null,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},
    loadGenie:async()=>({genieMode:()=> 'off',async grantWish(){throw Error('Browser social fixture must not invoke Genie');}}),testCredits:true,requireLoginToWish:false,
    markup:1,wishers:[],writesPerMinute:5000,readsPerMinute:5000,dailyLimit:100,ipDailyLimit:100,globalDailyLimit:100});
  async function call(p:string,body?:unknown,token?:string,method?:string){
    const r=await fetch(s.appOrigin+'/api/'+p,{method:method??(body===undefined?'GET':'POST'),headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await r.json();assert.ok(r.ok,p+' '+JSON.stringify(value));return value;
  }
  const owner=await call('guest',{name:'Community creator'}),friend=await call('guest',{name:'Phone player'});
  const token=owner.token,friendToken=friend.token;
  const world=await call('games',{title:'Relay expedition',template:'blank'},token);
  await call('games/'+world.id,{discovery:{genre:'adventure',modes:['coop'],style:'3d'}},token,'PATCH');
  await call('games/'+world.id+'/publish',{},token);
  const hidden=await call('games',{title:'Secret rehearsal',template:'blank'},token);
  await call('games/'+hidden.id,{unlisted:true},token,'PATCH');await call('games/'+hidden.id+'/publish',{},token);
  await call('games',{title:'Private draft fixture',template:'blank'},token);
  await call('social/profiles/me',{public:true,discoverable:true,achievements:false,allowContact:true},friendToken,'PUT');
  const errors:string[]=[];
  async function context(person:any,mobile=false){
    const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1100,height:760},isMobile:mobile,hasTouch:mobile,reducedMotion:'reduce'});
    await ctx.addInitScript(NO_POINTER_LOCK);
    await ctx.addInitScript(({origin,session})=>{if(location.origin===origin){localStorage.setItem('genie.session',JSON.stringify(session));localStorage.setItem('pump-engine.graphics-quality','low');}},{origin:s.appOrigin,session:{mode:'guest',token:person.token,user:person.user}});
    await ctx.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
    const page=await ctx.newPage();page.setDefaultTimeout(25_000);page.on('pageerror',e=>errors.push(e.message));return {ctx,page};
  }
  const desktop=await context(owner),phone=await context(friend,true),page=desktop.page,m=phone.page;
  const capture=async(p:typeof page,filename:string)=>{await p.evaluate(()=>{(document.activeElement as HTMLElement|null)?.blur();window.scrollTo(0,0);});return p.screenshot({path:path.join(shots,filename+'.png'),fullPage:true});};
  const nav=async(p:typeof page,name:string)=>{await p.getByRole('navigation',{name:'Community',exact:true}).getByRole('link',{name,exact:true}).click();};
  const say=(detail:string)=>console.info('[social browser]',detail);
  await page.goto(s.appOrigin+'/');
  await page.getByRole('link',{name:/Open community hub/}).click();
  await page.waitForURL('**/discover');await page.getByRole('heading',{name:'Relay expedition'}).waitFor();
  assert.equal(await page.getByText('Secret rehearsal',{exact:true}).count(),0);assert.equal(await page.getByText('Private draft fixture',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Playing now',exact:true}).click();
  await page.getByText('No public players in these games right now.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Browse all games',exact:true}).click();
  await page.getByLabel('Search public games').fill('nonmatching');
  await page.getByText('No games match these filters.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Clear filters',exact:true}).click();
  await page.getByRole('heading',{name:'Relay expedition'}).waitFor();await capture(page,'discovery-desktop');say('home → discovery, privacy and real empty-state filtering');
  await nav(page,'Players');await page.getByRole('heading',{name:'Profile privacy'}).waitFor();
  await page.getByText('Private profile',{exact:true}).waitFor();
  await page.getByRole('checkbox',{name:/Enable public profile/}).check();
  await page.getByRole('checkbox',{name:/Show in directory search/}).check();
  await page.getByRole('checkbox',{name:/Allow contact/}).check();
  await page.getByRole('button',{name:'Save privacy choices'}).click();
  await page.getByText('Public profile enabled',{exact:true}).waitFor();
  assert.equal((await call('social/profiles/me',undefined,token)).privacy.public,true);
  await page.getByLabel('Search by display name').fill('Phone player');
  await page.getByRole('button',{name:'Search',exact:true}).click();
  await page.getByRole('link',{name:/Phone player/}).first().click();
  await page.getByRole('heading',{name:'Player profile'}).waitFor();
  await page.getByRole('button',{name:'Request ally'}).click();
  // Shown in both places: on the opened profile, and in the list of allies and requests.
  const pending=(name:string)=>page.getByRole('region',{name,exact:true}).getByText('Request pending',{exact:true});
  await pending('Player profile').waitFor();await pending('Allies and requests').waitFor();
  assert.equal(await page.getByText('Request pending',{exact:true}).count(),2);
  assert.equal(await page.getByRole('button',{name:'Request ally'}).count(),0,'a second request cannot be sent');
  await capture(page,'players-desktop');say('opt-in profile and ally request');
  await nav(page,'Parties');await page.getByRole('button',{name:'Create party'}).click();
  await page.getByRole('heading',{name:'Your party'}).waitFor();
  await page.getByLabel('Invite by player ID').fill(friend.user.id);
  await page.getByRole('button',{name:'Send invitation'}).click();
  await m.goto(s.appOrigin+'/parties');
  await m.getByText('Community creator invited you',{exact:true}).waitFor();
  await m.getByRole('button',{name:'Accept',exact:true}).click();
  await m.getByRole('heading',{name:'Your party'}).waitFor();
  await page.getByText('Phone player',{exact:true}).waitFor({timeout:30_000});
  await page.getByLabel('Choose a published world').selectOption(world.id);
  await page.getByRole('button',{name:'Set new private destination'}).click();
  await page.getByRole('button',{name:'Follow party into game'}).waitFor();
  const party=await call('social/parties',undefined,token);assert.equal(party.party.destination.gameId,world.id);assert.equal(party.party.members.length,2);
  await m.getByRole('button',{name:'Follow party into game'}).waitFor();await capture(page,'parties-desktop');await capture(m,'parties-mobile');say('party created, mobile accepted, shared destination set');
  await nav(page,'Events');await page.getByRole('button',{name:'Join jam',exact:true}).click();
  await page.getByRole('button',{name:'Leave jam',exact:true}).waitFor();
  await page.getByLabel('Submit or replace an entry').selectOption(world.id);
  await page.getByRole('button',{name:'Submit game',exact:true}).click();
  await page.getByRole('button',{name:'Replace entry',exact:true}).waitFor();
  await page.locator('.event-host select').selectOption(world.id);
  await page.getByLabel('Event title').fill('Relay community meetup');
  await page.getByRole('button',{name:'Schedule public event'}).click();
  await page.getByRole('heading',{name:'Relay community meetup'}).waitFor();
  await nav(m,'Events');await m.getByRole('heading',{name:'Relay community meetup'}).waitFor();
  await m.getByRole('button',{name:'RSVP',exact:true}).click();await m.getByRole('button',{name:'Withdraw RSVP'}).waitFor();
  assert.equal((await call('social/events',undefined,friendToken)).sessions[0].joined,true);
  await capture(page,'events-desktop');await capture(m,'events-mobile');say('jam join/submission, event creation and mobile RSVP');
  await nav(m,'Live worlds');await m.getByRole('heading',{name:'Relay expedition'}).waitFor();
  await capture(m,'discovery-mobile');
  const overflow=await m.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);assert.equal(overflow,false,'mobile discovery must not overflow viewport');
  await nav(page,'Chat');
  await page.getByRole('button',{name:'Private messages',exact:true}).click();
  await page.getByLabel('Contact-enabled player code').fill(friend.user.id);
  await page.getByRole('button',{name:'Open conversation'}).click();
  const direct=page.getByRole('region',{name:'Private conversation'});
  await direct.getByRole('textbox').fill('Private relay coordination');
  await direct.getByRole('button',{name:'Send',exact:true}).click();
  await direct.getByText('Private relay coordination',{exact:true}).waitFor();
  assert.equal((await call('social/chat/private/'+owner.user.id,undefined,friendToken)).messages.some((r:any)=>r.text==='Private relay coordination'),true);
  await capture(page,'private-chat-desktop');say('private chat page sends to opted-in recipient');
  // Chat and creator feedback use a single actual Play surface. The rest of the
  // journey never loads game renderers, keeping browser QA bounded.
  await nav(page,'Live worlds');
  await page.getByRole('link',{name:/Play game|Join game/}).first().click();
  const feedback=page.getByRole('button',{name:'Feedback',exact:true}),more=page.getByRole('button',{name:'More',exact:true});
  await feedback.or(more).first().waitFor();if(!await feedback.isVisible())await more.click(); // a narrow toolbar keeps it under More
  await feedback.click();
  const board=page.getByRole('region',{name:'Creator and player community'});
  await board.getByLabel('Title',{exact:true}).fill('Release update');
  await board.getByLabel('Public update').fill('Relay expedition is ready for the community.');
  await board.getByRole('button',{name:'Post announcement'}).click();
  await board.getByRole('heading',{name:'Release update'}).waitFor();
  await board.getByLabel('Suggest an improvement').fill('Add a clearer waypoint.');
  await board.getByRole('button',{name:'Post feedback'}).click();
  await board.getByText('Add a clearer waypoint.',{exact:true}).waitFor();
  await board.getByRole('button',{name:/Vote, /}).click();await board.getByRole('button',{name:'Vote, 1 votes so far'}).waitFor();
  await board.getByLabel('Roadmap status').selectOption('planned');await board.locator('.cc-status[data-status=planned]').waitFor();
  await board.getByText('Release v1',{exact:true}).waitFor();
  await capture(page,'creator-feedback-desktop');say('public announcement, player feedback, vote, owner status and release visible in Play');
  await page.getByRole('complementary',{name:'Creator updates & feedback'}).getByRole('button',{name:'Close',exact:true}).click();
  const chatButton=page.getByRole('button',{name:'Chat',exact:true});
  if(!await chatButton.isVisible())await more.click();
  await chatButton.click();
  // Chat controls below are exercised against the real server; no interception.
  await page.getByRole('button',{name:'Open game chat',exact:true}).click();
  const chat=page.getByRole('region',{name:'Public game conversation'});
  await chat.getByRole('textbox').first().fill('Hello from the relay crew');
  await chat.getByRole('button',{name:/Send/}).first().click();
  await chat.getByText('Hello from the relay crew',{exact:true}).waitFor();
  await capture(page,'game-chat-desktop');say('game chat sent and rendered');
  assert.equal((await call('social/chat/game/'+world.id,undefined,token)).messages.some((r:any)=>r.text==='Hello from the relay crew'),true);
  assert.deepEqual(errors,[]);
  await desktop.ctx.close();await phone.ctx.close();say('all community pages passed, no pageerrors; screenshots '+shots);
});
