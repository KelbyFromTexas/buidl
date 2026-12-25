// Same secured engine frame, real generated-game entry and keyboard/touch routes as Play.
// Set PUMP_UI_SHOTS to a writable directory to retain the title and HUD references.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir,readFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME, launch, serve } from '../genie/test-game.ts';

const fixture=`export default { setup(w){
  w.kit.sky({top:0x142c3b, bottom:0xe2c89b}); w.controller.mode='none'; w.controller.genie=false;
  w.ui.theme('circuit');
  const arm=(id)=>{w.me.data.choice=id;w.ui.hud({section:'Night circuit',objective:'Clear the beacon gate',stats:[{label:'Boost',value:63,max:100},{label:'Lap',value:'1 / 3'}]});w.ui.notice('Gate online');};
  w.ui.menu({kind:'title',eyebrow:'Chicane series / 04',title:'Midnight Relay',description:'One clean line through the salt flats.',actions:[{id:'launch',label:'Drive',hint:'Enter the night run'},{id:'practice',label:'Time trial'}]},arm);
},update(w){if(w.input.pressed('KeyW'))w.me.data.moved=(w.me.data.moved||0)+1;}};`;

test('game frame: decorated menu supports keyboard and touch, then releases controls to gameplay', {timeout:150000},async t=>{
  let b;try{b=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chromium not available');}
  t.after(()=>b.close());const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  for(const mobile of [false,true]){
    const p=await b.newPage({viewport:mobile?{width:320,height:640}:{width:720,height:400},hasTouch:mobile,isMobile:mobile,reducedMotion:mobile?'reduce':'no-preference'});
    const errors:string[]=[];p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    await p.route('**/*',r=>serve(r,fixture,html,v=>errors.push(v)));
    await p.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
    const dlg=p.getByRole('dialog',{name:'Midnight Relay'}),start=dlg.getByRole('button',{name:/Drive/}),trial=dlg.getByRole('button',{name:'Time trial'});
    await dlg.waitFor({timeout:45000});await p.waitForFunction(()=>Boolean((window as any).__genie?.ready),undefined,{timeout:45000});
    assert.equal(await p.evaluate(()=>document.activeElement?.getAttribute('data-id')),'launch');
    const bounds=await start.boundingBox();assert.ok(bounds&&bounds.height>=44&&bounds.x>=0&&bounds.x+bounds.width<=(mobile?320:720));
    if(mobile)assert.equal(await dlg.evaluate(el=>getComputedStyle(el).animationName),'none');
    const shots=process.env.PUMP_UI_SHOTS;
    if(shots){await mkdir(shots,{recursive:true});await p.screenshot({path:path.join(shots,mobile?'game-menu-touch.png':'game-menu-desktop.png')});}
    await p.keyboard.press('w');
    assert.ok(!await p.evaluate(()=>(window as any).__genie.world.me.data.moved));
    if(mobile){await start.tap();}else{
      await p.keyboard.press('ArrowDown');assert.equal(await trial.evaluate(el=>document.activeElement===el),true);
      await p.keyboard.press('Enter');
    }
    const status=p.getByRole('region',{name:'Game status'});await status.waitFor();
    assert.equal(await dlg.count(),0);assert.ok((await status.textContent())?.includes('Clear the beacon gate'));assert.equal(await p.evaluate(()=>(window as any).__genie.world.me.data.choice),mobile?'launch':'practice');
    if(shots)await p.screenshot({path:path.join(shots,mobile?'game-hud-touch.png':'game-hud-desktop.png')});
    await p.keyboard.down('w');await p.waitForFunction(()=>(window as any).__genie.world.me.data.moved>0);await p.keyboard.up('w');
    await p.evaluate(()=>{const w=(window as any).__genie.world;w.ui.theme('noir');w.ui.menu({kind:'result',title:'<script>example</script>',actions:[{id:'r',label:'Retry'}]});});
    await p.getByRole('dialog',{name:'<script>example</script>'}).waitFor();
    assert.equal(await p.locator('.pe-game-ui script').count(),0);
    assert.deepEqual(errors,[]);await p.close();
  }
});
