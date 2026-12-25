// Bounded discrete resolution variants of the same authored image. Network
// decoding stays inside the existing library image route (PNG/JPEG/WebP).
// A stable texture object is upgraded in place; no geometry or material swap.
const ranks=['low','balanced','high'];
const limits=[512,1024,2048];
const MAX_STREAMS=32,MAX_ACTIVE=2;
export function createTextureStreams(T,{validAsset,loadImage,headless=false}){
  const streams=new Map(),slots=new Set();
  let tier=0,closed=false,active=0,textureBytes=0;
  const readyImage=(image,rank)=>image&&Number.isInteger(image.width)&&Number.isInteger(image.height)&&
    image.width>0&&image.height>0&&Math.max(image.width,image.height)<=limits[rank];
  const assign=(s,img,rank)=>{
    if(s.rank===rank&&s.texture.image===img)return;
    const prev=s.texture.image;
    if(prev){
      textureBytes-=prev.width*prev.height*4;
      // WebGL immutable texture storage cannot grow in place. Dispose only
      // the GPU allocation before replacing dimensions; the Texture object
      // and all material references remain stable.
      if(!img||prev.width!==img.width||prev.height!==img.height)s.texture.dispose();
    }
    s.texture.image=img;s.texture.needsUpdate=true;s.rank=rank;
    if(img)textureBytes+=img.width*img.height*4;s.texture.userData.streamTier=ranks[rank]??'placeholder';
  };
  const choose=s=>{
    if(s.rank<0&&!s.failed.has(0))return 0;
    for(let i=tier;i>=0;i--)if(s.ids[i]&&!s.failed.has(i))return i;
    return -1;
  };
  function schedule(s){
    if(closed||headless)return;
    if(s.rank>tier)assign(s,s.low??s.placeholder,s.low?0:-1);
    if(s.busy)return;
    const desired=choose(s);
    if(desired<0||desired===s.rank)return;
    if(desired===0&&s.low){assign(s,s.low,0);return;}
    slots.add(s);
    pump();
  }
  function pump(){
    if(closed)return;
    while(active<MAX_ACTIVE&&slots.size){
      const s=slots.values().next().value;slots.delete(s);
      const rank=choose(s);
      if(rank<0||rank===s.rank||s.busy)continue;
      if(rank===0&&s.low){assign(s,s.low,0);continue;}
      active++;s.busy=true;s.texture.userData.streamLoading=true;
      Promise.resolve().then(()=>loadImage(s.ids[rank])).then(img=>{
        if(closed)return;
        if(!readyImage(img,rank)){s.failed.add(rank);return;}
        if(rank===0)s.low=img;
        // Drop stale high images on a downshift; never replace identity with
        // a delayed response from an obsolete quality selection.
        if(rank<=tier&&(s.rank<0||rank>=s.rank||s.rank>tier))assign(s,img,rank);
      },()=>{if(!closed)s.failed.add(rank);}).finally(()=>{
        active--;s.busy=false;s.texture.userData.streamLoading=false;
        if(!closed){schedule(s);pump();}
      });
    }
  }
  function texture(options={}){
    const {low,balanced,high,role='color',repeat=1,pixels=false}=options;
    if(closed)throw Error('Texture streams disposed');
    if(!validAsset(low)||(balanced!==undefined&&!validAsset(balanced))||(high!==undefined&&!validAsset(high))||
      !['color','normal','roughness','metalness','ao','linear'].includes(role)||!Number.isFinite(repeat)||repeat<=0||repeat>64)throw TypeError('Invalid texture stream descriptor');
    const key=JSON.stringify([low,balanced??null,high??null,role,repeat,!!pixels]);
    if(streams.has(key))return streams.get(key).texture;
    if(streams.size>=MAX_STREAMS)throw RangeError('Texture stream limit reached');
    // A known neutral pixel is always renderable before the first image.
    const neutral=role==='normal'?[128,128,255,255]:role==='metalness'?[0,0,0,255]:[255,255,255,255];
    const t=new T.Texture();
    t.name='graphics:stream:'+low.slice(0,8);
    t.colorSpace=role==='color'?T.SRGBColorSpace:T.NoColorSpace;
    t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.setScalar(repeat);
    t.magFilter=pixels?T.NearestFilter:T.LinearFilter;t.minFilter=pixels?T.NearestFilter:T.LinearMipmapLinearFilter;
    const s={texture:t,ids:[low,balanced,high],rank:-1,low:null,failed:new Set(),busy:false,neutral};
    t.userData.streamTier='placeholder';t.userData.streamLoading=false;
    // Browser-only placeholder is role-correct and does not decode a file.
    if(!headless&&typeof document!=='undefined'){
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
      const ctx=canvas.getContext('2d');
      if(ctx){ctx.fillStyle='rgba('+neutral.slice(0,3).join(',')+',1)';ctx.fillRect(0,0,1,1);t.image=canvas;t.needsUpdate=true;textureBytes+=4;}
    }
    s.placeholder=t.image;streams.set(key,s);schedule(s);return t;
  }
  return {
    texture,
    setTier(value){const i=ranks.indexOf(value);if(i<0||i===tier)return;tier=i;for(const s of streams.values())schedule(s);},
    status(){return {streams:streams.size,active,queued:slots.size,estimatedBaseBytes:textureBytes,
      tiers:Object.fromEntries(['placeholder',...ranks].map(k=>[k,[...streams.values()].filter(s=>s.texture.userData.streamTier===k).length]))};},
    dispose(){closed=true;slots.clear();for(const s of streams.values())s.texture.dispose();streams.clear();textureBytes=0;},
  };
}
