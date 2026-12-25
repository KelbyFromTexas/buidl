// Render the actual game frame, trigger a gameplay action, and sample its
// presentation from the next game update. No animation or WebGL stubs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {GAME,launch,serve,NO_POINTER_LOCK} from '../genie/test-game.ts';

test('Chromium game frame: a cue animates a visible mesh while reduced motion preserves the action without the movement', {timeout:90_000}, async t=>{
  let browser;try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
  t.after(()=>browser.close());
  const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  const code=`let actor, triggered=false;
export default {title:'Motion test',setup(w){
  w.controller.mode='none';w.controller.genie=false;w.controller.avatars=false;
  w.camera.position.set(0,0,4);w.camera.lookAt(0,0,0);
  const T=w.THREE; actor=w.motion.actor();w.add(actor.root);
  actor.visual.add(new T.Mesh(new T.OctahedronGeometry(.6),new T.MeshBasicMaterial({color:0xd9ab47})));
  w.me.data.samples={count:0,peak:0,score:0,base:actor.root.position.toArray()};
},update(w){const d=w.me.data.samples;
  if(w.input.pressed('KeyE')&&!triggered){triggered=true;d.score=1;actor.cue('collect');w.motion.camera('impact');}
  if(triggered){d.count++;d.peak=Math.max(d.peak,Math.abs(actor.visual.scale.y-1));}
}};`;
  for(const reduced of [false,true]){
    const page=await browser.newPage({viewport:{width:240,height:160},reducedMotion:reduced?'reduce':'no-preference'});
    try {
      const errors:string[]=[];
      page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(NO_POINTER_LOCK);
      await page.route('**/*',r=>serve(r,code,html,u=>errors.push(u)));
      await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
      await page.waitForFunction(()=> (window as any).__genie?.frames>=3);
      await page.keyboard.press('KeyE');
      await page.waitForFunction(()=> (window as any).__genie.world.me.data.samples.count>=20);
      const d=await page.evaluate(()=>{const s=(window as any).__genie;return {samples:s.world.me.data.samples,calls:s.calls,errors:s.errors, reduced:s.world.graphics.reducedMotion};});
      assert.equal(d.samples.score,1);assert.deepEqual(d.samples.base,[0,0,0]);assert.equal(d.reduced,reduced);assert.ok(d.calls>0);
      if(reduced)assert.equal(d.samples.peak,0);else assert.ok(d.samples.peak>.01);
      assert.deepEqual([...errors,...d.errors],[]);
    } finally {await page.close();}
  }
});
