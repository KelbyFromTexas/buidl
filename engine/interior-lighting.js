// Opt-in, local-only interior practicals. Lighting follows the viewing camera, never simulation state.
// One bounded spotlight pool serves the fixtures; it is not one real light per corridor lamp.
const MAX_FIXTURES = 96;
const MAX_LIGHTS = 4;
const INTERVAL = 0.16;
const BUDGET = Object.freeze({low:2, balanced:3, high:4});
const SHADOW = Object.freeze({low:512, balanced:768, high:1024});
const STYLES = Object.freeze({
  fluorescent: {color:0xd8ecff, bulb:0xd7e7ec, housing:0x343b40, dims:[1.2,0.14,0.25], intensity:24, angle:1.08, range:10},
  warm:        {color:0xffcb91, bulb:0xffdaab, housing:0x403b31, dims:[0.34,0.18,0.34], intensity:28, angle:0.98, range:9},
  emergency:   {color:0xff6640, bulb:0xff805c, housing:0x422e2c, dims:[0.38,0.11,0.18], intensity:10, angle:1.10, range:7},
});
const clamp = (v,min,max,fallback) => Number.isFinite(v) ? Math.min(max,Math.max(min,v)) : fallback;
const vector = (value, fallback, bound) => {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) return [...fallback];
  return value.map(v=>Math.max(-bound,Math.min(bound,v)));
};
const color = (v,fallback) => Number.isInteger(v) && v >= 0 && v <= 0xffffff ? v : fallback;
const DEFAULT = Object.freeze({preset:'facility', ambient:0.36, sky:0xc6d5df, ground:0x45443f,
  fog:0.012, fogColor:0x293339, exposure:1, probe:true});

// Settings remain readable with no fixture in range. The same palette and probe are used on every tier.
export function createInteriorLighting(world) {
  const {THREE:T,scene,camera}=world;
  const records=new Map(), resources=new Map(), lights=[];
  const cameraAt=new T.Vector3(), previousCamera=new T.Vector3(Infinity,Infinity,Infinity);
  const position=new T.Vector3(), rotation=new T.Quaternion(), down=new T.Vector3(0,-1,0);
  let config={...DEFAULT}, group=null, hemisphere=null, fill=null, priorFog, madeFog, fogOwned=false;
  let roomProbe=null, priorExposure=null, usedExposure=null, nextId=0;
  let lastQuality='', lastBudget=0, elapsed=0, dirty=true, active=[];

  function init() {
    if (group) return;
    group=new T.Group(); group.name='facility: interior lighting';
    hemisphere=new T.HemisphereLight(config.sky,config.ground,config.ambient);
    hemisphere.name='facility: indirect room fill';
    // Low-level diffuse fill keeps objectives and silhouettes visible, independent of shadow support.
    fill=new T.AmbientLight(0xc8cbd0,config.ambient*0.28);
    group.add(hemisphere,fill);
    scene.add(group);
  }
  function clearProbe() {
    if(roomProbe&&scene.environment===roomProbe)world.surfaces?.environment?.(null);
    roomProbe=null;
  }
  function configure(options={}) {
    if(!options || typeof options!=='object') throw new TypeError('Interior lighting expects a settings object');
    if(options.preset !== undefined && options.preset !== 'facility') throw new RangeError('Unknown interior lighting preset');
    // A caller-provided color/number never enters a generated shader or unbounded resource argument.
    const next={preset:'facility',
      ambient:clamp(options.ambient,0.12,1.2,config.ambient),
      sky:color(options.sky,config.sky),ground:color(options.ground,config.ground),
      fog:clamp(options.fog,0,0.08,config.fog),fogColor:color(options.fogColor,config.fogColor),
      exposure:clamp(options.exposure,0.5,2,config.exposure),
      probe:typeof options.probe==='boolean'?options.probe:config.probe,
    };
    // A real prefiltered room probe lights metal even outside a direct practical. No runtime capture pass.
    if(next.probe && world.surfaces?.environment) roomProbe=world.surfaces.environment('facility');
    else clearProbe();
    init(); config=next;
    hemisphere.color.setHex(config.sky);hemisphere.groundColor.setHex(config.ground);hemisphere.intensity=config.ambient;
    fill.intensity=config.ambient*0.28;
    if(!fogOwned||scene.fog!==madeFog)priorFog=scene.fog;
    madeFog=config.fog>0?new T.FogExp2(config.fogColor,config.fog):null;
    scene.fog=madeFog;fogOwned=true;
    const currentExposure=world.graphics?.get?.().exposure;
    if(priorExposure===null||currentExposure!==usedExposure)priorExposure=Number.isFinite(currentExposure)?currentExposure:null;
    world.graphics?.configure?.({exposure:config.exposure});
    usedExposure=config.exposure;
    dirty=true;
    return api;
  }
  function shared(style) {
    if(resources.has(style))return resources.get(style);
    const p=STYLES[style], [x,y,z]=p.dims;
    const resource={
      hull:new T.BoxGeometry(x,y,z),
      bulb:new T.BoxGeometry(x*0.88,Math.min(0.035,y*0.3),z*0.72),
      housing:new T.MeshStandardMaterial({color:p.housing,roughness:0.62,metalness:0.55}),
      emit:new T.MeshStandardMaterial({color:p.bulb,emissive:p.color,emissiveIntensity:1.7,roughness:0.54,metalness:0}),
      off:new T.MeshStandardMaterial({color:0x727a7b,roughness:0.76,metalness:0}),
    };
    resources.set(style,resource);return resource;
  }
  function fixture(options={}) {
    if(records.size>=MAX_FIXTURES)throw new RangeError('Interior fixture limit: '+MAX_FIXTURES);
    const style=options.style??'fluorescent';
    if(!Object.hasOwn(STYLES,style))throw new RangeError('Unknown interior fixture: '+style);
    if(!group)configure();
    const p=STYLES[style], root=new T.Group();
    root.name='facility: '+style+' fixture';
    root.position.fromArray(vector(options.at,[0,2.8,0],1e4));
    const aim=new T.Vector3(...vector(options.direction,[0,-1,0],1));
    if(aim.lengthSq()<1e-8)aim.copy(down);
    root.quaternion.setFromUnitVectors(down,aim.normalize());
    let bulbMesh=null;
    const isOn=options.powered!==false;
    if(options.visible!==false) {
      const r=shared(style);
      const back=new T.Mesh(r.hull,r.housing);
      bulbMesh=new T.Mesh(r.bulb,isOn?r.emit:r.off);
      bulbMesh.position.y=-p.dims[1]/2-0.013;
      root.add(back,bulbMesh);
    }
    group.add(root);
    const record={id:++nextId,root,style,bulbMesh,enabled:isOn,
      color:options.visible===false?color(options.color,p.color):p.color, intensity:clamp(options.intensity,0,180,p.intensity),
      range:clamp(options.range,2,24,p.range),angle:clamp(options.angle,0.25,1.35,p.angle),
      shadow:options.shadow!==false,at:new T.Vector3(),direction:new T.Vector3(),score:0};
    records.set(root,record);dirty=true;
    return root;
  }
  function setPower(root,on) {
    const r=records.get(root);
    if(!r)return false;
    r.enabled=Boolean(on);
    if(r.bulbMesh){const material=shared(r.style);r.bulbMesh.material=r.enabled?material.emit:material.off;}
    dirty=true;
    for(const p of world.lightProbes??[])p.bake(); // the light it bounced has to go or come too
    return true;
  }
  /** Every powered fixture as a light of its own, for baking, and the pool that stands in for the nearest ones. */
  function lamps() {
    const all=[];
    for(const [root,r] of records) {
      if(!r.enabled||r.intensity===0||!root.parent)continue;
      const spot=r.lamp??=new T.SpotLight(0xffffff,0,10,1.08,0.66,2);
      root.getWorldPosition(spot.position);root.getWorldQuaternion(rotation);
      spot.target.position.copy(down).applyQuaternion(rotation).normalize().multiplyScalar(2).add(spot.position);
      spot.color.setHex(r.color);spot.intensity=r.intensity;spot.distance=r.range;spot.angle=r.angle;
      spot.updateMatrixWorld();spot.target.updateMatrixWorld();all.push(spot);
    }
    return {all,pool:lights};
  }
  function remove(root) {
    if(!records.delete(root))return false;
    root.removeFromParent();dirty=true;return true;
  }
  function pooledLight(index) {
    if(lights[index])return lights[index];
    const spot=new T.SpotLight(0xffffff,0,10,1.08,0.66,2);
    spot.name='facility: pooled practical '+index;
    spot.shadow.bias=-0.00018;
    spot.shadow.normalBias=0.035;
    spot.shadow.radius=2;
    spot.shadow.camera.near=0.15;
    lights[index]=spot;
    return spot;
  }
  function resizeShadow(spot,size) {
    const shadow=spot.shadow;
    if(shadow.mapSize.x===size&&shadow.mapSize.y===size)return;
    shadow.map?.dispose();shadow.map=null;
    shadow.mapPass?.dispose();shadow.mapPass=null;
    shadow.mapSize.set(size,size);shadow.needsUpdate=true;
  }

  function step(dt=0) {
    if(!group)return;
    // No scene traversal or rendering-resource allocation on the steady-state fast path.
    elapsed+=clamp(dt,0,1,0);
    const g=world.graphics?.get?.()??{}, tier=Object.hasOwn(BUDGET,g.tier)?g.tier:'balanced';
    // PreserveArt preferences keep the four-light composition across device tiers. Older
    // preferences reduce active light count, preserving fixture meshes, color and diffuse fill.
    const limit=g.preserveArt===true?MAX_LIGHTS:BUDGET[tier];
    const canShadow=g.shadows!==false, qualityKey=tier+'|'+canShadow+'|'+limit;
    camera.getWorldPosition(cameraAt);
    if(dt!==0&&!dirty&&qualityKey===lastQuality&&elapsed<INTERVAL&&cameraAt.distanceToSquared(previousCamera)<1)return;
    previousCamera.copy(cameraAt);elapsed=0;dirty=false;lastQuality=qualityKey;lastBudget=limit;
    const previous=new Set(active.map(r=>r.id)), candidates=[];
    for(const [root,r] of records) {
      if(!root.parent){records.delete(root);continue;}
      if(!r.enabled||r.intensity===0)continue;
      let ancestor=root;while(ancestor&&ancestor.visible&&ancestor!==scene)ancestor=ancestor.parent;
      if(ancestor!==scene||!scene.visible)continue;
      root.getWorldPosition(r.at);root.getWorldQuaternion(rotation);
      r.direction.copy(down).applyQuaternion(rotation).normalize();
      const distance=r.at.distanceToSquared(cameraAt);
      // A little switching hysteresis avoids visibly hopping between equal-distance fixtures.
      if(distance>(r.range+6)**2)continue;
      r.score=distance*(previous.has(r.id)?0.82:1);
      candidates.push(r);
    }
    candidates.sort((a,b)=>a.score-b.score||a.id-b.id);
    active=candidates.slice(0,limit);
    // Slot zero owns the one shadow pass. Only a genuinely selected shadow-capable
    // fixture can occupy it, so no extra shadow render happens for off-camera lamps.
    if(canShadow){
      const i=active.findIndex(r=>r.shadow);
      if(i>0){const r=active[i];active.splice(i,1);active.unshift(r);}
    }
    for(let i=0;i<MAX_LIGHTS;i++){
      if(i>=active.length){
        lights[i]?.removeFromParent();lights[i]?.target.removeFromParent();continue;
      }
      const r=active[i], light=pooledLight(i);
      if(light.parent!==group)group.add(light,light.target);
      // The pool is world-rooted. Models may be moved/parented and root transforms
      // are resolved without relying on the player's camera being at local origin.
      light.position.copy(group.worldToLocal(position.copy(r.at)));
      light.target.position.copy(group.worldToLocal(position.copy(r.at).addScaledVector(r.direction,2)));
      light.color.setHex(r.color);light.intensity=r.intensity;light.distance=r.range;light.angle=r.angle;
      light.castShadow=i===0&&canShadow&&r.shadow;
      if(light.castShadow)resizeShadow(light,SHADOW[tier]);
      light.target.updateMatrixWorld();
    }
  }
  function dispose() {
    for(const r of records.values())r.root.removeFromParent();
    records.clear();active=[];
    for(const light of lights){light.removeFromParent();light.target.removeFromParent();light.dispose();}
    lights.length=0;
    for(const r of resources.values())for(const owned of Object.values(r))owned.dispose();
    resources.clear();group?.removeFromParent();group=hemisphere=fill=null;
    clearProbe();
    if(fogOwned&&scene.fog===madeFog)scene.fog=priorFog;
    fogOwned=false;priorFog=madeFog=null;
    if(priorExposure!==null&&world.graphics?.get?.().exposure===usedExposure)world.graphics.configure({exposure:priorExposure});
    priorExposure=usedExposure=null;
    config={...DEFAULT};nextId=0;dirty=true;elapsed=0;lastBudget=0;lastQuality='';
    previousCamera.set(Infinity,Infinity,Infinity);
  }
  const api=Object.freeze({
    configure,fixture,setPower,remove,step,dispose,lamps,
    stats:()=>({configured:!!group,fixtures:records.size,active:active.length,limit:lastBudget,
      shadowLights:lights.filter(l=>l.parent&&l.castShadow).length,activeIds:active.map(r=>r.id),
      styles:active.map(r=>r.style)}),
  });
  return api;
}
