// Decorative effects only. These never advance the gameplay RNG or register colliders.
// Continuous emitters use one point draw each; all contact rings share one transient mesh.
import { describe } from './materials.js';
const PRESETS = {
  fire:    [0xff8a2a, 60, .9, 2.2, .5, -1.5, .35, true],
  smoke:   [0x9a9aa6, 14, 3, 1.2, .4, -.3, .9, false],
  snow:    [0xffffff, 90, 6, .2, 18, 1, .14, false],
  rain:    [0x9fc9ff, 200, 1.2, .1, 18, 26, .08, false],
  sparkle: [0xffe27a, 24, 1.4, 1, 1.2, 0, .16, true],
  embers:  [0xffb05c, 14, 2.1, 1.1, 1.8, -.28, .1, true],
  mist:    [0xcbdae0, 7, 4, .22, 4, 0, 1.7, false],
};
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const number = (v, fallback, min, max) => clamp(Number.isFinite(Number(v)) ? Number(v) : fallback, min, max);
const smooth = t => { t = clamp(t, 0, 1); return t*t*(3-2*t); };
const MAX_POINTS = 4800, MAX_MANY = 120_000, MAX_EMITTERS = 48, RING_LIMIT = 16, SEGMENTS = 32, RAYS = 6;

// White mask and straight alpha. Linear filtering prevents the little procedural sprites
// from becoming pixel squares. No external textures, special blend passes or WebGL hooks.
function stamp(THREE, kind) {
  const n = 40, pixels = new Uint8Array(n*n*4);
  for (let y=0; y<n; y++) for (let x=0; x<n; x++) {
    const u = (x+.5)*2/n-1, v = (y+.5)*2/n-1, r = Math.hypot(u,v);
    let a;
    if (kind === 'rain') {
      a = smooth(1-Math.abs(u+.19*v)*8) * smooth((1-Math.abs(v))*2.7) * (.65+.35*v);
    } else if (kind === 'smoke' || kind === 'mist') {
      const lobe = .07*Math.sin(3*u+2*v)*Math.cos(6*v-3*u) + .04*Math.sin(7*u+v);
      a = smooth((1-r+lobe)/.85)*.8;
    } else if (kind === 'fire') {
      const radius = Math.hypot(u/(.74-.22*v), (v+.1)*1.12);
      a = smooth((1-radius)*1.5);
    } else if (kind === 'sparkle') {
      const cross = Math.exp(-14*Math.min(Math.abs(u), Math.abs(v))) * smooth(1-r);
      a = Math.max(cross, smooth(1-r*2.7));
    } else {
      a = smooth((1-r)*(kind === 'snow' ? 1.8 : 1.2));
    }
    const i = 4*(y*n+x);
    pixels[i] = pixels[i+1] = pixels[i+2] = 255; pixels[i+3] = Math.round(255*clamp(a, 0, 1));
  }
  const texture = new THREE.DataTexture(pixels, n, n);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createParticleFx(world, vec) {
  const {THREE} = world, stamps = new Map(), stops = new Set();
  let allocated = 0, many = 0, pool = null;
  const density = () => world.graphics?.reducedMotion ? .2 : world.graphics?.tier === 'low' ? .46 : world.graphics?.tier === 'balanced' ? .74 : 1;
  function retain(kind) {
    let entry = stamps.get(kind);
    if (!entry) stamps.set(kind, entry = { map:stamp(THREE, kind), refs:0 });
    entry.refs++;
    return entry.map;
  }
  function release(kind) {
    const entry = stamps.get(kind);
    if (--entry.refs === 0) { entry.map.dispose(); stamps.delete(kind); }
  }

  function emitter(kind='sparkle', options={}) {
    if (!Object.hasOwn(PRESETS, kind)) kind = 'sparkle';
    const [c, r, l, s, sp, g, sz, gl] = PRESETS[kind];
    const at = vec(options.at);
    const collider=typeof options.collider?.blocksSegment==='function'?options.collider:null;
    const gpu = world.renderer?.isWebGPURenderer === true, lots = gpu && !collider && options.many === true;
    const rate = number(options.rate,r,1,lots ? 40_000 : 400), life = number(options.life,l,.05,30);
    const speed = number(options.speed,s,-100,100), spread = number(options.spread,sp,0,200);
    const gravity = number(options.gravity,g,-100,100), size = number(options.size,sz,.005,40);
    const count = lots ? Math.min(60_000, Math.ceil(rate*life)+1, MAX_MANY-many) : Math.min(600, Math.ceil(rate*life), MAX_POINTS-allocated);
    let stopped = false;
    if (!count || stops.size >= MAX_EMITTERS) {
      // No scheduler, texture, typed arrays or scene node when the world budget is full.
      const geo = new THREE.BufferGeometry(), object = new THREE.Points(geo);
      return { at, object, stop() { if (!stopped) { stopped=true; geo.dispose(); object.material.dispose(); } } };
    }
    if (lots) many += count; else allocated += count;
    const smoke = kind==='mist'||kind==='smoke', fire = kind==='fire'||kind==='embers';
    const pointSize = kind === 'rain' ? size*3.4 : size;
    const free = () => { if (lots) many -= count; else allocated -= count; };
    if (gpu && !collider) return onCard();
    const pos = new Float32Array(count*3), rgba = new Float32Array(count*4);
    const velocity = new Float32Array(count*3), age = new Float32Array(count);
    // WebGPU has no sized points: there each particle is one instance of a square (see webgpu.js)
    const Attribute = gpu ? THREE.InstancedBufferAttribute : THREE.BufferAttribute;
    const position = new Attribute(pos,3).setUsage(THREE.DynamicDrawUsage);
    const color = new Attribute(rgba,4).setUsage(THREE.DynamicDrawUsage);
    const geo = gpu ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
    if (gpu) {
      geo.setAttribute('position', new THREE.Float32BufferAttribute([-.5,-.5,0, .5,-.5,0, .5,.5,0, -.5,.5,0],3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1, 0,1],2));
      geo.setIndex([0,1,2, 0,2,3]);
    }
    geo.setAttribute(gpu ? 'pointAt' : 'position', position); geo.setAttribute(gpu ? 'pointColor' : 'color',color);
    const show = n => { if (gpu) geo.instanceCount = n; else geo.setDrawRange(0,n); };
    show(0);
    const mat = new THREE[gpu ? 'MeshBasicMaterial' : 'PointsMaterial']({ ...(gpu ? {} : { size:pointSize, vertexColors:true }), map:retain(kind),
      color:options.color ?? c, transparent:true, opacity:.85, depthWrite:false,
      blending:(options.glow ?? gl) ? THREE.AdditiveBlending : THREE.NormalBlending });
    if (gpu) describe(mat, 'pointsCPU', { size:{ value:pointSize } });
    const object = gpu ? new THREE.Mesh(geo,mat) : new THREE.Points(geo,mat); object.frustumCulled = false;
    if (gpu) object.raycast = () => {};
    let owed=0, next=0, used=0, last=world.time;
    const cancel = world.every(.05, () => {
      const dt = clamp(world.time-last,0,.1); last=world.time;
      const reduced = !!world.graphics?.reducedMotion;
      for (owed += rate*dt*density(); owed>=1; owed--) {
        const i = used<count ? used++ : next++%count;
        const j = i*3;
        const speedScale = reduced ? .35 : 1;
        velocity[j] = (Math.random()-.5)*speed*speedScale;
        velocity[j+1] = speed*(.5+Math.random())*speedScale;
        velocity[j+2] = (Math.random()-.5)*speed*speedScale;
        pos[j] = at.x + (Math.random()-.5)*spread; pos[j+1] = at.y+(spread>5?10:0);
        pos[j+2] = at.z + (Math.random()-.5)*spread; age[i]=0;
      }
      for (let i=0; i<used; i++) {
        const j=i*3, k=i*4, t = (age[i]+=dt)/life;
        if (t>=1) {
          // Compact live slots so low-density tiers do not shade transparent dead
          // points after a long-running session. Public handles carry no particle IDs.
          --used;
          if (i<used) {
            pos.copyWithin(j,used*3,used*3+3); velocity.copyWithin(j,used*3,used*3+3);
            age[i]=age[used]; i--;
          }
          continue;
        }
        const previous=collider?[pos[j],pos[j+1],pos[j+2]]:null;
        const sway = !reduced && (smoke || kind==='snow' || kind==='embers') ? Math.sin(world.time*1.8 + i*2.39)*.35 : 0;
        velocity[j+1] -= gravity*dt*(reduced ? .18:1);
        pos[j] += (velocity[j]+sway+(kind==='rain' ? .5:0))*dt;
        pos[j+1] += velocity[j+1]*dt; pos[j+2] += velocity[j+2]*dt;
        if(collider&&collider.blocksSegment(previous,[pos[j],pos[j+1],pos[j+2]])){
          --used;
          if(i<used){pos.copyWithin(j,used*3,used*3+3);velocity.copyWithin(j,used*3,used*3+3);age[i]=age[used];i--;}
          continue;
        }
        const heat = fire ? (1-t)*(1-t)*.74 : 0;
        // Relative intensities preserve the original, live-editable material.color.
        // A warm core cools to the requested tint without requiring a second draw.
        rgba[k] = 1+heat*.2;
        rgba[k+1] = 1+heat*2;
        rgba[k+2] = 1+heat*3;
        const fade = smooth(t*(smoke?6:16))*(1-smooth((t-.48)/.52));
        rgba[k+3] = fade * (kind==='mist' ? .26:smoke ? .57:1) * (reduced ? .72:1);
      }
      show(used);
      if (used) {
        position.clearUpdateRanges(); position.addUpdateRange(0,used*3);
        color.clearUpdateRanges(); color.addUpdateRange(0,used*4);
        position.needsUpdate=true; color.needsUpdate=true;
      }
    });
    function stop() {
      if (stopped) return;
      stopped=true; cancel(); world.remove(object); geo.dispose(); mat.dispose(); release(kind);
      free(); stops.delete(stop);
    }
    world.add(object); stops.add(stop);
    return {at, object, stop};

    /** Each particle is written once, when it begins: where, when and how it leaves. The rest follows from its age. */
    function onCard() {
      const from = new THREE.InstancedBufferAttribute(new Float32Array(count*4),4), way = new THREE.InstancedBufferAttribute(new Float32Array(count*4),4);
      from.array.fill(-1e6); // a birth long ago: not alive
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([-.5,-.5,0, .5,-.5,0, .5,.5,0, -.5,.5,0],3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1, 0,1],2));
      geo.setIndex([0,1,2, 0,2,3]);
      geo.setAttribute('pointFrom', from); geo.setAttribute('pointWay', way); geo.instanceCount = 0;
      const mat = new THREE.MeshBasicMaterial({ map:retain(kind), color:options.color ?? c, transparent:true, opacity:.85, depthWrite:false,
        blending:(options.glow ?? gl) ? THREE.AdditiveBlending : THREE.NormalBlending });
      const time = { value:0 }, start = world.time;
      describe(mat, 'points', { size:{ value:pointSize }, time,
        path:{ value:new THREE.Vector4(life, gravity, smoke || kind==='snow' || kind==='embers' ? .35 : 0, kind==='rain' ? .5 : 0) },
        look:{ value:new THREE.Vector4(fire ? .74 : 0, smoke ? 6 : 16, kind==='mist' ? .26 : smoke ? .57 : 1, 0) } });
      const object = new THREE.Mesh(geo,mat); object.frustumCulled = false; object.raycast = () => {};
      object.onBeforeRender = () => { time.value = world.time-start; };
      let owed=0, next=0, last=world.time, stopped=false;
      const cancel = world.every(.05, () => {
        const dt = clamp(world.time-last,0,.1); last=world.time;
        const still = world.graphics?.reducedMotion ? .35 : 1, n = Math.min(count, Math.floor(owed += rate*dt*density()));
        owed -= Math.floor(owed);
        if (!n) return;
        const first = next;
        for (let k=0; k<n; k++, next=(next+1)%count) {
          const j = next*4;
          from.array[j] = at.x + (Math.random()-.5)*spread; from.array[j+1] = at.y+(spread>5?10:0); from.array[j+2] = at.z + (Math.random()-.5)*spread;
          from.array[j+3] = world.time-start-dt*(n-1-k)/n; // spread over the time since the last look, or many would come in puffs
          way.array[j] = (Math.random()-.5)*speed*still; way.array[j+1] = speed*(.5+Math.random())*still; way.array[j+2] = (Math.random()-.5)*speed*still;
          way.array[j+3] = still<1 ? 1 : 0;
        }
        geo.instanceCount = Math.max(geo.instanceCount, Math.min(count, first+n));
        for (const a of [from,way]) {
          a.clearUpdateRanges(); a.addUpdateRange(first*4,Math.min(n,count-first)*4);
          if (first+n>count) a.addUpdateRange(0,(first+n-count)*4);
          a.needsUpdate = true;
        }
      });
      function stop() {
        if (stopped) return;
        stopped=true; cancel(); world.remove(object); geo.dispose(); mat.dispose(); release(kind); free(); stops.delete(stop);
      }
      world.add(object); stops.add(stop);
      return {at, object, stop};
    }
  }

  // Expanding thin contact ripple and tapered radial sparks at the supplied floor height.
  // Fixed geometry and vertex colors keep overlapping accents in one draw call.
  function makePool() {
    const geo = new THREE.BufferGeometry();
    const capacity = RING_LIMIT*(SEGMENTS+RAYS)*6;
    const position = new THREE.BufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.BufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position',position); geo.setAttribute('color',color); geo.setDrawRange(0,0);
    const mat = new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,
      blending:THREE.AdditiveBlending,side:THREE.DoubleSide, forceSinglePass:true});
    const mesh = new THREE.Mesh(geo,mat); mesh.frustumCulled=false; mesh.name='Contact accents';
    const events = new Set();
    const stop = () => { cancel(); events.clear(); world.remove(mesh); geo.dispose(); mat.dispose(); pool=null; };
    function redraw() {
      const reduced = !!world.graphics?.reducedMotion;
      let n=0;
      for (const e of events) {
        const t=clamp((world.time-e.start)/e.life,0,1);
        if (t>=1) { events.delete(e); continue; }
        const {x,y,z}=e.at, radius=e.radius, c=e.color, segments = world.graphics?.tier === 'low' ? 16 : SEGMENTS;
        const outer=radius*(reduced ? .5:.22+.78*(1-(1-t)*(1-t)));
        const inner=outer*(reduced ? .91:.86+.1*t), alpha=(1-t)*(reduced ? .35:.82);
        function vertex(a,r,h,opacity) {
          position.setXYZ(n,x+r*Math.cos(a),y+.025+h,z+r*Math.sin(a));
          color.setXYZW(n++,c.r,c.g,c.b,opacity);
        }
        for (let i=0; i<segments; i++) {
          const a=i/segments*Math.PI*2, b=(i+1)/segments*Math.PI*2;
          vertex(a,inner,0,alpha); vertex(b,inner,0,alpha); vertex(b,outer,0,0);
          vertex(a,inner,0,alpha); vertex(b,outer,0,0); vertex(a,outer,0,0);
        }
        if (!reduced && world.graphics?.tier!=='low') for (let i=0;i<RAYS;i++) {
          const a=e.angle+i/RAYS*Math.PI*2, r=outer*(.65+.13*(i%3)), h=radius*Math.sin(t*Math.PI)*(.18+.1*(i%3));
          vertex(a-.055,r,h,0); vertex(a+.055,r,h,0); vertex(a,r+.24*radius,h+.1*radius,alpha);
        }
      }
      if (!events.size) { stop(); return; }
      geo.setDrawRange(0,n); position.clearUpdateRanges(); position.addUpdateRange(0,n*3);
      color.clearUpdateRanges(); color.addUpdateRange(0,n*4); position.needsUpdate=true; color.needsUpdate=true;
    }
    const cancel = world.every(.05,redraw);
    world.add(mesh);
    return {mesh,events,stop,redraw};
  }
  function impact({at, color=0xffb254, radius=1.25, duration=.42}={}) {
    const e = {at:vec(at), color:new THREE.Color(color), radius:number(radius,1.25,.05,20),
      start:world.time, life:number(duration,.42,.1,2), angle:Math.random()*Math.PI*2};
    const p = pool ??= makePool();
    const limit = world.graphics?.reducedMotion ? 2 : world.graphics?.tier==='low'?4:RING_LIMIT;
    while (p.events.size>=limit) p.events.delete(p.events.values().next().value);
    const first = !p.events.size;
    p.events.add(e);
    if (first) p.redraw();
    return {stop() { if (p.events.delete(e) && !p.events.size) p.stop(); }};
  }
  // A camera-facing ribbon follows a moving world-space point. Samples live in a
  // ring buffer; standing still ages the trail out rather than stacking quads.
  function trail({at:origin, follow, color=0x8ddcff, width=.12, duration=.55}={}) {
    const at=vec(origin), tint=new THREE.Color(color), samples=32;
    const geo=new THREE.BufferGeometry();
    const mat=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,
      side:THREE.DoubleSide,forceSinglePass:true,blending:THREE.AdditiveBlending});
    const object=new THREE.Mesh(geo,mat); object.frustumCulled=false; object.name='Motion trail';
    let stopped=false;
    if (stops.size>=MAX_EMITTERS) return {at,object,stop() {
      if (!stopped) { stopped=true; geo.dispose(); mat.dispose(); }
    }};
    const lifetime=number(duration,.55,.1,1.4), half=number(width,.12,.005,3)*.5;
    const xyz=new Float32Array(samples*3), times=new Float64Array(samples);
    const pos=new THREE.BufferAttribute(new Float32Array(samples*2*3),3).setUsage(THREE.DynamicDrawUsage);
    const rgba=new THREE.BufferAttribute(new Float32Array(samples*2*4),4).setUsage(THREE.DynamicDrawUsage);
    const indices=[];
    for (let i=0;i<samples-1;i++) { const k=i*2; indices.push(k,k+1,k+2,k+1,k+3,k+2); }
    geo.setAttribute('position',pos); geo.setAttribute('color',rgba); geo.setIndex(indices); geo.setDrawRange(0,0);
    const here=new THREE.Vector3(), tangent=new THREE.Vector3(), view=new THREE.Vector3(), side=new THREE.Vector3();
    let count=0, start=0;
    function tick() {
      const now=world.time, low=world.graphics?.tier==='low';
      if (world.graphics?.reducedMotion) { count=0;geo.setDrawRange(0,0);return; }
      if (follow?.getWorldPosition) follow.getWorldPosition(at);
      while(count && now-times[start]>lifetime){start=(start+1)%samples;count--;}
      const last=(start+count+samples-1)%samples;
      here.fromArray(xyz,last*3);
      if (!count || here.distanceToSquared(at)>.0004 && (!low || now-times[last]>=.09)) {
        if (count===samples){start=(start+1)%samples;count--;}
        const slot=(start+count++)%samples; at.toArray(xyz,slot*3); times[slot]=now;
      }
      geo.setDrawRange(0,Math.max(0,count-1)*6);
      if (count<2) return;
      for (let i=0;i<count;i++) {
        const slot=(start+i)%samples, a=(start+Math.max(0,i-1))%samples, b=(start+Math.min(count-1,i+1))%samples;
        const life=clamp(1-(now-times[slot])/lifetime,0,1);
        here.fromArray(xyz,slot*3);
        tangent.set(xyz[b*3]-xyz[a*3],xyz[b*3+1]-xyz[a*3+1],xyz[b*3+2]-xyz[a*3+2]);
        view.copy(world.camera?.position ?? here).sub(here);
        side.crossVectors(tangent,view);
        if (side.lengthSq()<1e-12) {
          side.set(-tangent.z,0,tangent.x); if(side.lengthSq()<1e-12)side.set(1,0,0);
        }
        side.normalize().multiplyScalar(half*life);
        pos.setXYZ(i*2,here.x-side.x,here.y-side.y,here.z-side.z);
        pos.setXYZ(i*2+1,here.x+side.x,here.y+side.y,here.z+side.z);
        rgba.setXYZW(i*2,tint.r,tint.g,tint.b,.58*life*life); rgba.setXYZW(i*2+1,tint.r,tint.g,tint.b,.58*life*life);
      }
      pos.needsUpdate=rgba.needsUpdate=true;
    }
    const cancel=world.every(.05,tick);
    function stop() {
      if (stopped) return;
      stopped=true;stops.delete(stop);cancel();world.remove(object);geo.dispose();mat.dispose();
    }
    world.add(object);stops.add(stop);tick();
    return {at,object,stop};
  }
  function dispose() { for (const stop of stops) stop(); pool?.stop(); }
  return {emitter, impact, trail, dispose};
}
