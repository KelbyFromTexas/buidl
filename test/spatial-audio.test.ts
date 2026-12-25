import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { createAudio } from '../engine/audio-client.js';
import { testGame } from '../genie/test-game.ts';

const make = () => createWorld({ THREE, headless:true, player:{id:'local',name:'Local'} }) as any;
const asset = '0'.repeat(32)+'.wav';
const other = '1'.repeat(32)+'.wav';
const settle = async () => { await new Promise(resolve => setImmediate(resolve)); };

class Param {
  value=1; events:any[]=[];
  setValueAtTime(v:number,t:number){this.value=v;this.events.push(['set',v,t]);}
  linearRampToValueAtTime(v:number,t:number){this.value=v;this.events.push(['linear',v,t]);}
  exponentialRampToValueAtTime(v:number,t:number){this.value=v;this.events.push(['exp',v,t]);}
  setTargetAtTime(v:number,t:number,time:number){this.value=v;this.events.push(['target',v,t,time]);}
  cancelScheduledValues(t:number){this.events.push(['cancel',t]);}
}
class Node {
  gain=new Param();frequency=new Param();pan=new Param();
  positionX=new Param();positionY=new Param();positionZ=new Param();
  connections:any[]=[]; started:number[]=[]; stopped:number[]=[];disconnected=false;onended?:()=>void;
  connect(node:any){this.connections.push(node);return node;}
  disconnect(){this.disconnected=true;}
  start(time=0){this.started.push(time);}
  stop(time=0){this.stopped.push(time);}
}
class FakeContext {
  currentTime=0;state='suspended';destination=new Node();sampleRate=32; nodes:Node[]=[]; panners:Node[]=[]; sources:Node[]=[];
  node(){const n=new Node();this.nodes.push(n);return n;}
  createGain(){return this.node();}
  createPanner(){const n=this.node();this.panners.push(n);return n;}
  createStereoPanner(){return this.node();}
  createOscillator(){const n=this.node();this.sources.push(n);return n;}
  createBufferSource(){const n=this.node();this.sources.push(n);return n;}
  createBiquadFilter(){return this.node();}
  createBuffer(){return {getChannelData:()=>new Float32Array(32)};}
  async decodeAudioData(){return {length:32,numberOfChannels:1,duration:1};}
  async resume(){this.state='running';}
  async close(){this.state='closed';}
}
const mock=async()=>{
  const world=make();world.camera.position.set(0,0,0);world.camera.quaternion.identity();
  const ctx=new FakeContext();
  const audio=createAudio({sound:1},world,{createContext:()=>ctx,fetch:async()=>new Response(new Uint8Array(32)),now:()=>0});
  audio.unlock();await settle();
  return {world,ctx,audio};
};

test('player output volume is independent of the frame handoff gate',async()=>{
  const world=make(), ctx=new FakeContext(), comfort={sound:0.4};
  const audio=createAudio(comfort,world,{createContext:()=>ctx});
  audio.unlock();await settle();
  const [master,,,player,gate]=ctx.nodes;
  assert.deepEqual(master.connections,[gate],'the frame has its own handoff gain upstream');
  assert.deepEqual(gate.connections,[player]);
  assert.deepEqual(player.connections,[ctx.destination],'the final output is the player setting');
  assert.equal(player.gain.value,.4);
  assert.equal(gate.gain.value,1);
  audio.active(false);
  assert.equal(gate.gain.value,0);
  assert.equal(player.gain.value,.4);
  comfort.sound=0;audio.applySound();
  assert.equal(player.gain.value,0);
  audio.active(true);
  assert.equal(gate.gain.value,1);
  assert.equal(player.gain.value,0,'reactivating a frame must not unmute the player');
  comfort.sound=.75;audio.applySound();
  assert.equal(player.gain.value,.75);
  audio.dispose();
});

test('spatial source uses camera coordinates and nested world transform; propagation is bounded and opt-in',()=>{
  const world=make();
  world.camera.position.set(0,0,0);world.camera.quaternion.identity();
  const group=world.add(new THREE.Group());group.position.set(300,2,-4);
  const child=new THREE.Group();child.position.set(10,1,0);group.add(child);
  const h=world.sound('jump',{follow:child,range:1000,delay:true});
  const s=world.sounds[0];
  assert.equal(typeof h.stop,'function');
  let p=world.audioLocal.resolve(s);assert.deepEqual(p.position,[310,3,-4]);assert.ok(Math.abs(p.delay-Math.hypot(310,3,-4)/343)<1e-10);
  world.audio.configure({maxDelay:0.1,speed:343,propagation:true});assert.equal(world.audioLocal.resolve(s).delay,.1);
  world.sound('jump',{at:[200,0,0],delay:false});assert.equal(world.audioLocal.resolve(world.sounds[1]).delay,0);
  group.position.x=100;world.camera.position.x=20;
  p=world.audioLocal.resolve(s);assert.deepEqual(p.position,[90,3,-4]);
  world.remove(group);assert.equal(world.audioLocal.resolve(s),null);
  assert.equal(world.sound('boom',{at:[NaN,0,0]}),null);
  assert.equal(world.audio.play('https://example.invalid/no.wav'),null);
});
test('moving loop follows actual source, reports playback, stops when removed and disposes nodes',async()=>{
  const {world,ctx,audio}=await mock();
  const obj=world.add(new THREE.Group());obj.position.set(20,0,0);
  const handle=world.audio.play(asset,{follow:obj,loop:true,delay:true,range:100});
  audio.update();await settle();audio.update();
  assert.equal(ctx.panners.length,1);assert.equal(ctx.panners[0].positionX.value,20);
  assert.equal(ctx.sources[0].started[0],20/343);
  assert.equal(world.audio.list()[0].state,'scheduled');
  ctx.currentTime=1;obj.position.set(-30,4,0);audio.update();
  assert.equal(ctx.panners[0].positionX.value,-30);
  assert.equal(world.audio.list()[0].state,'playing');assert.ok(world.audio.list()[0].distance>30);
  world.remove(obj);audio.update();assert.deepEqual(world.audio.list(),[]);
  assert.ok(ctx.sources[0].stopped.length);assert.equal(ctx.panners[0].disconnected,true);
  handle.stop();audio.dispose();assert.equal(ctx.state,'closed');assert.ok(ctx.nodes.every(n=>n.disconnected));
});
test('music replacement waits for decoding, crossfades and ducks; failed and stale file requests stay bounded',async()=>{
  const {world,ctx,audio}=await mock();
  world.audio.music(asset);audio.update();await settle();audio.update();
  assert.equal(world.audio.list().find((s:any)=>s.kind==='music').name,asset);
  const source=ctx.sources[0];world.audio.crossfade(other,1);audio.update();
  assert.equal(source.stopped.length,0,'do not silence existing track before decoding replacement');
  await settle();audio.update();
  assert.equal(source.stopped[0],1.01);assert.ok(world.audio.list().some((s:any)=>s.name===asset&&s.state==='fading'));
  const duckNode=ctx.nodes[5];world.audio.duck({level:0.2,seconds:1,attack:0.1,release:0.4});
  audio.update();assert.ok(duckNode.gain.events.some(e=>e[0]==='linear'&&e[1]===.2&&e[2]===.1));
  world.time=2;ctx.currentTime=2;audio.update();
  assert.ok(duckNode.gain.events.some(e=>e[0]==='linear'&&e[1]===1&&e[2]===2.4));
  assert.equal(world.audio.list().filter((s:any)=>s.kind==='music').length,1);
  const handle=world.audio.play('boom',{at:[10,0,0]});audio.play(world.sounds.pop());audio.update();
  assert.ok(world.audio.list().some((s:any)=>s.id===handle.id));
  audio.active(false);assert.equal(world.audio.list().length,0);audio.active(true);audio.update();
  assert.ok(!world.audio.list().some((s:any)=>s.id===handle.id));
  audio.dispose();
});
test('failed replacement keeps playing track, stale one-shots and suspended handoffs do not leak nodes',async()=>{
  const world=make();const ctx=new FakeContext();
  let release:(r:Response)=>void=()=>{};let time=0;
  const fresh='2'.repeat(32)+'.wav',bad='3'.repeat(32)+'.wav';
  const audio=createAudio({sound:1},world,{createContext:()=>ctx,now:()=>time,fetch:async(url:string)=>{
    if(url.endsWith(fresh))return new Promise<Response>(r=>{release=r;});
    if(url.endsWith(bad))return new Response(null,{status:404});
    return new Response(new Uint8Array(32));
  }});
  audio.unlock();await settle();
  world.audio.music(asset);audio.update();await settle();audio.update();
  world.audio.crossfade(bad,1);audio.update();await settle();audio.update();
  assert.ok(world.audio.list().some((s:any)=>s.kind==='music'&&s.name===asset&&s.state==='playing'));
  world.audio.play(fresh,{});audio.play(world.sounds.pop());await settle();
  time=2000;release(new Response(new Uint8Array(32)));await settle();audio.update();
  assert.ok(!world.audio.list().some((s:any)=>s.name===fresh));
  assert.equal(ctx.sources.length,1);
  world.audio.play(fresh,{delay:true,at:[30,0,0]});audio.play(world.sounds.pop());audio.active(false);audio.active(true);audio.update();
  assert.ok(!world.audio.list().some((s:any)=>s.name===fresh));
  audio.dispose();assert.equal(ctx.state,'closed');
});
test('disposing while decode is in flight aborts fetch and never starts a voice after close',async()=>{
  const world=make(),ctx=new FakeContext();let finishDecode=()=>{};let signal:AbortSignal|undefined;
  ctx.decodeAudioData=()=>new Promise(resolve=>{finishDecode=()=>resolve({length:32,numberOfChannels:1,duration:1});});
  const audio=createAudio({sound:1},world,{createContext:()=>ctx,fetch:async(_url:string,opts:any)=>{
    signal=opts.signal;return new Response(new Uint8Array(32));
  }});
  audio.unlock();await settle();
  world.audio.play(asset,{});audio.play(world.sounds.pop());await settle();
  assert.ok(signal&&!signal.aborted);audio.dispose();assert.ok(signal?.aborted);
  finishDecode();await settle();
  assert.equal(ctx.state,'closed');assert.equal(ctx.sources.length,0);assert.deepEqual(world.audio.list(),[]);
});
test('loop, per-frame queue, and invalid option limits hold',()=>{
  const w=make();
  assert.equal(w.audio.play('hit',{loop:true}),null);
  for(let i=0;i<100;i++)w.audio.play(asset,{loop:true});
  assert.equal(w.audioLocal.loops.size,16);
  for(let i=0;i<100;i++)w.audio.play('hit',{});
  assert.equal(w.sounds.length,16);
  assert.equal(w.audio.configure({maxDelay:100}).maxDelay,2);
});
test('game frame runs moving 3D sound after genuine input, lists active effects and supports ducking', {timeout:90000}, async()=>{
  const result=await testGame(`import * as THREE from 'three';
  let object, started=false, heard=false;
  export default {title:'Spatial audio',setup(w){
    w.kit.sky();w.kit.terrain({hills:0}); object=w.add(new THREE.Group()); w.audio.configure({propagation:true});
  },update(w,dt){
    if(w.input.down('KeyW')&&!started){started=true;w.sound('boom',{follow:object,range:100});}
    object.position.x=Math.sin(w.time)*8;object.position.z=-5;
    if(started){
      if(w.frame%5===0)w.sound('boom',{follow:object,range:100});
      if(w.audio.list().some(s=>s.name==='boom'&&s.kind==='sfx')) {heard=true; w.hud.text('audio','Spatial sound active','top-left');}
      if(w.frame%20===0)w.audio.duck({level:.25,seconds:.25});
      if(w.time>3&&!heard)throw Error('Spatial playback never observed after input');
    }
  }}; export const playtest={version:1,steps:[{name:'Hear moving emitter',key:'KeyW',holdMs:1000,settleMs:500,expect:{hud:'audio',contains:'Spatial sound active'}}]};`);
  assert.deepEqual(result.errors,[]);
  assert.equal(result.gameplay?.checks[0]?.status,'passed');
});
