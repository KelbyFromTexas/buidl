// Capability detection for a future portable backend chooser. Does not claim
// a canvas, acquire a device, or change the live engine/WebGL runtime.
export async function probePortableGPU(gpu=globalThis.navigator?.gpu){
  if(typeof gpu?.requestAdapter!=='function')return {available:false,reason:'WebGPU API unavailable',features:[],limits:{}};
  try{
    const adapter=await gpu.requestAdapter();
    if(!adapter)return {available:false,reason:'No compatible adapter',features:[],limits:{}};
    const features=['texture-compression-bc','texture-compression-etc2','texture-compression-astc','timestamp-query'].filter(f=>adapter.features?.has(f));
    const limits={};
    for(const k of ['maxTextureDimension2D','maxBufferSize','maxStorageBufferBindingSize'])if(Number.isFinite(adapter.limits?.[k]))limits[k]=adapter.limits[k];
    return {available:true,features,limits};
  }catch{return {available:false,reason:'Adapter request failed',features:[],limits:{}};}
}
