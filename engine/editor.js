// Isolated authoring viewport: edit transactions go through the stage document.
// The room's simulation is never used as the draft authoring canvas.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';

const TOOLS = { move: 'translate', turn: 'rotate', size: 'scale' };
const BRUSH = { raise: .5, lower: -.5, flatten: 0 };
const limit = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = v => Math.round(v * 100) / 100;
const yaw = v => Math.atan2(Math.sin(v), Math.cos(v));
const xyz = v => [v.x, v.y, v.z];
const MAX_SELECTION = 300;
const id = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join('');

/** Headless group transform math; authoring supports yaw, terrain-relative
 * height and uniform scale deliberately, matching layout/runtime semantics. */
export function groupTransform(entries, pivot, change) {
  const cos = Math.cos(change.yaw || 0), sin = Math.sin(change.yaw || 0), factor = change.scale ?? 1;
  return entries.map(e => {
    const dx = (e.x - pivot[0]) * factor, dz = (e.z - pivot[2]) * factor;
    const x = e.x === undefined ? 0 : pivot[0] + dx * cos + dz * sin + (change.x || 0);
    const z = e.z === undefined ? 0 : pivot[2] - dx * sin + dz * cos + (change.z || 0);
    const patch = { x: round(x), z: round(z) };
    if (e.key.startsWith('z:')) {
      if (change.scale !== undefined) patch.radius = round((e.radius ?? 1) * factor);
    } else {
      if (change.yaw !== undefined) patch.r = round(yaw((e.r ?? 0) + change.yaw));
      if (e.key !== 'spawn') {
        if (change.scale !== undefined) patch.s = round((e.s ?? 1) * factor);
        if (change.y !== undefined) patch.h = round((e.h ?? 0) + change.y);
      }
    }
    return { key: e.key, patch };
  });
}

/** How far each built-in piece reaches sideways from where it stands, in metres
 * at size 1: the farthest corner of the box around what the kit builds, so it
 * holds however the piece is turned. The fence runs off to one side, and the
 * windmill's box grows while its sails turn. */
export const FOOTPRINTS = {
  // Wind-padded canopy AABBs, all three variants at maximum natural scale (1.18):
  // round <=3.558m, pine <=3.158m, blossom <=3.567m. Round up for editor placement.
  tree: 3.6, pine: 3.2, blossom: 3.6, bush: 1.4, rock: 1.45, fence: 4.2, house: 4.2, barn: 6, windmill: 6.2,
  sign: 1.8, sheep: 1.2, cow: 1.8, chicken: .65, block: 1.42, ramp: 3.2,
};
// a broken model must not push things out of the world
const MOST_REACH = 60, UNKNOWN_REACH = 1.25;
const tabled = what => (Object.hasOwn(FOOTPRINTS, what) ? FOOTPRINTS[what] : null);

/** The same measure taken from an object, hidden or not; null while it has no shape. */
export function reachOf(object) {
  const box = new THREE.Box3().setFromObject(object), { x, z } = object.position;
  if (box.isEmpty()) return null;
  const r = Math.hypot(Math.max(Math.abs(box.min.x - x), Math.abs(box.max.x - x)), Math.max(Math.abs(box.min.z - z), Math.abs(box.max.z - z)));
  return Number.isFinite(r) ? Math.min(MOST_REACH, r) : null;
}

/** The added things as freeSpot wants them: `r` is how far each reaches (not its
 * turn), `unit` the same at size 1 when it could be measured. */
export function standing(stage) {
  return (stage.layout.added ?? []).map(a => {
    const object = stage.object('a:' + a.id), seen = object ? reachOf(object) : null, s = a.s ?? 1;
    const guess = tabled(a.what) === null ? UNKNOWN_REACH : Math.min(MOST_REACH, tabled(a.what) * s);
    return { id: a.id, what: a.what, x: a.x, z: a.z, r: seen ?? guess, unit: seen === null ? null : seen / s };
  });
}

/** How far a new thing of this sort will reach: from the table, else from a copy already there. */
export function newReach(what, taken) {
  return tabled(what) ?? Math.min(MOST_REACH, taken.find(t => t.what === what && t.unit)?.unit ?? UNKNOWN_REACH);
}

// Ways off the way the start point faces, in degrees, best first. None reaches
// behind it, where the game's own camera stands.
const WAYS = [45, -45, 15, -15, 75, -75, 105, -105, 30, -30, 60, -60, 0, 90, -90, 112, -112];

/** Where a new thing can stand: `want` if it is clear of the start point and of
 * everything in `taken`, else the first clear point on growing rings around it,
 * on the side an editor camera looking from `eye` sees best. `shape` holds the
 * places of a group around the point, so a group moves as one. A clear point
 * that `ok` refuses is used only when nothing near is better. Entries of `taken`
 * and `shape` may say how far they reach, `r` in metres, to be kept that much
 * further apart. (`start.r` is not one: it is the way the start point faces.) */
export function freeSpot(want, { start, taken = [], clear = 5, apart = 2.5, step, limit: tries = 2000, ok, shape = [{ x: 0, z: 0 }], eye = { x: 9, z: 13 } }) {
  const r = start.r || 0, fx = -Math.sin(r), fz = -Math.cos(r), lx = -Math.cos(r), lz = Math.sin(r);
  const side = lx * eye.x + lz * eye.z > 0 ? -1 : 1;
  const place = v => round(step ? Math.round(v / step) * step : v) + 0;
  const behind = (x, z) => {
    const dx = x - start.x, dz = z - start.z, d = Math.hypot(dx, dz);
    return d > 0 && d < 20 && (dx * fx + dz * fz) / d < -.5;
  };
  let big = 0;
  for (const e of [...shape, ...taken]) big = Math.max(big, e.r || 0);
  // 1 or more is clear; less says how crowded. Stops once it cannot beat `floor`.
  const room = (x, z, floor) => {
    let least = Infinity;
    for (const m of shape) {
      const px = x + m.x, pz = z + m.z;
      if (Math.abs(px) > 2000 || Math.abs(pz) > 2000) return -1;
      least = Math.min(least, Math.hypot(px - start.x, pz - start.z) / (m.r ? Math.max(clear, m.r + 2) : clear));
      for (const t of taken) {
        if (least < 1 && least <= floor) return least;
        const need = m.r || t.r ? Math.max(apart, (m.r || 0) + (t.r || 0) + .5) : apart;
        least = Math.min(least, Math.hypot(px - t.x, pz - t.z) / need);
      }
    }
    return least;
  };
  let most = room(want.x, want.z, -Infinity);
  if (most >= 1) return { x: want.x, z: want.z };
  let best = { x: limit(want.x, -2000, 2000), z: limit(want.z, -2000, 2000) }, spare = null, used = 0;
  const gap = Math.max(apart, step || 0, big / 2); // wider rings, to get past big things
  for (let ring = 1; used < tries; ring++) {
    const far = ring * gap + .5;
    if (spare && far > Math.max(25, gap * 4) + big * 2) break;
    for (const way of WAYS) {
      if (used++ >= tries) break;
      const a = way * Math.PI / 180, c = Math.cos(a), s = Math.sin(a) * side;
      const x = place(want.x + (fx * c + lx * s) * far), z = place(want.z + (fz * c + lz * s) * far);
      if (shape.some(m => behind(x + m.x, z + m.z))) continue;
      const space = room(x, z, most);
      if (space >= 1) {
        if (!ok || ok(x, z)) return { x, z };
        spare ??= { x, z };
      } else if (space > most) { best = { x, z }; most = space; }
    }
  }
  return spare ?? best;
}

export function createEditor({ world, stage, post, isolated = false }) {
  const perspective = new THREE.PerspectiveCamera(60, 1, .05, 10000);
  const ortho = new THREE.OrthographicCamera(-20, 20, 20, -20, .05, 10000);
  let camera = perspective, span = 20, projection = 'perspective';
  const surface = document.createElement('div');
  surface.id = 'editor';
  surface.style.cssText = 'position:fixed;inset:0;touch-action:none;z-index:5';
  const rubber = document.createElement('div');
  rubber.style.cssText = 'position:absolute;pointer-events:none;border:1px solid #ffd166;background:#ffd16622;display:none';
  surface.append(rubber);
  const overlay = new THREE.Scene();
  const marks = new Map(), locked = new Set(), hidden = new Set(), visibility = new Map();
  const frame = new THREE.Box3Helper(new THREE.Box3(), 0xffd166);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.95, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd166, depthTest: false }));
  const pivot = new THREE.Object3D(); pivot.rotation.order='YXZ'; overlay.add(frame, ring, pivot);
  const ray = new THREE.Raycaster();
  let on = false, tool = 'move', snap = true, selection = [], pressed = null, stroke = null, orbit, gizmo, radius = 4, waiting = null, drag = null;
  let snapSettings = { move: .5, turn: 15, size: .1 }, space = 'world', editError = '';
  let remembered = null, fly = false, flyKeys = new Set(), flySpeed = 14, lastTime = 0;
  const ground = (x,z) => { const y = world.groundAt(x,z); return Number.isFinite(y) ? y : 0; };
  let rows=[], rowMap=new Map(), opened={x:0,z:0,r:0};
  const refreshRows = () => {
    rows = [
    ...stage.items(),
    ...(stage.layout.zones ?? []).map(z => ({ key: 'z:' + z.id, label: z.name, kind: 'Zone', group: 'Zones' })),
    ...(stage.layout.spawn ? [{ key: 'spawn', label: 'Start point', kind: 'Spawn', group: 'Players' }] : []),
    ];
    rowMap=new Map(rows.map(r=>[r.key,r]));
  };
  const itemRows=()=>rows;
  const target = key => rowMap.get(key)?.object ?? marks.get(key);
  const row = key => rowMap.get(key);
  const editable = key => !!target(key) && !!row(key) && !row(key).ambiguous && !locked.has(key) && !hidden.has(key);
  const primary = () => selection.at(-1) ?? null;
  function aim(e) { ray.setFromCamera(new THREE.Vector2(e.clientX / Math.max(1, innerWidth) * 2 - 1, 1 - e.clientY / Math.max(1, innerHeight) * 2), camera); }
  function onGround() {
    const p = new THREE.Vector3(); let before = 0;
    for (let t = 0; t < 12000; t += .5 + t * .01) {
      ray.ray.at(t,p);
      if (p.y <= ground(p.x,p.z)) {
        let a=before,b=t;
        for(let i=0;i<12;i++){const m=(a+b)/2;ray.ray.at(m,p);if(p.y<=ground(p.x,p.z))b=m;else a=m;}
        return ray.ray.at(b,p);
      } before=t;
    } return null;
  }
  function pick() {
    let best=null, near=Infinity;
    for(const r of itemRows()) {
      const o=target(r.key); if(!o?.visible||!editable(r.key)) continue;
      const hit=ray.intersectObject(o,true)[0]; if(hit&&hit.distance<near){best=r.key;near=hit.distance;}
    }
    const land=onGround();return best&&land&&ray.ray.origin.distanceTo(land)<near-3?null:best;
  }
  function restoreVisibility() { for(const [o,v] of visibility) o.visible=v; visibility.clear(); }
  function syncVisibility() {
    restoreVisibility();
    for(const key of hidden){const o=target(key);if(o){visibility.set(o,o.visible);o.visible=false;}}
  }
  function markers() {
    restoreVisibility();
    for(const m of marks.values()){overlay.remove(m);m.geometry.dispose();m.material.dispose();}
    marks.clear();
    const add=(key,geometry,color,at,r=0)=>{
      const m=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color,transparent:true,opacity:.35,depthWrite:false,side:THREE.DoubleSide}));
      m.position.set(at.x,ground(at.x,at.z),at.z);m.rotation.y=r;overlay.add(m);marks.set(key,m);
    };
    for(const z of stage.layout.zones??[])add('z:'+z.id,new THREE.CylinderGeometry(z.radius,z.radius,3,32).translate(0,1.5,0),0x7fe3d4,z);
    const s=stage.layout.spawn;if(s)add('spawn',new THREE.ConeGeometry(.6,2,12).rotateX(-Math.PI/2).translate(0,1,0),0xffd166,s,s.r);
    refreshRows();syncVisibility();
  }
  function cameraState(){return {position:xyz(camera.position),target:xyz(orbit.target),projection,zoom:projection==='ortho'?span/camera.zoom:camera.zoom};}
  function tell() {
    const rows=itemRows(), items=rows.slice(0,1800).map(({key,label,group,kind,ambiguous,changed})=>({key,label,group,kind,ambiguous:!!ambiguous,changed:!!changed,locked:locked.has(key),hidden:hidden.has(key)}));
    const selected=selection.map(key=>({ ...stage.read(key),key })).filter(s=>s.key&&stage.read(s.key));
    post('scene',{items,total:rows.length,selected:selected.at(-1)??null,selection:selected,tool,snap,snapSettings,space,camera:cameraState(),editError,lost:stage.lost,land:!!world.kit.saveLand(),prefabs:world.prefabs().slice(0,40)});
  }
  const bounds = keys => {
    const box=new THREE.Box3();
    for (const key of keys) { const o=target(key); if(o?.visible) box.union(new THREE.Box3().setFromObject(o)); }
    return box;
  };
  function select(keys, additive=false) {
    const list=Array.isArray(keys)?keys:typeof keys==='string'?[keys]:[];
    const next=additive?new Set(selection):new Set();
    for(const key of list){if(editable(key)){if(additive&&next.has(key))next.delete(key);else if(next.size<MAX_SELECTION)next.add(key);}}
    selection=[...next].filter(editable);gizmo.detach();
    if(selection.length&&!(tool in BRUSH)){
      const p=new THREE.Vector3();
      for(const key of selection)p.add(target(key).position);p.divideScalar(selection.length);
      pivot.position.copy(p);pivot.rotation.set(0,space==='local'&&selection.length===1?target(primary()).rotation.y:0,0);pivot.scale.setScalar(1);
      const mode=selection.includes('spawn')&&tool==='size'?'translate':TOOLS[tool];gizmo.setMode(mode);
      gizmo.setSpace(space);gizmo.showX=gizmo.showZ=mode!=='rotate';
      gizmo.showY=!(mode==='translate'&&selection.every(k=>marks.has(k)));
      gizmo.attach(pivot);
    }
    tell();
  }
  function commit(layout, keys=selection) {
    restoreVisibility();stage.load(layout);markers();post('layout',{layout:stage.layout});select(keys);
  }
  function safely(run){try{editError='';run();}catch(e){editError=String(e.message??e).slice(0,200);tell();}}
  function startDrag() {
    if(!selection.length||!selection.every(editable))return;
    drag={pivot:pivot.position.clone(),yaw:pivot.rotation.y,items:selection.map(key=>{
      const object=target(key),state=stage.read(key);
      return {key,...state,object,pos:object.position.clone(),rot:object.rotation.y,scale:object.scale.clone()};
    })};
  }
  function change() {
    if(!drag)return null;
    if(gizmo.mode==='translate'){
      const d=pivot.position.clone().sub(drag.pivot);return {x:d.x,z:d.z,...(gizmo.axis==='Y'?{y:d.y}:{})};
    }
    if(gizmo.mode==='rotate')return {yaw:yaw(pivot.rotation.y-drag.yaw)};
    const vals=[pivot.scale.x,pivot.scale.y,pivot.scale.z].sort((a,b)=>Math.abs(b-1)-Math.abs(a-1));
    const factor=Math.max(.01,Math.abs(vals[0]));pivot.scale.setScalar(factor);return {scale:factor};
  }
  function dragged() {
    if(!drag)return;
    const delta=change(), patches=groupTransform(drag.items,xyz(drag.pivot),delta);
    for(let i=0;i<patches.length;i++){
      const {patch}=patches[i],e=drag.items[i],o=e.object;
      o.position.set(patch.x,ground(patch.x,patch.z)+(patch.h??e.h??0),patch.z);
      if(patch.r!==undefined)o.rotation.y=patch.r;
      if(delta.scale!==undefined)o.scale.copy(e.scale).multiplyScalar(delta.scale);
    }
  }
  function cancelDrag() {
    if(!drag)return;
    const old=drag;drag=null;
    for(const e of old.items){e.object.position.copy(e.pos);e.object.rotation.y=e.rot;e.object.scale.copy(e.scale);}
    gizmo.dragging=false;orbit.enabled=true;select(selection);
  }
  function dropped() {
    if(!drag)return;
    const delta=change(),old=drag,patches=groupTransform(old.items,xyz(old.pivot),delta);
    cancelDrag();
    if(waiting){const m=waiting;waiting=null;run(m);editError='Scene changed during drag; selection was not moved.';tell();return;}
    safely(()=>commit(stage.changedMany(patches)));
  }
  function brush(e){
    aim(e);const p=onGround();if(!p)return;
    ring.position.copy(p).setY(p.y+.1);
    const now=performance.now();if(!stroke||now-stroke.at<90)return;
    stroke.at=now;const s=[round(p.x),round(p.z),radius,BRUSH[tool]];
    if((stage.layout.land?.length??0)+stroke.list.length>=400)return void(stroke.full=true);
    stroke.list.push(s);world.kit.sculpt([s]);
  }
  const down=e=>{
    window.focus();pressed={x:e.clientX,y:e.clientY,box:e.shiftKey&&e.button===0&&!(tool in BRUSH)&&!gizmo.dragging};
    if(pressed.box){orbit.enabled=false;gizmo.enabled=false;rubber.style.display='block';}
    if(tool in BRUSH&&e.button===0){stroke={at:0,list:[]};brush(e);}
  };
  const move=e=>{
    if(tool in BRUSH)brush(e);
    if(pressed?.box){const x=Math.min(pressed.x,e.clientX),y=Math.min(pressed.y,e.clientY);Object.assign(rubber.style,{left:x+'px',top:y+'px',width:Math.abs(e.clientX-pressed.x)+'px',height:Math.abs(e.clientY-pressed.y)+'px',display:'block'});}
    if(fly&&e.buttons){const rot=new THREE.Euler().setFromQuaternion(camera.quaternion,'YXZ');rot.y-=e.movementX*.002;rot.x=limit(rot.x-e.movementY*.002,-1.5,1.5);camera.quaternion.setFromEuler(rot);orbit.target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(10));}
  };
  const up=e=>{
    if(stroke){const {list,full}=stroke;stroke=null;pressed=null;if(list.length)safely(()=>commit({...stage.layout,land:[...(stage.layout.land??[]),...list]}));if(waiting){const m=waiting;waiting=null;run(m);}if(full){editError='Terrain stroke capacity reached';tell();}return;}
    const old=pressed;pressed=null;
    if(old?.box){rubber.style.display='none';gizmo.enabled=true;orbit.enabled=!fly;
      if(Math.hypot(e.clientX-old.x,e.clientY-old.y)>5){const hits=[];for(const r of itemRows()){if(!editable(r.key))continue;const o=target(r.key),p=new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).project(camera);const x=(p.x+1)*innerWidth/2,y=(1-p.y)*innerHeight/2;if(p.z>=-1&&p.z<=1&&x>=Math.min(old.x,e.clientX)&&x<=Math.max(old.x,e.clientX)&&y>=Math.min(old.y,e.clientY)&&y<=Math.max(old.y,e.clientY))hits.push(r.key);}select([...new Set([...selection,...hits])]);return;}
      aim(e);select(pick(),true);return;
    }
    if(!old||Math.hypot(e.clientX-old.x,e.clientY-old.y)>=5||e.button!==0||gizmo.dragging||gizmo.axis||fly)return;
    aim(e);select(pick(),e.shiftKey);
  };
  function cancel(){pressed=null;rubber.style.display='none';gizmo.enabled=true;orbit.enabled=!fly;cancelDrag();if(stroke){stroke=null;stage.load(stage.layout);markers();tell();}}
  function applySnap(){gizmo.setTranslationSnap(snap?snapSettings.move:null);gizmo.setRotationSnap(snap?snapSettings.turn*Math.PI/180:null);gizmo.setScaleSnap(snap?snapSettings.size:null);}
  function setProjection(next) {
    if(next===projection)return;
    const old=camera;camera=next==='ortho'?ortho:perspective;projection=next;
    camera.position.copy(old.position);camera.quaternion.copy(old.quaternion);orbit.object=camera;gizmo.camera=camera;resizeCamera();
  }
  function resizeCamera(){
    const aspect=innerWidth/Math.max(1,innerHeight);
    if(camera.isPerspectiveCamera)camera.aspect=aspect;
    else {camera.left=-span*aspect;camera.right=span*aspect;camera.top=span;camera.bottom=-span;}
    camera.updateProjectionMatrix();
  }
  function fit(keys=selection){
    let box=bounds(keys);if(box.isEmpty())box=bounds(itemRows().map(r=>r.key));if(box.isEmpty())box=new THREE.Box3(new THREE.Vector3(-5,-1,-5),new THREE.Vector3(5,3,5));
    const center=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
    const r=Math.max(.05,size.length()/2), dir=camera.position.clone().sub(orbit.target).normalize();if(!dir.lengthSq())dir.set(1,1,1).normalize();
    orbit.target.copy(center);camera.zoom=1;span=limit(r*1.3,.1,5000);const aspect=Math.max(.1,innerWidth/Math.max(1,innerHeight));const distance=limit(r/(Math.sin(Math.PI/6)*Math.min(1,aspect))*1.2,.15,9000);
    camera.position.copy(center).addScaledVector(dir,distance);orbit.update();resizeCamera();tell();
  }
  function navigate(m){
    if(m.view==='fit'){fit();return;}if(m.view==='world'){fit(itemRows().map(r=>r.key));return;}
    if(m.view==='fly'){fly=!fly;if(fly)setProjection('perspective');orbit.enabled=!fly;gizmo.enabled=!fly;flyKeys.clear();tell();return;}
    if(m.view==='perspective'){setProjection('perspective');orbit.update();tell();return;}
    if(m.view==='ortho'){setProjection('ortho');orbit.update();tell();return;}
    const dirs={top:[0,1,.001],front:[0,0,1],side:[1,0,0]};
    if(dirs[m.view]){fly=false;orbit.enabled=true;gizmo.enabled=true;setProjection('ortho');const d=Math.max(1,camera.position.distanceTo(orbit.target));camera.position.copy(orbit.target).addScaledVector(new THREE.Vector3(...dirs[m.view]).normalize(),d);orbit.update();tell();}
  }
  function restoreCamera(c){
    if(!c||![c.position,c.target].every(v=>Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000)))return;
    setProjection(c.projection==='ortho'?'ortho':'perspective');camera.position.fromArray(c.position);orbit.target.fromArray(c.target);
    if(projection==='ortho'){span=limit(Number(c.zoom)||20,.1,5000);camera.zoom=1;}else camera.zoom=limit(Number(c.zoom)||1,.1,10);orbit.update();resizeCamera();tell();
  }
  // A spot for something new: clear of the start point and of the other added things.
  function clearSpot(want, step, taken, shape) {
    const height=world.groundAt(want.x,want.z);
    return freeSpot(want,{start:stage.layout.spawn??opened,taken,step,shape,
      eye:{x:camera.position.x-orbit.target.x,z:camera.position.z-orbit.target.z},
      ok:(x,z)=>{const y=world.groundAt(x,z);return Number.isFinite(y)&&(!Number.isFinite(height)||Math.abs(y-height)<=3);}});
  }
  // Brings a new thing into view, keeping the camera's angle and distance.
  function reveal(key) {
    const o=target(key);if(!o)return;
    resizeCamera();camera.updateMatrixWorld();
    const p=o.position.clone().project(camera);
    if(p.z>=-1&&p.z<=1&&Math.abs(p.x)<=.9&&Math.abs(p.y)<=.9)return;
    const by=o.position.clone().sub(orbit.target);camera.position.add(by);orbit.target.add(by);orbit.update();tell();
  }
  const keys=e=>{
    if(!on)return;
    if(e.code==='Escape'){cancel();if(fly){fly=false;orbit.enabled=true;gizmo.enabled=true;flyKeys.clear();tell();}else select(null);return;}
    if(fly&&['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftLeft','ShiftRight'].includes(e.code)){e.preventDefault();flyKeys.add(e.code);return;}
    if(e.ctrlKey||e.metaKey){if(e.key==='z'||e.key==='y'){e.preventDefault();post('undo',{redo:e.key==='y'||e.shiftKey});}if(e.key==='d'){e.preventDefault();run({do:'copy'});}return;}
    const act={KeyW:['tool','move'],KeyE:['tool','turn'],KeyR:['tool','size'],Delete:['remove'],Backspace:['remove'],KeyF:['focus']}[e.code];
    if(act){e.preventDefault();run({do:act[0],tool:act[1]});}
  };
  const keyUp=e=>flyKeys.delete(e.code);
  function run(m){
    if(!on||!m||typeof m!=='object')return;
    safely(()=>{
      if(drag&&m.do==='load'||stroke&&m.do==='load'){waiting=m;return;}
      const at=orbit.target,spot={x:snap?round(Math.round(at.x/snapSettings.move)*snapSettings.move):round(at.x),z:snap?round(Math.round(at.z/snapSettings.move)*snapSettings.move):round(at.z)};
      if(m.do==='tool'&&(m.tool in TOOLS||m.tool in BRUSH)){tool=m.tool;orbit.mouseButtons.LEFT=tool in BRUSH?null:THREE.MOUSE.ROTATE;orbit.touches.ONE=tool in BRUSH?null:THREE.TOUCH.ROTATE;ring.visible=tool in BRUSH;select(selection);}
      else if(m.do==='snap'){snap=m.snap===true;applySnap();tell();}
      else if(m.do==='snap-settings'){for(const [k,lo,hi] of [['move',.01,100],['turn',1,180],['size',.01,10]])if(Number.isFinite(m[k]))snapSettings[k]=limit(m[k],lo,hi);applySnap();tell();}
      else if(m.do==='space'){space=m.space==='local'?'local':'world';select(selection);}
      else if(m.do==='radius'){radius=limit(Number(m.radius)||4,1,30);ring.scale.setScalar(radius);}
      else if(m.do==='select')select(Array.isArray(m.keys)?m.keys:m.key,m.add===true);
      else if(m.do==='focus')fit();
      else if(m.do==='navigate')navigate(m);
      else if(m.do==='camera')restoreCamera(m.camera);
      else if(m.do==='prefs'){if(typeof m.snap==='boolean')snap=m.snap;if(m.snapSettings&&typeof m.snapSettings==='object'){for(const [k,lo,hi] of [['move',.01,100],['turn',1,180],['size',.01,10]])if(Number.isFinite(m.snapSettings[k]))snapSettings[k]=limit(m.snapSettings[k],lo,hi);}space=m.space==='local'?'local':'world';applySnap();if(Array.isArray(m.locked))for(const k of m.locked.slice(0,1800))if(typeof k==='string'&&row(k))locked.add(k);if(Array.isArray(m.hidden))for(const k of m.hidden.slice(0,1800))if(typeof k==='string'&&row(k))hidden.add(k);syncVisibility();if(m.camera)restoreCamera(m.camera);if(Array.isArray(m.selection))select(m.selection);}
      else if(m.do==='lock'||m.do==='hide'){
        const k=typeof m.key==='string'?m.key:primary();if(!k||!row(k))return;
        const set=m.do==='lock'?locked:hidden;set.has(k)?set.delete(k):set.add(k);syncVisibility();select(selection);
      } else if(m.do==='add'){
        const l=stage.layout;if(tool in BRUSH)run({do:'tool',tool:'move'});
        if(m.what==='zone'){if((l.zones?.length??0)>=40)throw new Error('Zone capacity reached');const n=id();commit({...l,zones:[...(l.zones??[]),{id:n,name:'zone '+((l.zones?.length??0)+1),...spot,radius:3,does:'message',text:'You found it!'}]},['z:'+n]);}
        else if(m.what==='spawn')commit({...l,spawn:{...spot,r:l.spawn?.r??0}},['spawn']);
        else {if((l.added?.length??0)>=300)throw new Error('Object capacity reached');const n=id(),what=String(m.what),taken=standing(stage),free=clearSpot(spot,snap?snapSettings.move:undefined,taken,[{x:0,z:0,r:newReach(what,taken)}]);commit({...l,added:[...(l.added??[]),{id:n,what,...free,r:0,s:1,...(m.text?{text:String(m.text)}:{})}]},['a:'+n]);reveal('a:'+n);}
      }else if(m.do==='remove'&&selection.length&&selection.every(editable))commit(stage.changedMany(selection.map(key=>({key,patch:null}))),[]);
      else if(m.do==='copy'&&selection.length&&selection.every(k=>k.startsWith('a:')&&editable(k))){
        if((stage.layout.added?.length??0)+selection.length>300)throw new Error('Object capacity reached');
        // the whole group moves by one offset, so it keeps its arrangement
        const from=selection.map(k=>stage.read(k)),lead=from[0],taken=standing(stage);
        const to=clearSpot({x:round(lead.x+2),z:round(lead.z+2)},undefined,taken,from.map(a=>({x:a.x-lead.x,z:a.z-lead.z,r:taken.find(t=>t.id===a.id)?.r})));
        const copies=selection.map((k,i)=>({...stage.layout.added.find(a=>'a:'+a.id===k),id:id(),x:round(from[i].x+to.x-lead.x),z:round(from[i].z+to.z-lead.z)}));
        if(copies.some(c=>Math.abs(c.x)>2000||Math.abs(c.z)>2000))throw new Error('Copy would exceed world bounds');commit({...stage.layout,added:[...stage.layout.added,...copies]},copies.map(a=>'a:'+a.id));reveal('a:'+copies[0].id);
      }else if(m.do==='set'&&selection.length&&selection.every(editable)&&m.patch&&typeof m.patch==='object')commit(stage.changedMany(selection.map(key=>({key,patch:m.patch}))));
      else if(m.do==='reset'&&selection.length&&selection.every(editable))commit(stage.changedMany(selection.map(key=>({key,reset:true}))));
      else if((m.do==='align'||m.do==='ground')&&selection.length&&selection.every(editable)){
        const first=stage.read(primary());
        const patches=selection.map(key=>({key,patch:m.do==='ground'?{h:0}:m.axis==='x'?{x:first.x}:{z:first.z}}));
        commit(stage.changedMany(patches));
      }else if(m.do==='load'){restoreVisibility();stage.load(m.layout);markers();select(selection);post('layout',{layout:stage.layout});}
    });
  }
  return {
    get camera(){return camera;},overlay,run,get on(){return on;},
    open(){
      if(on)return;on=true;try{if(document.pointerLockElement)document.exitPointerLock?.();}catch{}document.body.append(surface);document.body.classList.add('editing');
      const {pos}=world.me;opened={x:pos.x,z:pos.z,r:world.me.yaw||0};camera.position.set(pos.x+9,pos.y+10,pos.z+13);orbit=new OrbitControls(camera,surface);orbit.target.copy(pos);orbit.maxPolarAngle=Math.PI/2;orbit.minDistance=.05;orbit.maxDistance=9000;
      orbit.addEventListener('end',()=>{if(on&&!drag)tell();});
      gizmo=new TransformControls(camera,surface);gizmo.addEventListener('dragging-changed',e=>{orbit.enabled=!e.value&&!fly;if(e.value)startDrag();else dropped();});
      gizmo.addEventListener('objectChange',dragged);overlay.add(gizmo.getHelper());
      surface.addEventListener('pointerdown',down);surface.addEventListener('pointermove',move);surface.addEventListener('pointerup',up);surface.addEventListener('pointercancel',cancel);
      window.addEventListener('keydown',keys);window.addEventListener('keyup',keyUp);window.addEventListener('blur',cancel);
      applySnap();ring.scale.setScalar(radius);markers();if(remembered)restoreCamera(remembered);run({do:'tool',tool});
    },
    close(){
      if(!on)return;remembered=cameraState();cancel();on=false;restoreVisibility();fly=false;flyKeys.clear();gizmo.detach();overlay.remove(gizmo.getHelper());gizmo.dispose();orbit.dispose();surface.remove();
      surface.removeEventListener('pointerdown',down);surface.removeEventListener('pointermove',move);surface.removeEventListener('pointerup',up);surface.removeEventListener('pointercancel',cancel);
      window.removeEventListener('keydown',keys);window.removeEventListener('keyup',keyUp);window.removeEventListener('blur',cancel);document.body.classList.remove('editing');
      if (!isolated) stage.finish();
      world.input.releaseAll();
    },
    render(renderer){
      resizeCamera();const now=performance.now(),dt=limit((now-lastTime)/1000,0,.05);lastTime=now;
      if(fly){const f=camera.getWorldDirection(new THREE.Vector3()),r=new THREE.Vector3().crossVectors(f,camera.up).normalize(),v=new THREE.Vector3();
        if(flyKeys.has('KeyW'))v.add(f);if(flyKeys.has('KeyS'))v.sub(f);if(flyKeys.has('KeyD'))v.add(r);if(flyKeys.has('KeyA'))v.sub(r);if(flyKeys.has('KeyE'))v.y++;if(flyKeys.has('KeyQ'))v.y--;
        camera.position.addScaledVector(v.normalize(),dt*flySpeed*(flyKeys.has('ShiftLeft')?3:1));orbit.target.copy(camera.position).addScaledVector(f,10);
      }else orbit.update();
      const box=bounds(selection);frame.visible=!box.isEmpty();if(frame.visible)frame.box.copy(box);
      renderer.render(world.scene,camera);renderer.autoClear=false;renderer.clearDepth();renderer.render(overlay,camera);renderer.autoClear=true;
    },
  };
}
