import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {GAME,serve,launch} from '../genie/test-game.ts';
import {webgpuPage} from '../server/webgpu.ts';
const game=`import * as T from 'three';export default {title:'Living village',setup(w){
 w.controller.mode='third';w.controller.genie=false;w.sky(0x34556d,0x9cb9cf);w.scene.add(new T.HemisphereLight(0xffffff,0x878467,2));w.kit.terrain({size:30,hills:0});
 const village=w.ai.society({id:'village',startMinute:60,minutesPerSecond:60});globalThis.village=village;
 village.add({id:'smith',name:'Smith',faction:'guild',at:[1,0,-2],speed:8,balance:20,stock:{ore:0},needs:[{item:'ore',minimum:2,price:2}],
 routine:[{at:0,kind:'idle',to:[1,0,-2]},{at:90,kind:'work',to:[1,0,-4],item:'ore',quantity:1}]});
 village.add({id:'miner',name:'Miner',faction:'miners',at:[2,0,-2],stock:{ore:8}});
},update(w,dt){
 const s=globalThis.village,actor=s.get('smith');
 if(w.input.pressed('KeyE')&&actor.quest){s.fulfill('smith',actor.quest.id,'miner');s.remember('smith','help','miner');}
 w.hud.text('town','Smith ore: '+actor.stock.ore+' | '+actor.emotion,'top-left');
}};`;
for(const gpu of [false,true])test(`persistent NPC society in real game frame on ${gpu?'WebGPU route':'WebGL'}`,{timeout:180000},async t=>{
 let browser;try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome unavailable');}
 t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:650,height:400}});const errors:string[]=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
 const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8');
 await page.route('**/*',r=>serve(r,game,gpu?webgpuPage(html):html,u=>errors.push(u)));await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');
 await page.waitForFunction(()=>{const g=(window as any).__genie,s=(globalThis as any).village;return !!g?.ready&&g.calls>0&&s?.get('smith')?.quest?.quantity===2;},undefined,{timeout:60000});
 await page.keyboard.press('e');
 await page.waitForFunction(()=>{let s=(globalThis as any).village;return s?.get('smith')?.stock.ore>=2&&s.get('miner').stock.ore===6;},undefined,{timeout:15000});
 const first=await page.evaluate(()=>{const g=(window as any).__genie,w=g.world,s=(globalThis as any).village;return {renderer:g.renderer,errors:g.errors,actor:s.get('smith'),label:w.things.get('npc-society:village:smith').object.userData.label,players:w.players.size};});
 assert.equal(first.label,'NPC · Smith'); assert.equal(first.players,0);assert.ok(first.actor.memories.some((m:any)=>m.kind==='help'));if(gpu)assert.match(first.renderer,/^webgpu/);
 await page.waitForFunction(()=>{let s=(globalThis as any).village,a=s.get('smith');return a.stock.ore===3&&a.position[2]<-3.3;},undefined,{timeout:60000});
 const last=await page.evaluate(()=>{const g=(window as any).__genie,w=g.world,s=(globalThis as any).village;return {actor:s.get('smith'),snap:s.snapshot(),errors:g.errors,rendered:g.calls};});
 assert.ok(last.rendered>0);assert.equal(last.actor.activity,'work');assert.equal(last.actor.quest,null);assert.equal(last.actor.relationships.miner,7);
 assert.equal(last.snap.v,1);assert.deepEqual([...errors,...first.errors,...last.errors],[]);
 t.diagnostic(JSON.stringify({renderer:first.renderer,position:last.actor.position,stock:last.actor.stock,memories:last.actor.memories.length}));
});
