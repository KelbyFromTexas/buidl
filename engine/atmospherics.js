// Opt-in display-only atmosphere. Single-scattering-inspired analytic sky,
// bounded procedural clouds, approximate height haze and dielectric water.
// No scene capture, raymarching, extra render targets, simulation or randomness.
const LIMITS=Object.freeze({water:24,materials:128,particles:720});
const WEATHER_BUDGET=Object.freeze({low:160,balanced:360,high:720});
const WEATHER_SPAN=Object.freeze([36,24,36]);
const defaults=Object.freeze({sunElevation:28,sunAzimuth:35,turbidity:2,cloudCover:.35,wind:.02,
  fogDensity:.004,fogHeight:35,fogBase:0,fogColor:0xb3c6d1});
const clamp=(value,min,max,fallback)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
const mod=(n,v)=>((n%v)+v)%v;
const hex=(v,fallback)=>Number.isInteger(v)&&v>=0&&v<=0xffffff?v:fallback;
const vec=(v,fallback)=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)?v.map(n=>clamp(n,-10000000,10000000,0)):[...fallback];
const SKY=`
uniform vec3 sun;
uniform float haze,cover,phase,detail;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise2(vec2 p){vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
vec3 clearSky(vec3 d){
  float y=max(d.y,.0), h=max(sun.y,.0), mu=clamp(dot(d,sun),-1.,1.);
  // Optical path grows toward the horizon. Rayleigh wavelength dependence
  // and an anisotropic Henyey-Greenstein aerosol phase approximate scattering.
  float mass=1./max(.10,y+.12), sunMass=1./max(.13,h+.08);
  vec3 beta=vec3(.065,.15,.34); float mie=.012*haze;
  vec3 sunColor=exp(-(beta+mie)*sunMass*.54);
  vec3 transmission=exp(-(beta+mie)*mass);
  float ray=.75*(1.+mu*mu); float g=.76;
  float aerosol=(1.-g*g)/pow(max(.055,1.+g*g-2.*g*mu),1.5);
  float day=smoothstep(-.18,.045,sun.y);
  vec3 scatter=(1.-transmission)*(beta*ray+mie*aerosol)/(beta+mie)*sunColor;
  // Preserve blue zenith and a soft warm horizon, even at dusk.
  vec3 base=mix(vec3(.012,.02,.055),vec3(.035,.10,.26),day);
  vec3 sky=base+scatter*day*.82;
  sky+=vec3(1.,.27,.07)*exp(-y*8.)*exp(-abs(sun.y)*9.)*.22;
  float disk=smoothstep(cos(.012),cos(.0047),mu)*smoothstep(-.045,.015,sun.y);
  sky+=sunColor*disk*7.;
  return sky;
}
vec3 cloudySky(vec3 d){
  vec3 c=clearSky(d);
  if(cover<=.001||d.y<=.065)return c;
  // Continuous curved projection: no clamped strip with vertical cloud streaks.
  vec2 p=d.xz/(d.y+.13)*3.25+vec2(cos(phase),sin(phase));
  float n=noise2(p)*.64+noise2(p*2.03+17.)*.24;
  if(detail>0.)n+=noise2(p*4.08-13.)*.08;else n+=.04;
  if(detail>1.)n+=noise2(p*8.13+3.)*.04;else n+=.02;
  float cloud=smoothstep(1.-cover*.83-.14,1.-cover*.83+.12,n)*smoothstep(.065,.33,d.y);
  float day=smoothstep(-.16,.11,sun.y);
  vec3 lit=mix(vec3(.035,.045,.075),vec3(.72,.78,.83),day);
  lit*=mix(.65,1.2,smoothstep(.35,.85,n));
  lit+=vec3(.36,.15,.045)*exp(-abs(sun.y)*7.)*day;
  return mix(c,lit,cloud*.94);
}
`;
const HEIGHT=`
float heightHaze(float dist,float cameraY,float surfaceY,float density,float base,float height){
  float a=clamp((cameraY-base)/height,0.,12.), b=clamp((surfaceY-base)/height,0.,12.);
  float delta=abs(b-a);
  float average=exp(-min(a,b))*(delta>.001?(1.-exp(-delta))/delta:1.);
  return 1.-exp(-max(0.,dist)*density*average);
}
`;
export function createAtmospherics(world){
  const {THREE:T,scene,camera}=world;
  let settings={...defaults}, sky=null, priorFog, ownedFog, previousSky, previousVisible;
  let disposed=false, frozenTime=null, weather=null;
  let weatherConfig={type:'none',intensity:0,wind:[0,0],color:0xcadce9};
  const cameraAt=new T.Vector3();
  const waters=new Map(), patched=new Map();
  const shared={sun:{value:new T.Vector3()}, haze:{value:2},cover:{value:.35},phase:{value:0},detail:{value:2}};
  const fog={density:{value:0},base:{value:0},height:{value:35},color:{value:new T.Color(defaults.fogColor)},active:{value:0}};
  const waveClock={value:0};
  // Match the horizon to the engine's unlit fog color in output color space;
  // the rest of the sky retains its scattering and directional sun.
  const horizonFog={value:new T.Color(defaults.fogColor)},horizonBlend={value:0};
  function updateUniforms(){
    const e=settings.sunElevation*Math.PI/180,a=settings.sunAzimuth*Math.PI/180;
    shared.sun.value.set(Math.cos(e)*Math.sin(a),Math.sin(e),Math.cos(e)*Math.cos(a));
    shared.haze.value=settings.turbidity;shared.cover.value=settings.cloudCover;
    fog.density.value=settings.fogDensity;fog.base.value=settings.fogBase;fog.height.value=settings.fogHeight;fog.color.value.setHex(settings.fogColor);
    horizonFog.value.setHex(settings.fogColor);
    if(ownedFog){ownedFog.color.setHex(settings.fogColor);ownedFog.density=settings.fogDensity;}
  }
  function configure(options={}){
    if(disposed)throw Error('Atmospherics disposed');
    if(!options||typeof options!=='object'||Array.isArray(options))throw TypeError('Atmosphere expects a settings object');
    settings={sunElevation:clamp(options.sunElevation,-18,90,settings.sunElevation),sunAzimuth:clamp(options.sunAzimuth,-360,360,settings.sunAzimuth),
      turbidity:clamp(options.turbidity,1,12,settings.turbidity),cloudCover:clamp(options.cloudCover,0,1,settings.cloudCover),wind:clamp(options.wind,-.2,.2,settings.wind),
      fogDensity:clamp(options.fogDensity,0,.2,settings.fogDensity),fogHeight:clamp(options.fogHeight,2,10000,settings.fogHeight),fogBase:clamp(options.fogBase,-10000000,10000000,settings.fogBase),fogColor:hex(options.fogColor,settings.fogColor)};
    if(!sky){
      priorFog=scene.fog;
      previousSky=world.skyMesh;if(previousSky){previousVisible=previousSky.visible;previousSky.visible=false;}
      const material=new T.ShaderMaterial({side:T.BackSide,depthWrite:false,depthTest:false,fog:false,uniforms:{...shared,horizonFog,horizonBlend},
        vertexShader:`varying vec3 direction;void main(){direction=position;vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=p.xyww;}`,
        fragmentShader:`varying vec3 direction; uniform vec3 horizonFog; uniform float horizonBlend;${SKY}\nvoid main(){vec3 d=normalize(direction);gl_FragColor=vec4(cloudySky(d),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n gl_FragColor.rgb=mix(gl_FragColor.rgb,linearToOutputTexel(vec4(horizonFog,1.)).rgb,horizonBlend*(1.-smoothstep(.0,.16,abs(d.y))));\n}`});
      sky=new T.Mesh(new T.SphereGeometry(1,32,16),material);sky.name='atmosphere: analytic sky';sky.frustumCulled=false;sky.renderOrder=-10000;scene.add(sky);
      // Leave authored scene.background untouched: opaque sky covers it, and removing sky restores it.
      ownedFog=new T.FogExp2(settings.fogColor,settings.fogDensity);scene.fog=ownedFog;
    }else if(scene.fog!==ownedFog){priorFog=scene.fog;scene.fog=ownedFog;}
    updateUniforms();step();return api;
  }
  function disable(){
    if(sky){sky.removeFromParent();sky.geometry.dispose();sky.material.dispose();sky=null;}
    if(previousSky&&previousSky===world.skyMesh&&previousSky.visible===false)previousSky.visible=previousVisible;
    previousSky=null;
    if(ownedFog&&scene.fog===ownedFog)scene.fog=priorFog;
    ownedFog=null;priorFog=undefined;fog.active.value=0;horizonBlend.value=0;
  }
  function unpatch(material){
    const p=patched.get(material);if(!p)return false;
    if(material.onBeforeCompile===p.hook)material.onBeforeCompile=p.previous;
    if(material.customProgramCacheKey===p.key)material.customProgramCacheKey=p.previousKey;
    material.removeEventListener('dispose',p.release);material.needsUpdate=true;patched.delete(material);return true;
  }
  function fogMaterial(material){
    if(disposed||!material?.isMaterial||material.isShaderMaterial||material.isRawShaderMaterial||material.fog===false)return false;
    if(patched.has(material))return true;
    if(patched.size>=LIMITS.materials)return false;
    const previous=material.onBeforeCompile,previousKey=material.customProgramCacheKey;
    function hook(shader,renderer){
      previous.call(this,shader,renderer);
      if(!shader.vertexShader.includes('#include <fog_vertex>')||!shader.fragmentShader.includes('#include <fog_fragment>'))return;
      shader.uniforms.pumpFogDensity=fog.density;shader.uniforms.pumpFogBase=fog.base;shader.uniforms.pumpFogHeight=fog.height;shader.uniforms.pumpFogActive=fog.active;
      shader.vertexShader=shader.vertexShader.replace('#include <fog_pars_vertex>','#include <fog_pars_vertex>\nvarying vec3 pumpFogView; varying float pumpFogY;').replace('#include <fog_vertex>','#include <fog_vertex>\npumpFogView=mvPosition.xyz; pumpFogY=cameraPosition.y+dot(mvPosition.xyz,viewMatrix[1].xyz);');
      shader.fragmentShader=shader.fragmentShader.replace('#include <fog_pars_fragment>',`#include <fog_pars_fragment>\nvarying vec3 pumpFogView; varying float pumpFogY; uniform float pumpFogDensity,pumpFogBase,pumpFogHeight,pumpFogActive;${HEIGHT}`)
        .replace('#include <fog_fragment>',`#ifdef USE_FOG\nif(pumpFogActive>.5){float pumpFogFactor=heightHaze(length(pumpFogView),cameraPosition.y,pumpFogY,pumpFogDensity,pumpFogBase,pumpFogHeight);gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,pumpFogFactor);}else{\n#include <fog_fragment>\n}\n#endif`);
    }
    // Preserve existing material extensions and distinguish the shader variant.
    const previousSource=previous.toString();
    const key=function(){return `${previousKey.call(this)}|${previousSource}|pump-height-fog-v1`;};
    const release=()=>unpatch(material);patched.set(material,{hook,key,previous,previousKey,release});
    material.onBeforeCompile=hook;material.customProgramCacheKey=key;material.addEventListener('dispose',release);material.needsUpdate=true;return true;
  }
  function water(options={}){
    if(disposed)throw Error('Atmospherics disposed');if(waters.size>=LIMITS.water)throw RangeError('Atmospheric water limit: '+LIMITS.water);
    if(!options||typeof options!=='object'||Array.isArray(options))throw TypeError('Water expects a settings object');
    const width=clamp(options.width,1,100000,100),length=clamp(options.length,1,100000,100),at=vec(options.at,[0,0,0]);
    const uniforms={...shared,time:waveClock,waterColor:{value:new T.Color(hex(options.color,0x285460))},roughness:{value:clamp(options.roughness,.08,.9,.24)},
      ripple:{value:clamp(options.ripple,0,1,.32)},depth:{value:clamp(options.depth,.1,50,3)},
      fogDensity:fog.density,fogBase:fog.base,fogHeight:fog.height,fogActive:fog.active,waterFogColor:fog.color};
    const material=new T.ShaderMaterial({uniforms,side:T.FrontSide,depthWrite:true,transparent:false,
      vertexShader:`varying vec3 surface;varying vec2 local;void main(){local=position.xz;surface=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec3 surface;varying vec2 local;uniform float time,roughness,ripple,depth,fogDensity,fogBase,fogHeight,fogActive;uniform vec3 waterColor,waterFogColor;
      ${SKY}${HEIGHT}
      vec2 wave(vec2 p,vec2 d,float f,float speed){float s=dot(p,d)*f+time*speed;return d*cos(s)*f;}
      void main(){
        vec2 slope=wave(local,vec2(.8,.6),.46,1.)+wave(local,vec2(-.6,.8),.82,-.6)*.48;
        if(detail>0.)slope+=wave(local,vec2(.6,-.8),1.4,.82)*.21;
        if(detail>1.)slope+=wave(local,vec2(-.95,-.312),2.3,-1.12)*.12;
        float footprint=max(length(dFdx(local)),length(dFdy(local)));
        slope*=ripple*(1.-smoothstep(.25,2.5,footprint));
        slope*=min(1.,.65/max(.001,length(slope)));
        vec3 n=normalize(vec3(-slope.x,1.,-slope.y)),v=normalize(cameraPosition-surface),r=reflect(-v,n);
        float nv=max(.001,dot(n,v));float fresnel=.0204+.9796*pow(1.-nv,5.);
        // Analytic sky reflection and Beer-Lambert absorption, not a planar scene capture.
        vec3 sky=cloudySky(normalize(vec3(r.x,max(.025,r.y),r.z)));
        vec3 absorption=exp(-vec3(.32,.12,.065)*depth/max(.15,nv));
        vec3 transmit=waterColor*(1.-absorption)+min(vec3(1.),waterColor*2.4)*absorption;
        vec3 h=normalize(v+sun);float nh=max(.0,dot(n,h)),nl=max(.0,dot(n,sun));
        float a=roughness*roughness, a2=a*a, denom=nh*nh*(a2-1.)+1.;
        float distribution=a2/max(.0001,3.14159*denom*denom);
        float k=(roughness+1.)*(roughness+1.)/8.;float geometry=(nv/(nv*(1.-k)+k))*(nl/max(.001,nl*(1.-k)+k));
        float fs=.0204+.9796*pow(1.-clamp(dot(h,v),0.,1.),5.);
        vec3 light=vec3(1.,.86,.65)*min(5.,distribution*geometry*fs/max(.025,4.*nv))*nl*smoothstep(-.025,.06,sun.y);
        vec3 color=mix(transmit,sky,fresnel)+light;
        if(fogActive>.5)color=mix(color,waterFogColor,heightHaze(length(cameraPosition-surface),cameraPosition.y,surface.y,fogDensity,fogBase,fogHeight));
        gl_FragColor=vec4(color,1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`});
    const geometry=new T.PlaneGeometry(width,length,1,1);geometry.rotateX(-Math.PI/2);
    const mesh=new T.Mesh(geometry,material);mesh.name='atmosphere: dielectric water';mesh.position.set(...at);scene.add(mesh);waters.set(mesh,true);step();return mesh;
  }
  function removeWater(mesh){if(!waters.delete(mesh))return false;mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();return true;}
  function clearWeather(){
    if(weather){weather.removeFromParent();weather.geometry.dispose();weather.material.dispose();weather=null;}
    weatherConfig={...weatherConfig,type:'none',intensity:0};
  }
  function precipitation(options={}){
    if(disposed)throw Error('Atmospherics disposed');
    if(!options||typeof options!=='object'||Array.isArray(options))throw TypeError('Precipitation expects a settings object');
    const type=options.type??weatherConfig.type;
    if(!['none','rain','snow'].includes(type))throw RangeError('Unknown precipitation type: '+type);
    if(type==='none'){clearWeather();return api;}
    const intensity=clamp(options.intensity,0,1,type===weatherConfig.type?weatherConfig.intensity:.65);
    if(intensity===0){clearWeather();return api;}
    const wind=Array.isArray(options.wind)&&options.wind.length===2&&options.wind.every(Number.isFinite)?options.wind.map(n=>clamp(n,-8,8,0)):[...weatherConfig.wind];
    const color=hex(options.color,type!==weatherConfig.type?(type==='rain'?0xcadce9:0xeaf3ff):weatherConfig.color);
    if(weather&&weatherConfig.type!==type)clearWeather();
    weatherConfig={type,intensity,wind,color};
    if(!weather){
      // Stable pseudo-random positions are presentation-only and never consume
      // world.rand(). One bounded volume wraps around the camera in world axes.
      const rain=type==='rain',vertices=LIMITS.particles*(rain?2:1),seeds=new Float32Array(vertices*3),trail=new Float32Array(vertices);
      let seed=0x1feb82be;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
      for(let i=0;i<LIMITS.particles;i++){
        const x=random(),y=random(),z=random(),offset=i*(rain?2:1);
        seeds.set([x,y,z],offset*3);
        if(rain){seeds.set([x,y,z],(offset+1)*3);trail[offset+1]=1;}
      }
      const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.BufferAttribute(seeds,3));geometry.setAttribute('trail',new T.BufferAttribute(trail,1));
      const uniforms={span:{value:new T.Vector3(...WEATHER_SPAN)},cameraOffset:{value:new T.Vector3()},drift:{value:new T.Vector3()},wind:{value:new T.Vector2()},fall:{value:0},tint:{value:new T.Color(color)},opacity:{value:1}};
      const material=new T.ShaderMaterial({uniforms,transparent:true,depthWrite:false,depthTest:true,toneMapped:false,
        vertexShader:`uniform vec3 span,cameraOffset,drift;uniform vec2 wind;uniform float fall; attribute float trail; varying float particleAlpha;
        void main(){vec3 p=position*span+drift-cameraOffset; p.y-=fall*span.y;
          p=mod(p+span*.5,span)-span*.5;
          ${rain?'p+=vec3(-wind.x*.024,.42,-wind.y*.024)*trail;':'p.xz+=vec2(sin(position.y*12.+fall*6.283),cos(position.x*8.+fall*6.283))*.33;'}
          vec4 mv=modelViewMatrix*vec4(p,1.);float distanceToCamera=length(mv.xyz);
          vec3 edge=abs(p)/(span*.5);float border=1.-smoothstep(.68,1.,max(edge.x,max(edge.y,edge.z)));
          particleAlpha=border*smoothstep(1.,4.,distanceToCamera)*(1.-smoothstep(13.,24.,distanceToCamera));
          ${rain?'particleAlpha*=mix(.85,.10,trail);':'gl_PointSize=clamp(23./max(1.,-mv.z),1.,5.);'}
          gl_Position=projectionMatrix*mv;}`,
        fragmentShader:`uniform vec3 tint; uniform float opacity;varying float particleAlpha;
        void main(){float alpha=particleAlpha*opacity;${rain?'':'alpha*=1.-smoothstep(.08,.5,length(gl_PointCoord-.5));'}if(alpha<.015)discard;gl_FragColor=vec4(tint,alpha);\n#include <colorspace_fragment>\n}`});
      weather=rain?new T.LineSegments(geometry,material):new T.Points(geometry,material);
      weather.name='atmosphere: local '+type;weather.frustumCulled=false;weather.renderOrder=50;scene.add(weather);
    }
    weather.material.uniforms.tint.value.setHex(color);weather.material.uniforms.opacity.value=type==='rain'?.48:.82;
    step();return api;
  }
  function stepWeather(time,quality,reduced){
    const u=weather.material.uniforms,w=weatherConfig,span=WEATHER_SPAN;
    // Camera-relative coordinates avoid precision loss for large maps. The
    // modulo offsets keep falling particles fixed in world axes as we move.
    weather.position.copy(cameraAt);weather.updateMatrixWorld(true);
    u.cameraOffset.value.set(mod(cameraAt.x,span[0]),mod(cameraAt.y,span[1]),mod(cameraAt.z,span[2]));
    u.fall.value=mod(time/(w.type==='rain'?1.5:20),1);
    u.drift.value.set(mod(time*w.wind[0],span[0]),0,mod(time*w.wind[1],span[2]));u.wind.value.set(w.wind[0],w.wind[1]);
    const count=Math.floor((WEATHER_BUDGET[quality]??WEATHER_BUDGET.high)*w.intensity);
    weather.geometry.setDrawRange(0,count*(w.type==='rain'?2:1));weather.visible=!reduced&&count>0;
  }
  function step(){
    if(disposed||(!sky&&!waters.size&&!patched.size&&!weather))return;
    const quality=world.graphics?.tier??'high', reduced=!!world.graphics?.reducedMotion;
    const now=Number.isFinite(world.time)?Math.max(0,world.time):0;
    if(reduced)frozenTime??=now;else frozenTime=null;
    const time=frozenTime??now;shared.phase.value=(time*settings.wind)%(2*Math.PI);
    waveClock.value=time%(100*Math.PI);shared.detail.value=quality==='low'?0:quality==='balanced'?1:2;
    fog.active.value=ownedFog&&scene.fog===ownedFog?1:0;
    horizonBlend.value=fog.active.value?Math.min(.93,settings.fogDensity*300):0;
    if(camera&&(sky||weather)){camera.getWorldPosition(cameraAt);if(sky){sky.position.copy(cameraAt);sky.updateMatrixWorld(true);}if(weather)stepWeather(time,quality,reduced);}
  }
  function dispose(){if(disposed)return;disable();clearWeather();for(const mesh of waters.keys())removeWater(mesh);for(const material of patched.keys())unpatch(material);disposed=true;}
  updateUniforms();
  const api=Object.freeze({configure,disable,water,removeWater,fogMaterial,unpatch,precipitation,step,dispose,
    get:()=>({...settings}),stats:()=>({enabled:!!sky,waters:waters.size,heightFogMaterials:patched.size,cloudOctaves:shared.detail.value+2,fogActive:!!fog.active.value,precipitation:weatherConfig.type,precipitationCount:weather?.visible?Math.floor(weather.geometry.drawRange.count/(weatherConfig.type==='rain'?2:1)):0})});
  return api;
}
