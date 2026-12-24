import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GAME, serve, launch } from '../genie/test-game.ts';

test('real WebGL draws fewer decorative things with large-world interest, while retaining their absolute state',{timeout:60000},async t=>{
  let browser;
  try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome unavailable');}
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:220,height:140},reducedMotion:'reduce'});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
  const fixture=`import * as T from 'three';
export default {
  title:'Large world interest evidence',
  setup(w) {
    w.controller.mode='none';w.controller.genie=false;w.graphics.configure({quality:'low'});
    w.me.pos.set(-25440,0,25000);w.camera.position.set(-25440,3,25000);
    w.camera.lookAt(-25440,3,24500);
    const mat=new T.MeshBasicMaterial({color:0x7899bc});
    for(const [id,x,z,size] of [['near',-25443,24980,2],['far',-25430,24650,16]]) {
      w.thing(id,{interest:'decorative',make:()=>new T.Mesh(new T.BoxGeometry(size,size,size),mat),state:{x,y:3,z,points:17}});
    }
  }
};`;
  await page.route('**/*',r=>serve(r,fixture,html,u=>errors.push(u)));
  await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
  await page.waitForFunction(()=>(window as any).__genie?.ready,undefined,{timeout:35000});
  const read=()=>page.evaluate(()=>{
    const s=(window as any).__genie,w=s.world;
    return {calls:s.calls,frames:s.frames,near:w.things.get('near').object.visible,far:w.things.get('far').object.visible,
      nearState:w.things.get('near').state,farState:w.things.get('far').state,errors:s.errors};
  });
  const before=await read();assert.equal(before.near,true);assert.equal(before.far,true);assert.ok(before.calls>=2);
  await page.evaluate(()=>(window as any).__genie.world.interest.configure({enabled:true,thingDistance:250}));
  await page.waitForFunction(f=>(window as any).__genie.frames>f+3,before.frames);
  const after=await read();
  assert.equal(after.near,true);assert.equal(after.far,false);assert.ok(after.calls<before.calls);
  assert.deepEqual(after.nearState,before.nearState);assert.deepEqual(after.farState,before.farState);
  assert.deepEqual([...before.errors,...after.errors,...errors],[]);
  t.diagnostic(JSON.stringify({before,after}));
});
