import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runApiWish } from '../genie/api.ts';
import { launchChrome } from '../genie/browser.ts';
import { testGame } from '../genie/test-game.ts';
import type { WishInput } from '../genie/types.ts';

test('built-in professional profile tools run against the actual local game runtime, with no live model', { timeout: 180_000 }, async t => {
  try { const browser=await launchChrome();await browser.close(); }
  catch (err) { if(process.env.GENIE_CHROME_PATH)throw err;return t.skip('Chrome-compatible browser unavailable'); }
  const original=`import * as THREE from 'three';
export default { title: 'Tiny arena', setup(world) {
  world.ground(() => 0); world.sky(0x223344,0x99aabb);
  world.scene.add(new THREE.HemisphereLight(0xffffff,0x444444,1.5));
  const floor=new THREE.Mesh(new THREE.BoxGeometry(25,.2,25),new THREE.MeshLambertMaterial({color:0x557799}));
  floor.position.y=-.1; world.add(floor); world.controller.mode='top';
}, update(world) { world.hud.text('objective','Stay on the arena','top-left'); } };`;
  const code=original.replace("title: 'Tiny arena'", "title: 'Professional test arena'");
  assert.notEqual(code,original);
  // Model behavior is prerecorded, not an inference-quality claim. Tool execution is real.
  const tool=(name:string,input:object={})=>({ type:'tool_use',id:`${name}-${JSON.stringify(input)}`,name,input });
  const turns=[{stop_reason:'tool_use',content:[tool('read_engine_technique',{mode:'guide',id:'adaptive-render-quality',section:'mechanism'}),tool('write_game',{code}),tool('test_game',{profile:'compact'}),tool('test_game',{profile:'extended',seed:19})]}, {stop_reason:'end_turn',content:[{type:'text',text:'The arena is updated.'}]}];
  const requests:any[]=[];
  const client={messages:{stream(params:any){requests.push(structuredClone(params));const callbacks:Record<string,(x:any)=>void>={};return {on(n:string,fn:(x:any)=>void){callbacks[n]=fn;},async finalMessage(){const r=turns.shift();if(!r)throw Error('Unexpected model request after test result: '+ JSON.stringify(params.messages.at(-1)).slice(0,1500));for(const item of r.content){if(item.type==='tool_use')callbacks.streamEvent?.({type:'content_block_start',content_block:item});callbacks.contentBlock?.(item);}return r;}};}}} as any;
  const result=await runApiWish({gameId:'profskills',code:original,wish:'Improve HUD readability and mobile frame rate using adaptive render quality',history:[],onEvent:()=>{}} satisfies WishInput,{client,test:async(c,o)=>{const result=await testGame(c,o);console.log('Real game test',JSON.stringify({viewport:o?.viewport,bot:o?.bot,ok:result.ok,errors:result.errors,stats:result.stats,screenshot:!!result.screenshot}));return result;}});
  assert.equal(result.code,code);
  assert.match(requests[0].system,/Professional game craft/);
  const toolResults=requests[1].messages.at(-1).content;
  const reference=toolResults.find((r:any)=>r.tool_use_id.includes('read_engine_technique'));
  assert.equal(reference.is_error,false);assert.match(reference.content,/Blueprint Bin/);assert.match(reference.content,/adaptive-render-quality/);
  assert.match(requests[0].messages[0].content,/<technique_reference_data>/);
  const compact=toolResults.find((r:any)=>r.tool_use_id.includes('compact'));
  const extended=toolResults.find((r:any)=>r.tool_use_id.includes('extended'));
  assert.equal(compact.is_error,false);assert.equal(extended.is_error,false);
  assert.match(compact.content[0].text,/390x844 viewport/);
  assert.match(extended.content[0].text,/Measured on this headless test host: \d+s, \d+ fps, \d+ draw calls, \d+ triangles/);
  assert.match(extended.content[0].text,/Not a device benchmark/);
  assert.ok(compact.content.some((c:any)=>c.type==='image'));
  assert.ok(extended.content.some((c:any)=>c.type==='image'));
  t.diagnostic(extended.content[0].text);
});
