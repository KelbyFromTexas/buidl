// Near-field PBR blend: canonical world UVs and lattice weights are supplied by
// large-world terrain; one material serves every streamed LOD. The distant
// palette remains visible while assets load, if they fail, and past the fade.
import { CURATED_ASSETS } from './curated-assets-catalog.js';
const kinds=['meadow-grass','forest-floor','rock-surface'];
const roles=['color','normal','roughness'];
const entry=new Map(CURATED_ASSETS.map(x=>[x.id,x]));
const clamp=x=>Math.max(0,Math.min(1,x));

export function terrainBlendWeights(moisture,slope,height,patch){
  const stone=clamp((slope-.12)/.75 + clamp((height-120)/120)*.45);
  const woods=clamp((moisture-.43)*2.8+(patch-.5)*.50);
  return [Math.fround((1-stone)*(1-woods)),Math.fround((1-stone)*woods),Math.fround(stone)];
}

export function createTerrainBlend(world,{distance=180,color=0xffffff}={}){
  const T=world.THREE;
  if(!Number.isFinite(distance)||distance<20||distance>400)throw new RangeError('Terrain blend distance must be 20–400 metres');
  const mat=new T.MeshStandardMaterial({color,vertexColors:true,roughness:.92,metalness:0});
  mat.name='large-world near-field PBR blend';
  mat.userData.terrainBlendStatus=world.headless?'headless':'fallback';
  let disposed=false;
  mat.addEventListener('dispose',()=>{disposed=true;});
  if(world.headless||!world.curated)return mat;
  try{
    const tex=Object.fromEntries(kinds.flatMap((kind,i)=>roles.map(role=>[
      'terrain_'+role+i,world.curated.texture(kind+'-'+role),
    ])));
    const tiles=kinds.map(k=>entry.get(k+'-color').tileMeters);
    mat.userData.terrainBlendStatus='loading';
    let mapsReady=false;
    // Register the hook before async loading so other material extensions
    // (such as height fog) can wrap it and survive the material upgrade.
    mat.onBeforeCompile=shader=>{
      if(!mapsReady)return;
        for(const [name,value] of Object.entries(tex))shader.uniforms[name]={value};
        shader.uniforms.terrainDistance={value:distance};
        shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
          attribute vec3 terrainWeight;
          varying vec3 vTerrainWeight;
          varying vec2 vTerrainUv;`)
          .replace('#include <uv_vertex>',`#include <uv_vertex>
            vTerrainUv=uv;
            vTerrainWeight=terrainWeight;`);
        const maps=Object.keys(tex).map(name=>'uniform sampler2D '+name+';').join('\n');
        const samples=(role,channel='',uv='vTerrainUv',dx='tbDx',dy='tbDy')=>kinds.map((_,i)=>{
          const scale=(64/tiles[i]).toPrecision(10);
          return `textureGrad(terrain_${role}${i}, ${uv} * ${scale}, ${dx} * ${scale}, ${dy} * ${scale})${channel} * tbWeights[${i}]`;
        }).join(' + ');
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
          varying vec3 vTerrainWeight;
          varying vec2 vTerrainUv;
          uniform float terrainDistance;
          ${maps}
          float terrainHash(vec2 p) {
            vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
            q+=dot(q,q.yzx+33.33);
            return fract((q.x+q.y)*q.z);
          }
          float terrainNoise(vec2 p) {
            vec2 cell=floor(p),f=fract(p);f=f*f*(3.-2.*f);
            return mix(mix(terrainHash(cell),terrainHash(cell+vec2(1.,0.)),f.x),
              mix(terrainHash(cell+vec2(0.,1.)),terrainHash(cell+vec2(1.,1.)),f.x),f.y);
          }
          mat3 terrainFrame(vec3 p, vec3 n, vec2 uv) {
            vec3 dp1=dFdx(p), dp2=dFdy(p);
            vec2 duv1=dFdx(uv), duv2=dFdy(uv);
            vec3 dp2perp=cross(dp2,n), dp1perp=cross(n,dp1);
            vec3 t=dp2perp*duv1.x+dp1perp*duv2.x;
            vec3 b=dp2perp*duv1.y+dp1perp*duv2.y;
            float inv=inversesqrt(max(max(dot(t,t),dot(b,b)),1e-12));
            return mat3(t*inv,b*inv,n);
          }`)
          .replace('#include <color_fragment>',`#include <color_fragment>
            vec3 tbWeights=max(vTerrainWeight,vec3(0.0));
            tbWeights /= max(dot(tbWeights,vec3(1.0)),.0001);
            float tbFade=1.0-smoothstep(terrainDistance*.32,terrainDistance,length(vViewPosition));
            vec2 tbDx=dFdx(vTerrainUv),tbDy=dFdy(vTerrainUv);
            // Rotate and slightly rescale only the albedo's second sample.
            // Global metre-space noise is continuous across chunk edges.
            mat2 tbRotate=mat2(.7986,-.6018,.6018,.7986)*.83;
            vec2 tbAlt=tbRotate*vTerrainUv+vec2(.137,.293);
            vec2 tbAltDx=tbRotate*tbDx,tbAltDy=tbRotate*tbDy;
            // Derivatives are evaluated outside the distance branch; coarse
            // distant tiles keep exactly the existing procedural palette.
            mat3 tbFrame=mat3(1.0);
            vec3 tbNormal=vec3(0.,0.,1.);
            float tbRough=.92;
            if(tbFade>0.001) {
              vec3 scannedColor=${samples('color','.rgb')};
              vec3 altColor=${samples('color','.rgb','tbAlt','tbAltDx','tbAltDy')};
              float macro=terrainNoise(vTerrainUv*5.31);
              float breakup=terrainNoise(vTerrainUv*9.73+vec2(8.1,3.7));
              scannedColor=mix(scannedColor,altColor,mix(.25,.75,macro))*mix(.86,1.12,breakup);
              diffuseColor.rgb=mix(diffuseColor.rgb,scannedColor*diffuse,tbFade);
              tbNormal=(${samples('normal','.xyz')})*2.-1.;
              tbRough=${samples('roughness','.g')};
            }`)
          .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
            roughnessFactor=mix(roughnessFactor,tbRough,tbFade);`)
          .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
            tbFrame=terrainFrame(-vViewPosition,normal,vTerrainUv);
            // Skirts have a singular projected UV; do not disturb their normals.
            if(length(tbFrame[0])>.01 && length(tbFrame[1])>.01) {
              normal=normalize(mix(normal,normalize(tbFrame*vec3(tbNormal.xy*.72,tbNormal.z)),tbFade));
            }`)
          ;
    };
    mat.customProgramCacheKey=()=>mapsReady?'terrain-blend-v2':'terrain-blend-fallback';
    world.curated.ready().then(()=>{
      if(disposed)return;
      if(!Object.values(tex).every(t=>t.userData.curatedStatus==='ready')){
        mat.userData.terrainBlendStatus='fallback';return;
      }
      for(const t of Object.values(tex)){if(t.anisotropy<4){t.anisotropy=4;t.needsUpdate=true;}}
      mapsReady=true;
      mat.needsUpdate=true;
      mat.userData.terrainBlendStatus='ready';
    }).catch(()=>{if(!disposed)mat.userData.terrainBlendStatus='fallback';});
  }catch{mat.userData.terrainBlendStatus='fallback';}
  return mat;
}
