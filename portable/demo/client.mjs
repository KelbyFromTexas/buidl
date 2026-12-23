import './style.css';
import { createBestAdapter, createSnapshotRenderer } from '../render/index.mjs';
import { InputState, beaconUi, layoutUi } from '../player/index.mjs';
import { bindKeyboard, bindTouch } from '../player/browser/input.mjs';
import { applyUpdate } from '../net/index.mjs';

let canvas=document.querySelector('#scene');
const hud=document.querySelector('#hud'), stage=document.querySelector('.stage');
const connection=document.querySelector('#connection'), notice=document.querySelector('#notice');
const backend=document.querySelector('#backend'), seatLabel=document.querySelector('#seat'),progress=document.querySelector('#progress');
const input=new InputState();
const offKey=bindKeyboard(window,input),offTouch=bindTouch(document.querySelector('#stick'),document.querySelector('#interact'),input);
const replaceCanvas=(old)=>{
  const next=document.createElement('canvas');next.id=old.id;next.setAttribute('aria-label','Shared game world');old.replaceWith(next);canvas=next;return next;
};
function canvasAdapter(target){
 const c=target.getContext('2d');
 if(!c)throw new Error('Canvas fallback unavailable');
 return {kind:'canvas-topdown',resize({width,height,pixelRatio}){target.width=Math.round(width*pixelRatio);target.height=Math.round(height*pixelRatio);},
  render(frame){
   const w=target.width,h=target.height,s=Math.min(w/13,h/11),ox=w/2,oy=h/2;
   c.fillStyle='#111c2b';c.fillRect(0,0,w,h);
   for(const item of [...frame.items].sort((a,b)=>a.transform.position[1]-b.transform.position[1])){
    const [x,,z]=item.transform.position,[sx,,sz]=item.size;c.fillStyle=item.material.color;
    if(item.id==='gate'&&item.transform.position[1]>2)continue;
    if(item.shape==='sphere'){c.beginPath();c.arc(ox+x*s,oy+z*s,Math.max(sx,sz)*s/2,0,Math.PI*2);c.fill();}
    else c.fillRect(ox+(x-sx/2)*s,oy+(z-sz/2)*s,sx*s,sz*s);
    if(item.id==='p1'||item.id==='p2'){c.fillStyle='#fff';c.font='bold '+Math.floor(s*.28)+'px sans-serif';c.textAlign='center';c.fillText(item.id.toUpperCase(),ox+x*s,oy+z*s-8);}
   }
   return {drawCalls:frame.items.length};
  },dispose(){}};
}
let adapter;
try{adapter=await createBestAdapter({canvas,prefer:new URLSearchParams(location.search).get('renderer')==='three'?'three':'webgpu',fallbackCanvas:replaceCanvas});}
catch{adapter=canvasAdapter(replaceCanvas(canvas));}
backend.textContent=adapter.kind;
const renderer=createSnapshotRenderer({adapter,width:Math.max(1,stage.clientWidth),height:Math.max(1,stage.clientHeight),pixelRatio:Math.min(devicePixelRatio||1,1.5),camera:{position:[0,9.5,9.5],target:[0,0,0],fov:58}});
let view=null, player=null, players=0, seq=0,pending=false,ws=null,reconnectTimer,disposed=false;
let resume=sessionStorage.getItem('buidl.beacon.resume')||null;
let stopped=false, lastPacketAt=performance.now();
function connect(){
 if(disposed||stopped)return;
 connection.textContent='Connecting';notice.textContent='Joining local room…';
 ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/socket');
 ws.addEventListener('open',()=>ws.send(JSON.stringify({type:'join',resume})));
 ws.addEventListener('message',e=>{
  try{
   const m=JSON.parse(e.data);
   if(m.type==='welcome'){
    player=m.player;seq=m.lastSequence;pending=false;resume=m.resume;sessionStorage.setItem('buidl.beacon.resume',resume);
    view=applyUpdate(null,m.packet);players=m.players;lastPacketAt=performance.now();renderer.submit(view.snapshot);
    seatLabel.textContent='You are '+(player==='p1'?'Player 1 • Cyan':'Player 2 • Gold');
    connection.textContent='Connected';notice.textContent='';return;
   }
   if(m.type==='state'){
    players=m.players;
    try{view=applyUpdate(view,m.packet);lastPacketAt=performance.now();renderer.submit(view.snapshot);}
    catch{if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type:'sync'}));}
   }else if(m.type==='ack'){seq=m.lastSequence;pending=false;}
   else if(m.type==='error'){notice.textContent=m.code==='room-full'?'Room full. Try another tab later.':m.code==='seat-connected'?'This seat is open in another tab. Choose Join as a new player.':m.code;if(m.code==='room-full'||m.code==='seat-connected')stopped=true; }
  }catch{notice.textContent='Could not read a room message';}
 });
 ws.addEventListener('close',()=>{connection.textContent='Disconnected';pending=false;input.clear();if(!stopped){notice.textContent='Reconnecting…';reconnectTimer=setTimeout(connect,800);}});
}
document.querySelector('#newSeat').onclick=()=>{input.clear();stopped=false;resume=null;sessionStorage.removeItem('buidl.beacon.resume');clearTimeout(reconnectTimer);if(ws&&ws.readyState!==WebSocket.CLOSED)ws.close();else connect();};
function resize(){const w=Math.max(1,stage.clientWidth),h=Math.max(1,stage.clientHeight),d=Math.min(devicePixelRatio||1,1.5);renderer.resize(w,h,d);hud.width=Math.round(w*d);hud.height=Math.round(h*d);}
const observer=new ResizeObserver(resize);observer.observe(stage);resize();
const context=hud.getContext('2d');
function state(){
 if(!view)return {charge:0,max:120,open:false};
 const e=Object.fromEntries(view.snapshot.entities.map(e=>[e.id,e.components]));
 return {charge:e.beacon?.beacon?.charge??0,max:e.beacon?.beacon?.max??120,open:e.gate?.gate?.open===true};
}
let lastSummary='';
function paint(){
 if(!context)return;
 const stateNow=state(),d=hud.width/Math.max(1,stage.clientWidth);
 const layout=layoutUi(beaconUi({players,beaconActive:stateNow.charge>0,...stateNow}),{width:Math.min(250,stage.clientWidth-20),height:195});
 context.setTransform(d,0,0,d,0,0);context.clearRect(0,0,hud.width/d,hud.height/d);
 context.fillStyle='#0b1422d9';context.fillRect(10,10,Math.min(255,stage.clientWidth-20),146);
 context.textBaseline='top';
 for(const b of layout.boxes){
  if(!b.text||b.role==='button'||b.clip.width<=0||b.clip.height<=0)continue;
  context.save();context.beginPath();context.rect(b.x+10,b.y+7,b.clip.width,b.clip.height);context.clip();
  context.font=b.role==='heading'?'bold 18px system-ui':'14px system-ui';context.fillStyle=stateNow.open?'#43f6b9':'#f2f5fa';context.fillText(b.text,b.x+10,b.y+7);context.restore();
 }
 const width=Math.min(225,stage.clientWidth-40);
 context.fillStyle='#253d51';context.fillRect(22,140,width,7);
 context.fillStyle='#43f6b9';context.fillRect(22,140,width*Math.min(1,stateNow.charge/stateNow.max),7);
 const text=stateNow.open?'Gate open!':'Charge '+stateNow.charge+' / '+stateNow.max;
 if(text!==lastSummary){progress.textContent=text;lastSummary=text;}
}
let frameId=0;
function frame(){if(disposed)return;try{renderer.render({alpha:Math.min(1,(performance.now()-lastPacketAt)/50)});paint();}catch{notice.textContent='Renderer stopped';return;}frameId=requestAnimationFrame(frame);}
const sendTimer=setInterval(()=>{
 if(!view||!player||pending||ws?.readyState!==WebSocket.OPEN)return;
 pending=true;
 ws.send(JSON.stringify({type:'input',seq:seq+1,tick:view.snapshot.tick,controls:input.sample()}));
},50);
window.addEventListener('pagehide',()=>{disposed=true;clearInterval(sendTimer);clearTimeout(reconnectTimer);cancelAnimationFrame(frameId);observer.disconnect();offKey();offTouch();renderer.dispose();ws?.close();},{once:true});
connect();frame();
