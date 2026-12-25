import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createGameUI,createMenuPad} from '../engine/game-ui.js';

test('presentation UI starts empty; repeated HUD data is stable, bounded and independent of the game',()=>{
  const w={time:5,shared:{score:0}}, u=createGameUI(w);
  assert.deepEqual(u.read(),{theme:'expedition',menu:null,hud:null,notice:null});
  assert.equal(u.theme('noir'),'noir'); assert.equal(u.theme('misspelling'),'noir');
  const data={section:'Lap 1',objective:'Take the ridge line',stats:[{label:'Boost',value:35,max:30},{label:'Hits',value:0},{label:'Climb',value:'218 m'},{label:'ignored',value:9}]};
  u.hud(data);const revision=u.revision,read=u.read().hud!; assert.equal(read.stats.length,3);assert.equal(read.stats[0].meter,1);assert.equal(read.stats[1].value,'0');
  u.hud(data);assert.equal(u.revision,revision);assert.strictEqual(u.read().hud,read);
  data.stats[0]!.value=4;assert.equal(u.read().hud?.stats[0].value,'35');
  u.notice('checkpoint',100);assert.equal(u.read().notice?.until,13);w.time=13;u.expire();assert.equal(u.read().notice,null);
  u.hud(null);assert.equal(u.read().hud,null);assert.equal(w.shared.score,0);
});

test('menus require valid choices, clear held input, and select once before chaining menus',()=>{
  let released=0,seen='';const u=createGameUI({time:0,input:{releaseAll(){released++;}}});
  assert.equal(u.menu({title:'Empty',actions:[]}),false);assert.equal(released,0);
  const again={kind:'result',title:'Finished',actions:[{id:'retry',label:'Try again'}]};
  assert.equal(u.menu({title:'Start',actions:[{id:'go',label:'Race'},{id:'go',label:'Repeat'},{id:'',label:'Blank'}]},
    (id:string)=>{seen=id;assert.equal(u.open,false);u.menu(again);}),true);
  assert.equal(u.read().menu?.actions.length,1);assert.equal(u.select('bad'),false);
  assert.equal(u.select('go'),true);assert.equal(seen,'go');assert.equal(released,2);assert.equal(u.read().menu?.kind,'result');
  assert.equal(u.select('go'),false);assert.equal(u.select('retry'),true);assert.equal(u.open,false);
  u.clear();assert.equal(u.read().notice,null);
});


test('menu pad requires fresh d-pad/confirm presses and does not replay held confirm into gameplay',()=>{
  const poll=createMenuPad();let pos=0,count=0;const pad={buttons:Array.from({length:16},()=>({pressed:false}))};
  const tick=(open:boolean)=>poll(pad,open,(n:number)=>pos+=n,()=>count++);
  assert.equal(tick(false),false);pad.buttons[0]!.pressed=true;
  assert.equal(tick(true),true);tick(true);assert.equal(count,0);
  pad.buttons[0]!.pressed=false;pad.buttons[13]!.pressed=true;tick(true);tick(true);assert.equal(pos,1);
  pad.buttons[13]!.pressed=false;pad.buttons[0]!.pressed=true;tick(true);assert.equal(count,1);
  assert.equal(tick(false),true);pad.buttons[0]!.pressed=false;assert.equal(tick(false),false);
});

test('bounded presentation observations describe visible content, not HUD hidden behind a menu',()=>{
  const u=createGameUI({time:0});u.hud({section:'Mission',objective:'Follow the flare',stats:[{label:'Online',value:0,max:3}]});u.notice('Gate open');
  assert.equal(u.fields.get('ui:stat:0').text,'Online: 0');assert.equal(u.fields.get('ui:notice').text,'Gate open');
  u.menu({title:'Briefing',actions:[{id:'ok',label:'Accept'}]});assert.deepEqual([...u.fields.keys()],['ui:menu']);
  u.select('ok');assert.equal(u.fields.get('ui:objective').text,'Follow the flare');assert.equal(u.fields.has('ui:menu'),false);
  u.clear();assert.equal(u.fields.size,0);
});
