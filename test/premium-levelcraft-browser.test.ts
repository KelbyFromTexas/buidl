import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {GAME, launch, serve} from '../genie/test-game.ts';

// Game-level example: the helper supplies a composed space, not gameplay or collision.
// A game author retains ownership of the floor, playable reward, light, camera and style.
function fixture(kind:string){
 return `import * as T from 'three'; export default {setup(w){
  w.controller.genie=false;w.graphics.configure({quality:'low'});
  const kind='${kind}',pre=w.levelcraft.plan(kind),height=(x,z)=>w.levelcraft.grade(pre,x,z);
  w.ground(height);const kit=w.levelcraft.compose(kind,{seed:17,detail:'balanced'}), p=kit.plan;
  const sky=kind==='signal-circuit'?[0x59748b,0xfbc894]:kind==='glasshouse-court'?[0x799d9c,0xe1d4a4]:[0x68838e,0xead1a9];
  w.sky(...sky);w.scene.fog=new T.FogExp2(sky[1],.011);
  w.add(new T.HemisphereLight(0xe5f5ff,0x90836c,1.3));
  const light=new T.DirectionalLight(0xffe4bd,2.1);light.position.set(-10,16,3);w.add(light);
  const land=new T.PlaneGeometry(150,150,96,96).rotateX(-Math.PI/2),a=land.attributes.position, shades=[];
  const groundColors=kind==='glasshouse-court'?[0x647760,0xa3af75]:kind==='signal-circuit'?[0x56656b,0x909080]:[0x69746b,0xb6a77d];
  const base=new T.Color(groundColors[0]),top=new T.Color(groundColors[1]),c=new T.Color();
  for(let i=0;i<a.count;i++){const x=a.getX(i),z=a.getZ(i),y=height(x,z);a.setY(i,y);
    const f=.42+.15*Math.sin(x*.35+z*.3)+.1*Math.cos(z*.21-x*.13)+.1*y;
    c.copy(base).lerp(top,Math.min(1,Math.max(0,f)));shades.push(c.r,c.g,c.b);}
  land.setAttribute('color',new T.Float32BufferAttribute(shades,3));land.computeVertexNormals();
  w.add(new T.Mesh(land,new T.MeshStandardMaterial({vertexColors:true,roughness:.96})));
  // One joined ribbon, following the identical ground function used by the player.
  const curve=new T.CatmullRomCurve3(p.route.map(([x,z])=>new T.Vector3(x,0,z)),false,'catmullrom',.26),ribbon=[];
  let last;
  for(let i=0;i<=70;i++){const t=i/70,point=curve.getPoint(t),dir=curve.getTangent(t);
    const edge=s=>{const x=point.x+s*dir.z*p.clearRadius,z=point.z-s*dir.x*p.clearRadius;return[x,height(x,z)+.045,z];};
    const row=Array.from({length:9},(_,k)=>edge(k/4-1));if(last)for(let k=0;k<8;k++)ribbon.push(...last[k],...row[k],...last[k+1],...last[k+1],...row[k],...row[k+1]);last=row;}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(ribbon,3));g.computeVertexNormals();
  w.add(new T.Mesh(g,new T.MeshBasicMaterial({color:kind==='signal-circuit'?0x3d4b50:0xb5a484,side:T.DoubleSide})));
  const ring=new T.Mesh(new T.RingGeometry(.82,1.06,24),new T.MeshBasicMaterial({color:p.colors[2]}));
  ring.rotation.x=-Math.PI/2;ring.position.set(p.objective[0],height(...p.objective)+.09,p.objective[1]);w.add(ring);
  w.me.pos.set(p.start[0],height(...p.start),p.start[1]);w.camera.fov=39;w.camera.updateProjectionMatrix();
  w.scene.onBeforeRender=(_r,_s,c)=>{if(c===w.camera){c.position.set(p.camera.from[0],p.camera.eyeHeight+height(...p.camera.from),p.camera.from[1]);c.lookAt(p.camera.lookAt[0],p.camera.lookHeight+height(...p.camera.lookAt),p.camera.lookAt[1]);c.updateMatrixWorld(true);}};
 }};`;
}
test('game frame renders three authored compositions and keeps the objective in view',{timeout:150000},async t=>{
 let browser;try{browser=await launch();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome-compatible browser unavailable');}
 t.after(()=>browser.close());
 const html=await readFile(new URL('../engine/frame.html',import.meta.url),'utf8'),out=process.env.PUMP_LEVELCRAFT_SHOTS;
 if(out)await mkdir(out,{recursive:true});
 for(const scene of ['pilgrim-pass','signal-circuit','glasshouse-court']){
  const page=await browser.newPage({viewport:{width:600,height:360}});
  try{
   const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
   await page.route('**/*',r=>serve(r,fixture(scene),html,u=>errors.push(u)));
   await page.goto(GAME+'/frame?g=testgame00&v=draft&test=1');await page.waitForFunction(()=>(window as any).__genie?.ready);
   const result=await page.evaluate(kind=>{const s=(window as any).__genie,w=s.world,p=w.levelcraft.plan(kind);
    const v=new w.THREE.Vector3(p.objective[0],.2,p.objective[1]).project(w.camera);
    return{frames:s.frames,draws:s.calls,tris:s.triangles,inView:Math.abs(v.x)<.95&&Math.abs(v.y)<.95&&v.z<1,
      meshes:w.scene.getObjectByName('Levelcraft: '+p.title)?.children.length,errors:s.errors};},scene);
   assert.deepEqual([...errors,...result.errors],[]);assert.equal(result.meshes,2);assert.ok(result.draws>1&&result.tris>500&&result.inView);
   if(out)await page.screenshot({path:path.join(out,scene+'.png')});
   t.diagnostic(scene+': '+result.draws+' scene draws, '+result.tris+' triangles');
  }finally{await page.close();}
 }
});
