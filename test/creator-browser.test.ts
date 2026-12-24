import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';
import { openMenu } from './studio-menu.ts';
import { startServers } from '../server/app.ts';
import { NO_POINTER_LOCK } from '../genie/test-game.ts';
import type { Browser, Locator, Page } from 'playwright-core';

test('creator flows on actual web entrypoint: shared dashboard, scoped palette, deep links, and offline project creation', {timeout:180_000},async t=>{
  const root=path.resolve(import.meta.dirname,'..');
  if(!existsSync(path.join(root,'web','dist','index.html'))){t.skip('web app not built (npm run build)');return;}
  let browser:Browser;
  try{browser=await launchChrome({args:['--enable-unsafe-swiftshader','--mute-audio']});}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;t.skip('Chrome-compatible browser unavailable');return;}
  let dir:string|undefined, server:Awaited<ReturnType<typeof startServers>>|undefined;
  const old=process.env.DATA_DIR, templates=process.env.TEMPLATES_DIR;
  t.after(async()=>{try{await browser.close();}finally{try{await server?.close();}finally{if(old===undefined)delete process.env.DATA_DIR;else process.env.DATA_DIR=old;if(templates===undefined)delete process.env.TEMPLATES_DIR;else process.env.TEMPLATES_DIR=templates;if(dir)await rm(dir,{recursive:true,force:true});}}});
  dir=await mkdtemp(path.join(tmpdir(),'creator-ui-'));process.env.DATA_DIR=dir;delete process.env.TEMPLATES_DIR;
  let mode:'off'|'api'='off',calls=0,finishBuild:()=>void=()=>{};
  t.after(()=>finishBuild());
  const s=server=await startServers({port:0,gamePort:0,host:'127.0.0.1',privyAppId:'',privyKey:'',live:null,wishers:[],testCredits:true,gamesRepo:null,proxySecret:'',trustProxy:false,chain:{networks:[],sponsor:false},maker:{meshyKey:'',tripoKey:'',elevenKey:'',blender:null},loadGenie:async()=>({genieMode:()=>mode,async grantWish(o){assert.equal(mode,'api');assert.equal(o.requiredGameplay,true);calls++;o.onEvent({type:'status',text:'Fixture building…'});await new Promise<void>(resolve=>{finishBuild=resolve;});return {code:o.code+'\n// test-only generated version',summary:'Fixture build complete'};}})});
  async function call(route:string, method='GET',body?:unknown,token?:string){const res=await fetch(s.appOrigin+'/api/'+route,{method,headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const json=await res.json();assert.ok(res.ok,JSON.stringify(json));return json;}
  const owner=await call('guest','POST',{name:'Creator Owner'}), friend=await call('guest','POST',{name:'Creator Friend'});
  const own=await call('games','POST',{title:'Owned fixture',template:'blank'},owner.token);
  const shared=await call('games','POST',{title:'Shared fixture',template:'blank'},friend.token);
  const invitation=await call(`games/${shared.id}/builders/invite`,'POST',{},friend.token);
  await call(`games/${shared.id}/builders`,'POST',{invite:invitation.invite},owner.token);
  const hidden=await call('games','POST',{title:'Hidden fixture',template:'blank'},friend.token);
  await call(`games/${hidden.id}`,'PATCH',{unlisted:true},friend.token);await call(`games/${hidden.id}/publish`,'POST',{},friend.token);
  await call(`games/${own.id}`,'PATCH',{discovery:{genre:'racing',modes:['coop'],style:'3d'}},owner.token);
  await call(`games/${hidden.id}`,'PATCH',{discovery:{genre:'racing',modes:['coop'],style:'3d'}},friend.token);
  const forbidden=await fetch(s.appOrigin+`/api/games/${shared.id}`,{method:'PATCH',headers:{Authorization:`Bearer ${owner.token}`,'content-type':'application/json'},body:JSON.stringify({discovery:{genre:'racing'}})});assert.equal(forbidden.status,403);
  const invalid=await fetch(s.appOrigin+`/api/games/${own.id}`,{method:'PATCH',headers:{Authorization:`Bearer ${owner.token}`,'content-type':'application/json'},body:JSON.stringify({discovery:{modes:['fake']}})});assert.equal(invalid.status,400);
  await call(`games/${own.id}/publish`,'POST',{},owner.token);
  const context=await browser.newContext({viewport:{width:1200,height:820}});await context.addInitScript(NO_POINTER_LOCK);
  await context.addInitScript(({origin,session})=>{if(location.origin===origin) localStorage.setItem('genie.session',JSON.stringify(session));},{origin:s.appOrigin,session:{mode:'guest',token:owner.token,user:owner.user}});
  await context.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const artifacts=process.env.BUIDL_FIRST_RUN_ARTIFACT_DIR;
  if(artifacts)await mkdir(artifacts,{recursive:true});
  const shot=async(p:Page,name:string)=>{if(artifacts)await p.screenshot({path:path.join(artifacts,name+'.png'),fullPage:true});};
  const errors:string[]=[];
  // Both wholly on the first screen, without scrolling.
  const onFirstScreen=async(p:Page,label:string)=>{
    await p.evaluate(()=>scrollTo(0,0));
    const {width,height}=p.viewportSize()!;
    for(const target of [p.getByLabel('Describe your game'),p.locator('.sitewide-launch-submit button.primary')]) {
      const box=await target.boundingBox();
      assert.ok(box&&box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height,`${label}: not on the first screen ${JSON.stringify(box)} of ${width}x${height}`);
    }
  };
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));const creations:string[]=[];const wishes:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/games')creations.push(r.postDataJSON().template);});page.on('request',r=>{if(r.method()==='POST'&&/\/wish$/.test(new URL(r.url()).pathname))wishes.push(r.url());});
  await page.goto(s.appOrigin+'/games');await page.getByRole('heading',{name:'Projects',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Owned fixture',exact:true}).waitFor();await page.getByRole('heading',{name:'Shared fixture',exact:true}).waitFor();
  await page.getByLabel('Project access').selectOption('shared');await page.getByRole('heading',{name:'Owned fixture',exact:true}).waitFor({state:'hidden'});
  await page.reload();await page.getByRole('heading',{name:'Shared fixture',exact:true}).waitFor();assert.equal(await page.getByLabel('Project access').inputValue(),'shared');
  await page.getByRole('button',{name:'Find anything'}).click();await page.getByRole('dialog',{name:'Command palette'}).waitFor();await page.getByRole('combobox',{name:'Find a game or go to a page'}).fill('Shared fixture');await page.getByRole('option',{name:/Shared fixture.*Shared project/}).waitFor();await page.keyboard.press('Escape');
  await page.goto(s.appOrigin+'/?q=fixture&origin=original');await page.getByRole('link',{name:/Owned fixture/}).first().waitFor();assert.equal(await page.getByRole('link',{name:/Hidden fixture/}).count(),0);assert.equal(await page.getByLabel('Game origin').inputValue(),'original');
  await page.getByLabel('Genre').selectOption('racing');await page.getByLabel('Game mode').selectOption('coop');await page.getByLabel('Presentation style').selectOption('3d');await page.waitForURL(/genre=racing/);await page.locator('#worlds').getByRole('link',{name:/Owned fixture/}).waitFor();assert.equal(await page.locator('#worlds').getByRole('link',{name:/Hidden fixture/}).count(),0);
  const selected=await call('games?genre=racing&mode=coop&style=3d');assert.deepEqual(selected.map((g:{id:string})=>g.id),[own.id]);
  await page.goto(s.appOrigin+'/create?template=colossus');await page.getByText('The genie is not available right now. You can start in the open field and build by hand.').waitFor();
  assert.equal(await page.getByRole('radio',{name:/Build by hand/}).isChecked(),true);assert.equal(await page.getByLabel('Starting world',{exact:true}).count(),0);
  await page.locator('.sitewide-launch-submit button.primary:not([disabled])').waitFor();
  assert.equal(await page.getByRole('button',{name:'Create world',exact:true}).isEnabled(),true);
  await shot(page,'desktop-create');
  await page.getByRole('button',{name:'Save an idea for later'}).click();
  await page.getByLabel('Describe your game').fill('Keep this unsent idea');await page.reload();assert.equal(await page.getByLabel('Describe your game').inputValue(),'Keep this unsent idea');
  await page.getByRole('radio',{name:/Build by hand/}).check();await page.getByLabel('Game name').fill('Offline launch fixture');await page.getByRole('button',{name:'Create world',exact:true}).click();await page.waitForURL(/\/g\/[a-z0-9]{10}$/);await page.getByText('Offline launch fixture',{exact:true}).first().waitFor();assert.deepEqual(wishes,[]);assert.deepEqual(creations,['open-world']);
  assert.equal(await page.getByLabel('Your wish').inputValue(),'Keep this unsent idea');
  await openMenu(page);const guide=page.getByRole('region',{name:'Studio quick start'});await guide.getByRole('button',{name:'Show guide'}).waitFor();
  // The heading: the count and the button on one line each, what comes next under the title.
  const heading=async(label:string)=>{
    const m=await guide.evaluate(el=>{
      const lines=(e:Element)=>{const r=document.createRange();r.selectNodeContents(e);return new Set([...r.getClientRects()].map(x=>Math.round(x.top))).size;};
      const q=(s:string)=>el.querySelector(s)!;const box=(s:string)=>q(s).getBoundingClientRect();
      return {count:lines(q('.onboarding-heading small')),button:lines(q('.onboarding-heading button')),next:box('.onboarding-next').top-box('.onboarding-heading small').bottom,out:el.scrollWidth-el.clientWidth};
    });
    assert.ok(m.count===1&&m.button===1&&m.next>=-1&&m.out<=0,`${label}: ${JSON.stringify(m)}`);
  };
  const menu=page.locator('#studio-menu');
  assert.equal((await menu.boundingBox())!.width,380);await heading('380 px menu');await shot(page,'desktop-quick-start');
  await menu.evaluate((el:HTMLElement)=>{el.style.width='300px';});await heading('300 px menu');await menu.evaluate((el:HTMLElement)=>{el.style.width='';});
  // The game modes stand clear of their border.
  await menu.getByRole('button',{name:'Details',exact:true}).click();
  const modeBox=page.locator('form.creator-metadata fieldset');await modeBox.waitFor();
  const inset=async(label:string)=>{
    const m=await modeBox.evaluate(el=>{const f=el.getBoundingClientRect();return [el.querySelector('legend')!,...el.querySelectorAll('label')].map(c=>{const r=c.getBoundingClientRect();return [r.left-f.left-el.clientLeft,f.right-r.right-el.clientLeft];});});
    assert.ok(m.length>1&&m.every(([left,right])=>left!>=8&&right!>=8),`${label}: ${JSON.stringify(m)}`);
    const title=await page.locator('form.creator-metadata').evaluate(el=>el.querySelector('h3')!.getBoundingClientRect().left-el.getBoundingClientRect().left-el.clientLeft);
    assert.ok(title>=8,`${label}: heading ${title}px from its border`);
  };
  await modeBox.scrollIntoViewIfNeeded();await inset('side panel');await shot(page,'desktop-details');
  const side=page.locator('.creator-inspector');
  await side.evaluate((el:HTMLElement)=>{el.style.width='300px';});await inset('300 px panel');await side.evaluate((el:HTMLElement)=>{el.style.width='';});
  await page.setViewportSize({width:390,height:844});await inset('390 px screen');await modeBox.scrollIntoViewIfNeeded();await shot(page,'phone-details');
  await openMenu(page);await heading('390 px screen');await shot(page,'phone-quick-start');
  await page.keyboard.press('Escape');await page.setViewportSize({width:1200,height:820});
  await openMenu(page);await guide.getByRole('button',{name:'Show guide'}).click();await guide.getByText('1. Open the playable preview',{exact:false}).waitFor();await guide.getByRole('button',{name:'Hide guide'}).click();
  await page.goto(s.appOrigin+'/games');await page.getByRole('link',{name:'Resume project'}).waitFor();assert.match(await page.locator('.project-continue').innerText(),/Offline launch fixture/);
  await page.goto(s.appOrigin+'/create');assert.equal(await page.getByLabel('Describe your game').inputValue(),'Keep this unsent idea');
  // Phone, new visitor: reach a playable starter without entering an AI prompt.
  const phone = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  await phone.addInitScript(NO_POINTER_LOCK);
  await phone.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const mobile = await phone.newPage();mobile.on('pageerror',e=>errors.push(e.message));
  const mobileWishes:string[]=[];mobile.on('request',r=>{if(r.method()==='POST'&&/\/wish$/.test(new URL(r.url()).pathname))mobileWishes.push(r.url());});
  await mobile.goto(s.appOrigin);await mobile.getByRole('link',{name:/Open field/}).first().click();
  await mobile.locator('.sitewide-launch-submit button.primary:not([disabled])').waitFor();
  assert.deepEqual(await mobile.locator('.sitewide-launch-submit button:not([disabled])').allInnerTexts(),['Create world','Plan a build (no AI)'],'both ways to start are ready');
  assert.equal(await mobile.getByRole('radio',{name:/Build by hand/}).isChecked(),true);
  assert.equal(await mobile.getByRole('button',{name:'Create world',exact:true}).isEnabled(),true);
  assert.ok(await mobile.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'phone should not overflow');
  const quickStart=mobile.getByRole('button',{name:'Create & play now'});
  const quickBox=await quickStart.boundingBox();assert.ok(quickBox&&quickBox.y+quickBox.height<=844,'playable starter CTA should be in the first phone viewport');
  await shot(mobile,'phone-create');
  await mobile.getByLabel('Game name').fill('Mobile first project');
  await mobile.getByRole('button',{name:'Save an idea for later'}).click();
  await mobile.getByLabel('Describe your game').fill('Mobile unsent idea');
  assert.equal(await mobile.getByLabel('Game name').inputValue(),'Mobile first project');
  assert.equal(await mobile.getByLabel('Describe your game').inputValue(),'Mobile unsent idea');
  await mobile.getByRole('button',{name:'Create world',exact:true}).click();
  // nobody is asked to sign in: a guest account is made on the way
  await mobile.waitForURL(/\/g\/[a-z0-9]{10}$/);
  await mobile.getByText('Mobile first project',{exact:true}).first().waitFor();
  assert.equal(await mobile.getByLabel('Your wish').inputValue(),'Mobile unsent idea');
  await mobile.locator('.studio-preview-status.is-ready').waitFor({timeout:45000});
  await shot(mobile,'phone-first-play');
  assert.deepEqual(mobileWishes,[]);
  assert.equal(calls,0);
  const mobileGame=mobile.url().split('/').pop()!;
  const mobileToken=await mobile.evaluate(()=>JSON.parse(localStorage.getItem('genie.session')??'{}').token);
  const privateGame=await call('games/'+mobileGame,'GET',undefined,mobileToken);
  assert.equal(privateGame.live,null);assert.equal(privateGame.draft,1);
  await phone.close();

  // Explicit AI submission uses the tracked run journal; reloading does not kill the first build.
  // The server uses a local fake provider, not the actual configured account.
  mode='api';
  await page.goto(s.appOrigin+'/create?mode=prompt');
  await page.getByLabel('Describe your game').waitFor();
  await page.getByLabel('Describe your game').fill('');
  await page.getByRole('button',{name:/Co-op colossus/}).click();
  assert.match(await page.getByLabel('Describe your game').inputValue(),/weak point/);
  assert.equal(await page.getByLabel('Starting world',{exact:true}).count(),0);
  assert.deepEqual(wishes,[]);
  await page.getByLabel('Game name').fill('Generated fixture');
  const wishRequest = page.waitForRequest(r=>r.method()==='POST'&&/\/wish$/.test(new URL(r.url()).pathname));
  await page.getByRole('button',{name:'Generate game',exact:true}).click();
  const request = await wishRequest;
  const body=request.postDataJSON();
  assert.equal(body.base,1);assert.equal(body.review,false);assert.equal(body.intent,'new-game');assert.match(body.runId,/^[0-9a-f-]{36}$/i);
  await page.waitForURL(/\/g\/[a-z0-9]{10}$/);
  const generated=page.url().split('/').pop()!;
  for(let n=0;n<200&&calls===0;n++)await new Promise(r=>setTimeout(r,20));
  assert.equal(calls,1);
  await page.reload();
  finishBuild();
  let receipt:any;
  for(let n=0;n<200;n++){const rs=await call('games/'+generated+'/runs','GET',undefined,owner.token);receipt=rs.find((r:any)=>r.id===body.runId);if(receipt?.status==='done')break;await new Promise(r=>setTimeout(r,25));}
  assert.equal(receipt?.status,'done');assert.equal(receipt?.version,2);
  assert.equal((await call('games/'+generated,'GET',undefined,owner.token)).live,null);
  assert.equal(calls,1);assert.equal(wishes.length,1);
  assert.equal((await call('games/'+generated,'GET',undefined,owner.token)).title,'Generated fixture','a typed name is kept');
  await page.locator('.studio-preview-status.is-ready').waitFor({timeout:45000});
  await (await openMenu(page)).getByText('Draft v2 ·',{exact:false}).waitFor();await page.keyboard.press('Escape');
  await shot(page,'desktop-generated');

  // Free wishes from the pool: the page says what is needed before anything is made, and keeps the idea.
  const pooled=await browser.newContext({viewport:{width:390,height:844}});await pooled.addInitScript(NO_POINTER_LOCK);
  await pooled.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  let linked=false;
  await pooled.route('**/api/config',async route=>{const res=await route.fetch();await route.fulfill({json:{...await res.json(),privyAppId:'stub-app'}});});
  await pooled.route('**/api/pool',route=>route.fulfill({json:{all:false,open:true,left:'2',filled:'3',used:'1',wishes:1,day:'0.5',mine:route.request().headers().authorization?'0':null,coin:null,wallet:null}}));
  await pooled.route('**/api/email',route=>route.fulfill({json:{linked}}));
  const visitor=await pooled.newPage();visitor.on('pageerror',e=>errors.push(e.message));visitor.on('dialog',d=>void d.accept());
  const made:string[]=[];visitor.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/games')made.push(r.url());});
  const idea=()=>visitor.getByLabel('Describe your game').inputValue();
  await visitor.goto(s.appOrigin+'/create?mode=prompt');
  await visitor.getByText('To let Genie build it, sign in with an email or a wallet.',{exact:false}).waitFor();
  await visitor.getByLabel('Describe your game').fill('A lighthouse in a storm');await visitor.getByLabel('Game name').fill('Kept idea');
  await visitor.getByRole('button',{name:'Sign in and generate'}).click();await visitor.getByLabel('Your name').waitFor();await visitor.keyboard.press('Escape');
  assert.equal(await idea(),'A lighthouse in a storm');
  await visitor.getByRole('button',{name:'Sign in and generate'}).click();
  await visitor.getByLabel('Your name').fill('Just a guest');await visitor.getByRole('button',{name:'Play as guest'}).click();
  await visitor.getByText('You are signed in as a guest. Add an email to make free wishes.',{exact:false}).waitFor();
  await visitor.waitForFunction(()=>document.activeElement?.id==='wish-access-line');
  const generate=visitor.getByRole('button',{name:'Generate game',exact:true});
  assert.equal(await generate.isDisabled(),true);assert.equal(await generate.getAttribute('aria-describedby'),'wish-access-line');
  await visitor.getByRole('button',{name:'Add an email'}).waitFor();
  assert.ok(await visitor.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),'phone should not overflow');
  await shot(visitor,'phone-needs-email');
  await onFirstScreen(visitor,'phone, guest without email');
  await visitor.setViewportSize({width:1366,height:680});
  await onFirstScreen(visitor,'laptop, guest without email');
  await visitor.setViewportSize({width:390,height:844});
  await visitor.reload();await visitor.getByText('You are signed in as a guest.',{exact:false}).waitFor();
  assert.equal(await idea(),'A lighthouse in a storm');assert.equal(await visitor.getByLabel('Game name').inputValue(),'Kept idea');
  await visitor.getByRole('button',{name:'Sign out'}).click();
  await visitor.getByRole('button',{name:'Sign in and generate'}).waitFor();
  assert.equal(await idea(),'A lighthouse in a storm','the idea survives leaving the guest account');
  assert.deepEqual(made,[],'no stray project');
  await visitor.getByRole('button',{name:'Start in the open field instead'}).click();
  await visitor.getByRole('button',{name:'Create world',exact:true}).click();
  // building by hand asks nobody to sign in
  await visitor.waitForURL(/\/g\/[a-z0-9]{10}$/);assert.equal(await visitor.getByLabel('Your wish').inputValue(),'A lighthouse in a storm');
  assert.deepEqual(await visitor.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.includes('signed-out'))),[],'no old copy of the idea is left once it has a project');
  // With an email on the account there is no extra step.
  linked=true;made.length=0;
  await visitor.goto(s.appOrigin+'/create?mode=prompt');await visitor.getByLabel('Describe your game').fill('A second lighthouse');
  await visitor.getByLabel('Game name').fill('');
  await visitor.getByText('Left blank, it will be called "Second lighthouse". You can change it later.').waitFor();
  assert.equal(await visitor.getByLabel('Game name').getAttribute('placeholder'),'Second lighthouse');
  await visitor.getByText('Free wishes: $2.00 left.',{exact:false}).waitFor();
  assert.equal(await visitor.getByText('to make free wishes',{exact:false}).count(),0);
  const sent=visitor.waitForRequest(r=>r.method()==='POST'&&/\/wish$/.test(new URL(r.url()).pathname));
  await generate.click();await sent;await visitor.waitForURL(/\/g\/[a-z0-9]{10}$/);assert.equal(made.length,1);
  const named=await visitor.evaluate(()=>JSON.parse(localStorage.getItem('genie.session')??'{}').token);
  assert.equal((await call('games/'+visitor.url().split('/').pop(),'GET',undefined,named)).title,'Second lighthouse','a blank name is taken from the idea');
  for(let n=0;n<200&&calls<2;n++)await new Promise(r=>setTimeout(r,20));
  finishBuild();await pooled.close();

  // A first arrival with an idea: it and its button are on the first screen, and the welcome card covers none of it.
  for(const [label,width,height] of [['laptop',1366,680],['phone',390,844]] as const) {
    const fresh=await browser.newContext({viewport:{width,height},isMobile:width<500,hasTouch:width<500,reducedMotion:'reduce'});await fresh.addInitScript(NO_POINTER_LOCK);
    await fresh.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
    // the tallest signed-out page: free wishes need an account
    await fresh.route('**/api/pool',route=>route.fulfill({json:{all:false,open:true,left:'2',filled:'3',used:'1',wishes:1,day:'0.5',mine:null,coin:null,wallet:null}}));
    const first=await fresh.newPage();first.on('pageerror',e=>errors.push(e.message));
    const card=first.locator('.tour-welcome');
    const genie=first.getByRole('button',{name:'Need a hand?'});
    // whichever of the two the greeting is: the open card, or the round button
    const clear=async(targets:Locator[])=>{
      await first.evaluate(()=>scrollTo(0,0));await first.waitForTimeout(700); // it looks again as the page settles
      const c=(await card.or(genie).boundingBox())!;
      for(const target of targets) {
        assert.ok(await target.count(),`${label}: ${target} is missing`);
        for(const one of await target.all()) {
          const r=(await one.boundingBox())!;
          assert.ok(r.x+r.width<=c.x||r.x>=c.x+c.width||r.y+r.height<=c.y||r.y>=c.y+c.height,`${label}: the greeting covers ${one} ${JSON.stringify({r,c})}`);
        }
      }
    };
    await first.goto(s.appOrigin+'/#site');
    const hero=first.locator('.landing-hero');
    await clear([hero.getByRole('textbox'),hero.locator('.landing-hero-actions .button'),hero.getByRole('group',{name:'Example ideas'}).getByRole('button')]);
    await hero.getByRole('textbox').fill('Create a game where frogs light lanterns on a pond. They hop.');
    await hero.getByRole('button',{name:/^Make my game/}).click();
    await first.getByRole('button',{name:'Sign in and generate'}).waitFor();
    await onFirstScreen(first,label);
    await clear([first.getByLabel('Describe your game'),first.getByRole('button',{name:'Sign in and generate'})]);
    await first.getByText('Left blank, it will be called "Frogs light lanterns on a pond".',{exact:false}).waitFor();
    assert.ok(await first.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),`${label}: should not overflow`);
    await shot(first,label+'-arrival');
    // the other ways keep their quick button in view
    for(const way of [/Build by hand/]) {
      await first.getByRole('radio',{name:way}).check();
      await first.evaluate(()=>scrollTo(0,0));
      const box=await first.getByRole('button',{name:'Create & play now'}).boundingBox();
      assert.ok(box&&box.y+box.height<=height,`${label}: quick start below the first screen`);
    }
    await genie.click();await card.getByRole('button',{name:'No thanks'}).click();await card.waitFor({state:'detached'});
    assert.equal(await genie.count(),0,'no thanks leaves neither card nor button');
    await fresh.close();
  }

  // The greeting on lower windows is a round button; where there is room it is the card, and neither covers anything.
  const small=await browser.newContext({viewport:{width:1366,height:650},reducedMotion:'reduce'});await small.addInitScript(NO_POINTER_LOCK);
  await small.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const low=await small.newPage();low.on('pageerror',e=>errors.push(e.message));
  const card=low.locator('.tour-welcome'), genie=low.getByRole('button',{name:'Need a hand?'});
  const pages=[
    ['/',[low.getByRole('button',{name:'Copy contract address'}),low.locator('.landing-hero textarea'),low.locator('.landing-hero-actions .button')]],
    ['/create',[low.locator('.sitewide-world-preview'),low.locator('.sitewide-launch-submit button.primary')]],
  ] as const;
  const uncovered=async(it:Locator,targets:readonly Locator[],label:string)=>{
    await low.evaluate(()=>scrollTo(0,0));await low.waitForTimeout(700);
    const c=(await it.boundingBox())!;
    for(const target of targets) for(const one of await target.all()) {
      const r=(await one.boundingBox())!;
      assert.ok(r.x+r.width<=c.x||r.x>=c.x+c.width||r.y+r.height<=c.y||r.y>=c.y+c.height,`${label}: covers ${one} ${JSON.stringify({r,c})}`);
    }
  };
  for(const [width,height] of [[1366,650],[1280,600],[1024,700]] as const) for(const [route,targets] of pages) {
    const label=`${route} at ${width}x${height}`;
    await low.setViewportSize({width,height});await low.goto(s.appOrigin+route);
    for(const target of targets) await target.first().waitFor();
    await genie.waitFor();assert.equal(await card.count(),0,`${label}: starts closed`);
    const size=(await genie.boundingBox())!;assert.deepEqual([size.width,size.height],[48,48]);
    await uncovered(genie,targets,label);
    await genie.click();await card.waitFor();
    await low.keyboard.press('Escape');await card.waitFor({state:'detached'});
    assert.ok(await genie.evaluate(el=>el===document.activeElement),`${label}: focus returns`);
    await low.keyboard.press('Enter');await card.getByRole('button',{name:'Close'}).click();await card.waitFor({state:'detached'});
    assert.ok(await genie.evaluate(el=>el===document.activeElement),`${label}: focus returns from the close button`);
  }
  // Tall, but the card would sit on the preview: still the button. With room to spare: the card.
  for(const [width,height,open] of [[1280,800,false],[1920,1080,true]] as const) for(const [route,targets] of pages) {
    const label=`${route} at ${width}x${height}`;
    await low.setViewportSize({width,height});await low.goto(s.appOrigin+route);
    for(const target of targets) await target.first().waitFor();
    await (open?card:genie).waitFor();
    await uncovered(open?card:genie,targets,label);
  }
  // it follows the window, but a card opened by hand stays open
  await low.setViewportSize({width:1920,height:600});await genie.waitFor();
  await low.setViewportSize({width:1920,height:1080});await card.waitFor();
  await low.setViewportSize({width:1366,height:650});await genie.click();
  await low.setViewportSize({width:1280,height:600});await low.waitForTimeout(700);assert.equal(await card.count(),1);
  await small.close();
  assert.deepEqual(errors,[]);
});
