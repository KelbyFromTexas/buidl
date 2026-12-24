// CPU reference prototype for a future motion-vector temporal render pass.
// Not wired to live gameplay rendering; the current engine is spatial-only.
// Reprojects history, rejects disocclusions/camera cuts, clamps to current
// 3x3 neighborhood to limit ghosts. Colors are linear floating point RGBA.
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
export function resolveTemporal({width,height,current,currentDepth,history,historyDepth,motion,
  reset=false,blend=.84,depthTolerance=.025}={}){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>65536)throw RangeError('Temporal reference frame too large or invalid');
  const n=width*height;
  if(!(current instanceof Float32Array)||current.length!==n*4||!(currentDepth instanceof Float32Array)||currentDepth.length!==n)throw TypeError('Invalid temporal current frame');
  if(!Number.isFinite(blend)||!Number.isFinite(depthTolerance))throw TypeError('Invalid temporal policy');
  blend=clamp(blend,0,.95);depthTolerance=clamp(depthTolerance,.001,.2);
  const output=new Float32Array(current);let accepted=0,rejected=0;
  const valid=!reset&&history instanceof Float32Array&&history.length===n*4&&historyDepth instanceof Float32Array&&historyDepth.length===n&&motion instanceof Float32Array&&motion.length===n*2;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x,at=i*4,z=currentDepth[i];
    // Motion is current-to-previous displacement in pixel units.
    const px=valid?Math.round(x+motion[i*2]):NaN,py=valid?Math.round(y+motion[i*2+1]):NaN;
    if(!valid||!Number.isFinite(px)||!Number.isFinite(py)||!Number.isFinite(z)||z<=0||px<0||px>=width||py<0||py>=height){rejected++;continue;}
    const j=py*width+px,hz=historyDepth[j];
    if(!Number.isFinite(hz)||hz<=0||Math.abs(z-hz)>Math.max(.01,z*depthTolerance)){rejected++;continue;}
    const sample=history.subarray(j*4,j*4+4);
    if(!sample.every(Number.isFinite)||!current.subarray(at,at+4).every(Number.isFinite)){rejected++;continue;}
    for(let c=0;c<3;c++){
      let low=current[at+c],high=low;
      for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
        const q=current[(clamp(y+dy,0,height-1)*width+clamp(x+dx,0,width-1))*4+c];
        if(Number.isFinite(q)){low=Math.min(low,q);high=Math.max(high,q);}
      }
      output[at+c]=current[at+c]*(1-blend)+clamp(sample[c],low,high)*blend;
    }
    accepted++;
  }
  return {color:output,accepted,rejected};
}

const halton=(index,base)=>{let value=0,f=1/base;while(index>0){value+=(index%base)*f;index=Math.floor(index/base);f/=base;}return value;};
/** Stationary-camera reference controller. Caller supplies a camera matrix
 * signature and a scene revision, and explicitly resets for animation/cuts.
 * Jitter offsets are in pixels; no live renderer invokes this prototype. */
export function createStationaryTemporalPrototype(){
  let prior=null,sequence=0,token=0,pending=null;
  function begin({width,height,camera,sceneRevision,staged=false,reset=false}={}){
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>65536||
      !Array.isArray(camera)||camera.length!==16||!camera.every(Number.isFinite)||typeof sceneRevision!=='string')throw TypeError('Invalid temporal reference descriptor');
    const signature=JSON.stringify([width,height,camera,sceneRevision]);
    const valid=!reset&&!staged&&prior?.signature===signature;
    if(!valid){prior=null;sequence=0;}
    if(!staged)sequence=sequence%8+1;
    const jitter=staged?[0,0]:[halton(sequence,2)-.5,halton(sequence,3)-.5];
    pending={token:++token,signature,width,height,jitter,staged,history:valid};
    return {...pending,jitter:[...jitter]};
  }
  function commit(frame,current,currentDepth){
    if(!pending||frame?.token!==pending.token)throw Error('Stale temporal frame');
    const {width,height,signature,jitter,staged,history}=pending;
    pending=null;
    const n=width*height,motion=new Float32Array(n*2);
    if(history&&prior)for(let i=0;i<n;i++){
      motion[i*2]=prior.jitter[0]-jitter[0];motion[i*2+1]=prior.jitter[1]-jitter[1];
    }
    const result=resolveTemporal({width,height,current,currentDepth,history:prior?.color,
      historyDepth:prior?.depth,motion,reset:!history||staged});
    if(!staged)prior={signature,color:new Float32Array(result.color),depth:new Float32Array(currentDepth),jitter:[...jitter]};
    else prior=null;
    return result;
  }
  return {begin,commit,reset(){prior=pending=null;sequence=0;token++;}};
}
