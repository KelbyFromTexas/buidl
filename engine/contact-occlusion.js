// A bounded WebGL screen-space contact-occlusion approximation. Uses the
// beauty pass's depth, not a second scene draw or an overridden material.
// This gives grounding to adjacent geometry while preserving authored color,
// direct lights, shadows, materials, fog, game state and collision.
export function attachContactDepth(T,composer) {
  for (const target of [composer.renderTarget1,composer.renderTarget2]) {
    if (target.depthTexture) continue;
    const d=new T.DepthTexture(target.width,target.height,T.UnsignedIntType);
    d.format=T.DepthFormat; d.minFilter=d.magFilter=T.NearestFilter;
    target.depthTexture=d;
  }
}

export function contactOcclusionPass(T,ShaderPass,camera) {
  const pass=new ShaderPass({
    name:'Pump contact occlusion',
    uniforms:{
      tDiffuse:{value:null}, tDepth:{value:null}, invProjection:{value:new T.Matrix4()},
      projection:{value:new T.Matrix4()}, resolution:{value:new T.Vector2(1,1)},
      radius:{value:0.75}, strength:{value:0.4}, taps:{value:12}, isOrtho:{value:false},
    },
    vertexShader:`varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`
      precision highp float;
      varying vec2 vUv;
      uniform sampler2D tDiffuse,tDepth;
      uniform mat4 invProjection,projection;
      uniform vec2 resolution;
      uniform float radius,strength;
      uniform int taps;
      uniform bool isOrtho;
      vec3 viewPos(vec2 uv,float depth){
        vec4 p=invProjection*vec4(uv*2.-1.,depth*2.-1.,1.);
        return p.xyz/p.w;
      }
      float sampleContact(vec3 p,vec3 n,vec2 uv){
        if(any(lessThanEqual(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))return 0.;
        float depth=texture2D(tDepth,uv).r;
        if(depth>=0.999999)return 0.;
        vec3 v=viewPos(uv,depth)-p;
        float d=length(v);
        if(d<.005||d>radius)return 0.;
        float falloff=1.-smoothstep(radius*.18,radius,d);
        // Bias prevents smooth or coplanar surfaces from shadowing themselves.
        return max(0.,dot(n,v/d)-.085)*falloff;
      }
      void main(){
        vec4 color=texture2D(tDiffuse,vUv);
        float z=texture2D(tDepth,vUv).r;
        // Sky/background, unsupported depth and intentionally emissive HUD
        // highlights retain their authored appearance.
        if(z>=0.999999){gl_FragColor=color;return;}
        vec3 p=viewPos(vUv,z);
        vec3 u=dFdx(p),v=dFdy(p);
        vec3 crossUV=cross(u,v);
        if(length(crossUV)<1e-12){gl_FragColor=color;return;}
        vec3 n=normalize(crossUV);
        if(dot(n,-p)<0.)n=-n;
        float distanceFactor=isOrtho?1.:max(.1,abs(p.z));
        float screenRadius=clamp(radius*abs(projection[1][1])*resolution.y/(2.*distanceFactor),1.5,42.);
        float shadow=0.;
        // Fixed spatial samples, not animated noise: no temporal shimmer.
        // The second ring probes near-contact geometry and a larger cavity.
        for(int i=0;i<12;i++){
          if(i>=taps)break;
          float ring=mod(float(i),2.);
          float angle=float(i)*2.39996323;
          vec2 direction=vec2(cos(angle),sin(angle));
          vec2 offset=direction*screenRadius*mix(.34,.87,ring)/resolution;
          shadow+=sampleContact(p,n,vUv+offset);
        }
        float occlusion=clamp(shadow/float(taps)*3.25,0.,1.);
        // Never replace scene lighting or crush bright authored light sources.
        float luminance=dot(color.rgb,vec3(.2126,.7152,.0722));
        float protect=1.-smoothstep(1.,2.8,luminance);
        gl_FragColor=vec4(color.rgb*(1.-occlusion*strength*protect),color.a);
      }`
  });
  pass.material.depthTest=false;pass.material.depthWrite=false;pass.material.toneMapped=false;
  const uniforms=pass.uniforms;
  pass.configure=settings=>{
    uniforms.radius.value=settings.occlusionRadius;
    uniforms.strength.value=settings.occlusionStrength;
    uniforms.taps.value=settings.occlusionTaps||6;
  };
  const render=pass.render.bind(pass);
  pass.render=(renderer,write,read,...rest)=>{
    uniforms.tDepth.value=read.depthTexture;
    uniforms.resolution.value.set(read.width,read.height);
    uniforms.invProjection.value.copy(camera.projectionMatrixInverse);
    uniforms.projection.value.copy(camera.projectionMatrix);
    uniforms.isOrtho.value=!!camera.isOrthographicCamera;
    render(renderer,write,read,...rest);
  };
  return pass;
}
