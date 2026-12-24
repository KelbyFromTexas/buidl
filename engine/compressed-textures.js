// Pre-transcoded GPU blocks only; no KTX/Basis transcoder, network access or
// worker/CSP changes. Unsupported format/color combinations use caller fallback.
import { CompressedTexture, RGB_S3TC_DXT1_Format, RGBA_S3TC_DXT5_Format, RGB_ETC2_Format,
  RGBA_ETC2_EAC_Format, RGBA_ASTC_4x4_Format, UnsignedByteType, SRGBColorSpace, NoColorSpace,
  LinearFilter, LinearMipmapLinearFilter } from 'three';
const formats=Object.freeze({
  bc1:{three:RGB_S3TC_DXT1_Format,block:8,linear:'WEBGL_compressed_texture_s3tc',color:'WEBGL_compressed_texture_s3tc_srgb'},
  bc3:{three:RGBA_S3TC_DXT5_Format,block:16,linear:'WEBGL_compressed_texture_s3tc',color:'WEBGL_compressed_texture_s3tc_srgb'},
  'etc2-rgb':{three:RGB_ETC2_Format,block:8,linear:'WEBGL_compressed_texture_etc',color:'WEBGL_compressed_texture_etc'},
  'etc2-rgba':{three:RGBA_ETC2_EAC_Format,block:16,linear:'WEBGL_compressed_texture_etc',color:'WEBGL_compressed_texture_etc'},
  'astc-4x4':{three:RGBA_ASTC_4x4_Format,block:16,linear:'WEBGL_compressed_texture_astc',color:'WEBGL_compressed_texture_astc'},
});
const MAX_BYTES=16*1024*1024;
const roleColor=role=>role==='color';
export function compressedTextureSupport(renderer){
  const supported=[];
  for(const [name,f] of Object.entries(formats))for(const role of ['linear','color']){
    try{if(renderer?.extensions?.has(f[role]))supported.push(name+':'+role);}catch{}
  }
  return supported;
}
function validSize(v){return Number.isInteger(v)&&v>=4&&v<=2048&&(v&(v-1))===0;}
export function compressedRegistry(){
  let support=new Set(),maxSide=0,used=0;
  const owned=new Map();
  const release=t=>{if(!owned.has(t))return false;used-=owned.get(t);owned.delete(t);t.dispose();return true;};
  return {
    configure(renderer){support=new Set(compressedTextureSupport(renderer));maxSide=renderer?.capabilities?.maxTextureSize??0;},
    capabilities:()=>[...support],
    get bytes(){return used;},
    create(options={}){
      const {format,width,height,role='color',mips,fallback}=options,f=formats[format];
      if(!Object.hasOwn(formats,format)||!f||!validSize(width)||!validSize(height)||
         !['color','linear'].includes(role)||!fallback?.isTexture||!Array.isArray(mips)||mips.length<1)throw TypeError('Invalid pre-transcoded texture descriptor');
      const full=1+Math.floor(Math.log2(Math.max(width,height)));
      if(mips.length!==1&&mips.length!==full)throw RangeError('Supply base-only or all mip levels');
      let bytes=0;
      const levels=mips.map((data,i)=>{
        const w=Math.max(1,width>>i),h=Math.max(1,height>>i),size=Math.ceil(w/4)*Math.ceil(h/4)*f.block;
        if(!(data instanceof Uint8Array)||data.byteLength!==size)throw RangeError('Invalid compressed mip byte length');
        bytes+=size;
        return {width:w,height:h,data};
      });
      if(!support.has(format+':'+role)||width>maxSide||height>maxSide||owned.size>=32||used+bytes>MAX_BYTES)return fallback;
      const t=new CompressedTexture(levels.map(v=>({...v,data:v.data.slice()})),width,height,f.three,UnsignedByteType);
      t.name='graphics:compressed:'+format;t.colorSpace=roleColor(role)?SRGBColorSpace:NoColorSpace;
      t.minFilter=levels.length===full?LinearMipmapLinearFilter:LinearFilter;t.magFilter=LinearFilter;
      t.generateMipmaps=false;t.flipY=false;t.needsUpdate=true;
      owned.set(t,bytes);used+=bytes;return t;
    },
    release,
    dispose(){for(const t of [...owned.keys()])release(t);},
  };
}
