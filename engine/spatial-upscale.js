// Spatial-only upsample and conservative edge-aware sharpening. No motion
// vectors, temporal accumulation, jitter, frame history or invented pixels.
// Input is already tone-mapped output from the composer's OutputPass.
export function spatialUpscalePass(T,ShaderPass){
  const pass=new ShaderPass({
    name:'Pump spatial upscale',
    uniforms:{tDiffuse:{value:null},sourceSize:{value:new T.Vector2(1,1)},strength:{value:.28}},
    vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`
      varying vec2 vUv;
      uniform sampler2D tDiffuse;
      uniform vec2 sourceSize;
      uniform float strength;
      float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
      void main(){
        vec2 texel=1./sourceSize;
        vec4 center=texture2D(tDiffuse,vUv);
        vec3 a=texture2D(tDiffuse,vUv+vec2(texel.x,0.)).rgb;
        vec3 b=texture2D(tDiffuse,vUv-vec2(texel.x,0.)).rgb;
        vec3 c=texture2D(tDiffuse,vUv+vec2(0.,texel.y)).rgb;
        vec3 d=texture2D(tDiffuse,vUv-vec2(0.,texel.y)).rgb;
        vec3 lo=min(center.rgb,min(min(a,b),min(c,d)));
        vec3 hi=max(center.rgb,max(max(a,b),max(c,d)));
        vec3 blur=(a+b+c+d)*.25;
        // Limit ringing at bright edges and never invent colors outside the
        // sampled neighborhood. Strength=0 gives bilinear spatial upscale.
        float protect=1.-smoothstep(.12,.8,luma(hi)-luma(lo));
        vec3 sharpened=clamp(center.rgb+(center.rgb-blur)*strength*protect,lo,hi);
        gl_FragColor=vec4(sharpened,center.a);
      }`
  });
  pass.material.depthTest=false;pass.material.depthWrite=false;pass.material.toneMapped=false;
  pass.configure=settings=>{pass.uniforms.strength.value=settings.upscaleStrength;};
  const render=pass.render.bind(pass);
  pass.render=(renderer,write,read,...rest)=>{
    pass.uniforms.sourceSize.value.set(read.width,read.height);
    render(renderer,write,read,...rest);
  };
  return pass;
}

// For spatial-only games, render in a reduced viewport of the default
// framebuffer, preserving the renderer's per-material tone mapping and
// authored background color. Copy that resolved image before presenting it
// to the full viewport. Never resize the drawing buffer per frame.
export function directSpatialUpscaler(T,ShaderPass,renderer,scene,camera,dimensions){
  const pass=spatialUpscalePass(T,ShaderPass);
  pass.renderToScreen=true;
  let frameTexture=null;
  const oldViewport=new T.Vector4(),oldScissor=new T.Vector4(),origin=new T.Vector2();
  return {
    pass,passes:[pass],
    setPixelRatio(){},setSize(){},
    render(){
      const {width,height,input,display}=dimensions();
      const w=Math.max(1,Math.min(renderer.domElement.width,Math.floor(width*input)));
      const h=Math.max(1,Math.min(renderer.domElement.height,Math.floor(height*input)));
      if(!frameTexture||frameTexture.image.width!==w||frameTexture.image.height!==h){
        frameTexture?.dispose();frameTexture=new T.FramebufferTexture(w,h);
        frameTexture.minFilter=frameTexture.magFilter=T.LinearFilter;
        frameTexture.colorSpace=T.NoColorSpace;
      }
      renderer.getViewport(oldViewport);renderer.getScissor(oldScissor);
      const scissorTest=renderer.getScissorTest();
      try{
        renderer.setRenderTarget(null);
        renderer.setViewport(0,0,w/display,h/display);
        renderer.setScissor(0,0,w/display,h/display);renderer.setScissorTest(true);
        renderer.render(scene,camera);
        renderer.copyFramebufferToTexture(frameTexture,origin);
      }finally{
        renderer.setViewport(oldViewport);renderer.setScissor(oldScissor);renderer.setScissorTest(scissorTest);
      }
      pass.render(renderer,null,{texture:frameTexture,width:w,height:h});
      // Any world-space overlay rendered later must not read the low-res
      // scene's stale depth coordinates from the reduced source viewport.
      renderer.clearDepth();
    },
    dispose(){frameTexture?.dispose();frameTexture=null;},
  };
}
