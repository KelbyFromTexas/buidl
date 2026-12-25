// Bounded box fracture. Only the current room host advances gameplay damage;
// guests receive compact HP/settled-fragment positions via ordinary thing sync.
// Cosmetic dust never determines collision, score or results.
const MAX_OBJECTS = 32, CHUNKS = 8, MAX_COORD = 1e6, MAX_HP = 10000;
const finite = Number.isFinite;
const coord = v => finite(v) && Math.abs(v) <= MAX_COORD;
const vector = (v, name) => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(coord)) throw new TypeError(`destruction: invalid ${name}`);
  return [...v];
};
const point = v => {
  const a = Array.isArray(v) ? v : v && [v.x, v.y, v.z];
  return Array.isArray(a) && a.length === 3 && a.every(coord) ? a : null;
};
const bounded = (v, lo, hi, name) => {
  if (!finite(v) || v < lo || v > hi) throw new RangeError(`destruction: invalid ${name}`);
  return v;
};
const round = v => Math.round(v * 100) / 100;
const hash = str => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

export function installDestruction(world, report = () => {}) {
  const T = world.THREE, entries = new Map(), targets = new Map();
  let disposed = false;
  const scratch = new T.Vector3(), cell = new T.Box3(), floorProbe = new T.Vector3(), landedBoxes = [];
  const authority = () => world.isHost === true && !world.spectating;
  const active = e => !e.dead && world.things.has(e.key) && !!e.root.parent;
  const config = o => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new TypeError('destruction: options must be an object');
    if (Object.keys(o).some(k => !['id','at','size','health','pieceHealth','color','impactThreshold','impactDamageScale','onFracture'].includes(k))) throw new TypeError('destruction: unknown option');
    if (typeof o.id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,72}$/.test(o.id)) throw new TypeError('destruction: stable id required (1–72 characters)');
    const at = vector(o.at ?? [0,1,0], 'at'), size = vector(o.size ?? [2,2,2], 'size');
    if (!size.every(x => x >= .25 && x <= 20)) throw new RangeError('destruction: size must be .25–20m on each axis');
    if (o.onFracture !== undefined && typeof o.onFracture !== 'function') throw new TypeError('destruction: onFracture must be a function');
    const health = bounded(o.health ?? 100,.01,MAX_HP,'health');
    return {id:o.id,at:at.map(round),size,health:round(health),pieceHealth:round(bounded(o.pieceHealth ?? Math.max(1,health / 4),.01,MAX_HP,'pieceHealth')),
      color:bounded(o.color ?? 0xbb9475,0,0xffffff,'color'),impactThreshold:bounded(o.impactThreshold ?? 12,.01,10000,'impactThreshold'),
      impactDamageScale:bounded(o.impactDamageScale ?? 1,0,100,'impactDamageScale'),onFracture:o.onFracture};
  };
  const validState = (e) => {
    const s=e.thing.state;
    if (![0,1].includes(s.fractured) || !finite(s.health) || s.health<0 || s.health>e.opts.health) return false;
    if (!s.fractured) return true;
    return s.health===0 && Array.isArray(s.hp) && s.hp.length===CHUNKS && s.hp.every(x=>finite(x)&&x>=0&&x<=e.opts.pieceHealth) &&
      Array.isArray(s.rest) && s.rest.length===CHUNKS*3 && s.rest.every(coord);
  };
  function markSolid(e, mesh, enable, part) {
    if (enable) {
      if (!world.solids.has(mesh)) world.addSolid(mesh);
      targets.set(mesh,{entry:e,part});
    } else {
      world.removeSolid(mesh);targets.delete(mesh);
    }
  }
  function dust(mesh,e,count) {
    if (world.headless || world.graphics?.reducedMotion) return;
    // Existing bounded particle pool. No per-fragment timer, network event or collider.
    mesh.getWorldPosition(scratch);
    world.burst(scratch,{count,size:Math.min(.3,Math.max(...e.opts.size)*.08),speed:2.5,life:.65,color:e.opts.color});
  }
  function project(e, fx=false) {
    if (!active(e) || !validState(e)) return;
    const s=e.thing.state, broken=s.fractured===1;
    // The root is a stable authored anchor, not a dynamic thing. It never
    // takes the interpolated transform of a remote or malformed thing state.
    if(e.root.position.x!==e.opts.at[0]||e.root.position.y!==e.opts.at[1]||e.root.position.z!==e.opts.at[2]||e.root.rotation.x||e.root.rotation.y||e.root.rotation.z||e.root.scale.x!==1||e.root.scale.y!==1||e.root.scale.z!==1){
      e.root.position.set(...e.opts.at);e.root.rotation.set(0,0,0);e.root.scale.setScalar(1);e.root.updateWorldMatrix(true,true);
    }
    // If the authored thing is hidden, it must not leave invisible solids.
    if(s.hidden){if(e.last){for(const m of [e.intact,...e.parts])markSolid(e,m,false,null);e.last=null;}return;}
    if(e.last?.fractured===s.fractured&&(!broken||s.hp.every((hp,i)=>hp===e.last.hp[i])&&s.rest.every((v,i)=>v===e.last.rest[i])))return;
    e.intact.visible=!broken;
    markSolid(e,e.intact,!broken,null);
    if(broken && e.last && !e.last.fractured && fx)dust(e.intact,e,22);
    for(let i=0;i<CHUNKS;i++){
      const m=e.parts[i], show=broken&&s.hp[i]>0;
      if (broken) {
        const local=[s.rest[i*3]-e.opts.at[0],s.rest[i*3+1]-e.opts.at[1],s.rest[i*3+2]-e.opts.at[2]];
        if(m.position.x!==local[0]||m.position.y!==local[1]||m.position.z!==local[2]) {
          markSolid(e,m,false,i);m.position.set(...local);m.updateWorldMatrix(true,true);
        }
      }
      // Secondary break releases that chunk's collider before drawing dust.
      if (!show && e.last?.fractured && e.last.hp[i]>0 && fx)dust(m,e,10);
      m.visible=show;markSolid(e,m,show,i);
    }
    e.last={fractured:s.fractured,hp:broken?[...s.hp]:[],rest:broken?[...s.rest]:[]};
  }
  /** The host computes each landing once. The guests use those exact positions.
   * Fragments are settled blocking debris, not independent rigid bodies. */
  function land(e) {
    const out=[], hp=[], opts=e.opts, [x,y,z]=opts.at, [w,h,d]=opts.size, [cw,ch,cd]=e.partSize;
    landedBoxes.length=0;
    const blockers=[];
    // Only once per fracture; a pathological authored collision field cannot
    // make the host scan unbounded geometry for every candidate.
    for(const [mesh,box] of world.solids){if(targets.get(mesh)?.entry!==e){blockers.push(box);if(blockers.length>8192)break;}}
    const seed=hash(opts.id), twist=(seed%360)*Math.PI/180;
    // Keep the bounded fracture solver out of the normal frame loop. Reject
    // candidates intersecting terrain, walls or other settled fragments.
    for(let i=0;i<CHUNKS;i++){
      let chosen=null;
      for(let attempt=0;attempt<5&&blockers.length<=8192;attempt++){
        const a=twist+(i+attempt*.375)*Math.PI/4, r=Math.max(w,d)*(.75+.40*attempt)+.10;
        const px=round(x+Math.cos(a)*r), pz=round(z+Math.sin(a)*r);
        if(!coord(px)||!coord(pz)) continue;
        const heights=[];
        for(const dx of [-cw*.5,cw*.5])for(const dz of [-cd*.5,cd*.5])heights.push(world.groundAt(px+dx,pz+dz));
        if(!heights.every(finite))continue;
        const py=Math.ceil((Math.max(...heights)+ch*.5+.015)*100)/100;
        if(!coord(py)||Math.abs(py-y)>Math.max(25,h*2))continue;
        floorProbe.set(px,py,pz);cell.setFromCenterAndSize(floorProbe,e.partBounds);
        const overlaps = other=>cell.min.x<other.max.x-.005&&cell.max.x>other.min.x+.005&&cell.min.y<other.max.y-.005&&cell.max.y>other.min.y+.005&&cell.min.z<other.max.z-.005&&cell.max.z>other.min.z+.005;
        if(landedBoxes.some(overlaps))continue;
        if(blockers.some(overlaps))continue;
        chosen=[px,py,pz];landedBoxes.push(cell.clone());break;
      }
      // Tight interiors may have no valid landing; the inaccessible piece
      // crumbles cosmetically instead of introducing an invisible wall.
      out.push(...(chosen??opts.at));hp.push(chosen?opts.pieceHealth:0);
    }
    landedBoxes.length=0;
    return {out,hp};
  }
  function notify(e,piece) {
    try { e.opts.onFracture?.({id:e.opts.id,piece,remaining:e.handle.remaining,object:piece===null?e.intact:e.parts[piece]},world); } catch (error) { report(error); }
  }
  function hit(e,damage,piece=null) {
    if(!authority()||!active(e)||!validState(e)||!finite(damage)||damage<.01||damage>MAX_HP)return false;
    const s=e.thing.state;
    if(!s.fractured){
      if(piece!==null)return false;
      s.health=Math.max(0,round(s.health-damage));
      if(s.health===0){
        const {out,hp}=land(e);
        Object.assign(s,{fractured:1,hp,rest:out});project(e,true);notify(e,null);
      }
      return true;
    }
    if(!Number.isInteger(piece)||piece<0||piece>=CHUNKS||s.hp[piece]===0)return false;
    s.hp[piece]=Math.max(0,round(s.hp[piece]-damage));
    if(s.hp[piece]===0){project(e,true);notify(e,piece);}
    return true;
  }
  function release(e, removeThing=true) {
    if(e.dead)return;
    e.dead=true;entries.delete(e.opts.id);
    for(const m of [e.intact,...e.parts])markSolid(e,m,false,null);
    if (removeThing && world.things.has(e.key)) world.removeThing(e.key);
    e.root.removeFromParent();e.intactGeo.dispose();e.partGeo.dispose();e.material.dispose();
  }
  function box(o={}) {
    if(disposed)throw new Error('destruction: world disposed');
    const opts=config(o), key='destruction:'+opts.id;
    if(entries.has(opts.id)||world.things.get(key))throw new Error('destruction: duplicate id');
    if(entries.size>=MAX_OBJECTS)throw new RangeError(`destruction: maximum ${MAX_OBJECTS} objects per world`);
    const root=new T.Group();root.name=key;root.position.set(...opts.at);
    const material=new T.MeshStandardMaterial({color:opts.color,roughness:.76});
    const intactGeo=new T.BoxGeometry(...opts.size),partSize=opts.size.map(x=>x*.45),partGeo=new T.BoxGeometry(...partSize);
    const mesh=(g,name)=>{const m=new T.Mesh(g,material);m.name=name;m.castShadow=m.receiveShadow=true;root.add(m);return m;};
    const intact=mesh(intactGeo,key+':intact'),parts=Array.from({length:CHUNKS},(_,i)=>mesh(partGeo,key+':'+i));
    parts.forEach(x=>x.visible=false);
    const thing=world.thing(key,{make:()=>root,state:{x:opts.at[0],y:opts.at[1],z:opts.at[2],yaw:0,health:opts.health,fractured:0}});
    const e={opts,key,root,intact,parts,material,intactGeo,partGeo,partSize,partBounds:new T.Vector3(...partSize),thing,last:null,dead:false,handle:null};
    const handle=Object.freeze({id:opts.id,object:root,
      get health(){return validState(e)?thing.state.health:null;},get fractured(){return validState(e)&&thing.state.fractured===1;},
      get remaining(){return validState(e)&&thing.state.fractured===1?thing.state.hp.filter(x=>x>0).length:0;},
      get parts(){return Object.freeze(parts.map((object,i)=>Object.freeze({index:i,object,health:validState(e)&&thing.state.fractured===1?thing.state.hp[i]:0})));},
      damage:(amount,piece=null)=>hit(e,amount,piece),
      // Explicit gameplay reset, only by the room host (e.g. a new match).
      reset(){if(!authority()||!active(e))return false;delete thing.state.hp;delete thing.state.rest;Object.assign(thing.state,{health:opts.health,fractured:0});e.last=null;project(e);return true;},
      // Disposal is local lifecycle. All players should call it during world teardown, not a network event.
      dispose:()=>release(e),
    });
    e.handle=handle;entries.set(opts.id,e);project(e);return handle;
  }
  /** For a contact validated by existing host gameplay or host physics. No
   * `world.on` / `onAct` guest messages can invoke this API. */
  function impact(mesh,amount) {
    const hitbox=targets.get(mesh);
    return !!hitbox&&hit(hitbox.entry,amount,hitbox.part);
  }
  function impactAt(at,amount,tolerance=.06) {
    const a=point(at);
    if(!authority()||!a||!finite(tolerance)||tolerance<0||tolerance>.5)return false;
    scratch.set(...a);
    // Stable insertion order tie-break. Only one matching target per hit.
    let best=null, distance=Infinity;
    for(const [mesh,target] of targets){
      const b=world.solids.get(mesh);if(!b)continue;
      const d=b.distanceToPoint(scratch);
      if(d<=tolerance&&d<distance){best=target;distance=d;}
    }
    return !!best&&hit(best.entry,amount,best.part);
  }
  function physicsImpact(mesh,impulse) {
    const t=targets.get(mesh);
    if(!t||!finite(impulse)||impulse<t.entry.opts.impactThreshold)return false;
    return impact(mesh,Math.min(MAX_HP,(impulse-t.entry.opts.impactThreshold)*t.entry.opts.impactDamageScale));
  }
  function projectAll(fx=false){
    for(const e of entries.values()){
      if(active(e))project(e,fx);
      // The editor's removeThing may be undone. Remove the solids now, but
      // keep owned resources until explicit disposal or world teardown.
      else if(e.last){for(const m of [e.intact,...e.parts])markSolid(e,m,false,null);e.last=null;}
    }
  }
  world.onFrame(()=>projectAll(true));
  return Object.freeze({box,impact,impactAt,physicsImpact,hasCollider:mesh=>targets.has(mesh),project:()=>projectAll(),
    get hasColliders(){return targets.size>0;},stats:()=>Object.freeze({objects:entries.size,colliders:targets.size,maxObjects:MAX_OBJECTS,maxPiecesPerObject:CHUNKS}),
    dispose(){if(disposed)return;disposed=true;for(const e of entries.values())release(e);}});
}
