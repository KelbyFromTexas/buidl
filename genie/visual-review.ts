/** Bounded pixel evidence from trusted browser screenshots, never an aesthetic quality score. */
import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { CRAFT_KEYS } from '../engine/visual-scene-review.js';

export type VisualFrame = {
  phase: 'opening' | 'progress'; sha256: string; width: number; height: number;
  luminanceRange: number; contrast: number; occupiedTiles: number; totalTiles: number; centerContrast: number; centerOccupiedTiles: number;
  status: 'observed' | 'blank';
};
export type SceneCraft = {phase:VisualFrame['phase']; counts:Record<string,number>};
export function parseSceneCraft(raw:unknown,phase:VisualFrame['phase']):SceneCraft|undefined {
  if(typeof raw!=='string'||raw.length>2048)return;
  try{
    const value=JSON.parse(raw);
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==CRAFT_KEYS.length)return;
    const counts:Record<string,number>={};
    for(const key of CRAFT_KEYS){
      if(!Object.hasOwn(value,key)||!Number.isSafeInteger(value[key])||value[key]<0||value[key]>(key==='instances'?1_000_000:2500))return;
      if(['environment','fog','truncated'].includes(key)&&value[key]>1)return;
      counts[key]=value[key];
    }
    if(counts.pbr>counts.materials||counts.mapped>counts.materials||counts.normalMapped>counts.materials||counts.roughnessMapped>counts.materials||counts.lightmapped>counts.materials||counts.scanned>counts.materials||counts.blended>counts.materials||counts.shader>counts.materials||counts.meshes>counts.visited||counts.shadowLights>counts.lights||counts.skinned>counts.meshes||counts.instanced>counts.meshes)return;
    return {phase,counts};
  }catch{return;}
}
export type VisualReport = {
  version: 1; method: 'screenshot-pixels'; frames: VisualFrame[];
  status: 'observed' | 'blank' | 'unverified'; notes: string[]; sceneCraft?: SceneCraft[];
};
const MAX_PIXELS = 4096 * 4096;
const signature = Buffer.from([137,80,78,71,13,10,26,10]);
export function pngPixels(png: Buffer): {width:number;height:number;data:Uint8Array;channels:number} {
  if (png.length > 16_000_000 || !png.subarray(0,8).equals(signature)) throw Error('Invalid screenshot PNG');
  let width=0,height=0,channels=0,offset=8,ended=false;
  const chunks:Buffer[]=[];
  while(offset+12<=png.length){
    const size=png.readUInt32BE(offset),name=png.toString('ascii',offset+4,offset+8);
    if(size>16_000_000 || offset+size+12>png.length)throw Error('Invalid screenshot chunk');
    const body=png.subarray(offset+8,offset+8+size);
    if(name==='IHDR'){
      if(width || size!==13)throw Error('Invalid screenshot header');
      width=body.readUInt32BE(0);height=body.readUInt32BE(4);channels=body[9]===6?4:body[9]===2?3:0;
      if(!width||!height||width*height>MAX_PIXELS||body[8]!==8||!channels||body[10]||body[11]||body[12])throw Error('Unsupported screenshot format');
    }else if(name==='IDAT')chunks.push(body);
    else if(name==='IEND'){ended=true;break;}
    offset+=size+12;
  }
  if(!width||!ended||!chunks.length)throw Error('Incomplete screenshot');
  const stride=width*channels,raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:(stride+1)*height});
  if(raw.length!==(stride+1)*height)throw Error('Invalid screenshot size');
  const data=new Uint8Array(stride*height);
  const paeth=(a:number,b:number,c:number)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++){
    const f=raw[y*(stride+1)]!;if(f>4)throw Error('Invalid screenshot filter');
    for(let x=0;x<stride;x++){
      const i=y*stride+x,a=x>=channels?data[i-channels]!:0,b=y?data[i-stride]!:0,c=y&&x>=channels?data[i-stride-channels]!:0;
      data[i]=(raw[y*(stride+1)+1+x]!+(f===1?a:f===2?b:f===3?Math.floor((a+b)/2):f===4?paeth(a,b,c):0))&255;
    }
  }
  return {width,height,data,channels};
}
export function inspectScreenshot(png: Buffer,phase:VisualFrame['phase']):VisualFrame {
  const {width,height,data,channels}=pngPixels(png);
  // Uniform 96x54 sample grid, independent of image resolution. 8x6 spatial tiles.
  let sum=0,sum2=0,min=255,max=0,n=0,centerSum=0,centerSum2=0,centerN=0;
  const low=new Float64Array(48).fill(255),high=new Float64Array(48);
  for(let sy=0;sy<54;sy++)for(let sx=0;sx<96;sx++){
    const x=Math.min(width-1,Math.floor((sx+.5)*width/96)),y=Math.min(height-1,Math.floor((sy+.5)*height/54));
    const i=(y*width+x)*channels,a=channels===4?data[i+3]!/255:1;
    const l=(.2126*data[i]!+.7152*data[i+1]!+.0722*data[i+2]!)*a;
    min=Math.min(min,l);max=Math.max(max,l);sum+=l;sum2+=l*l;n++;
    if(sx>=12&&sx<84&&sy>=9&&sy<45){centerSum+=l;centerSum2+=l*l;centerN++;}
    const tile=Math.floor(sy/9)*8+Math.floor(sx/12);low[tile]=Math.min(low[tile]!,l);high[tile]=Math.max(high[tile]!,l);
  }
  const range=max-min,contrast=Math.sqrt(Math.max(0,sum2/n-(sum/n)**2));
  const centerContrast=Math.sqrt(Math.max(0,centerSum2/centerN-(centerSum/centerN)**2));
  const centerOccupiedTiles=high.reduce((n,v,i)=>n+(i%8>0&&i%8<7&&Math.floor(i/8)>0&&Math.floor(i/8)<5&&v-low[i]!>6?1:0),0);
  // An entirely blank playable area with a tiny corner HUD is not visible gameplay.
  // One dark or minimally styled scene is permissible when playable contrast is present.
  return {phase,sha256:createHash('sha256').update(png).digest('hex'),width,height,
    luminanceRange:Math.round(range*100)/100,contrast:Math.round(contrast*100)/100,
    occupiedTiles:high.reduce((n,v,i)=>n+(v-low[i]!>8?1:0),0),totalTiles:48,
    centerContrast:Math.round(centerContrast*100)/100,centerOccupiedTiles,
    status:range<4&&contrast<1.5 || centerContrast<1.2&&centerOccupiedTiles===0?'blank':'observed'};
}
export function reviewScreenshots(shots:{phase:VisualFrame['phase'];image?:Buffer}[],sceneCraft:SceneCraft[]=[]):VisualReport {
  const frames:VisualFrame[]=[],notes:string[]=[];
  for(const phase of ['opening','progress'] as const){
    const image=shots.find(s=>s.phase===phase)?.image;
    if(!image){notes.push(`${phase}: screenshot unavailable.`);continue;}
    try{frames.push(inspectScreenshot(image,phase));}catch{notes.push(`${phase}: screenshot could not be analyzed.`);}
  }
  const status=frames.length!==2?'unverified':frames.some(f=>f.status==='blank')?'blank':'observed';
  if(status==='blank')notes.push('At least one observed frame has a nearly uniform playable area. Show a readable playable scene or intentional interface, then retest.');
  if(frames.some(f=>f.status==='observed'&&f.occupiedTiles<4))notes.push('Visible contrast occupies few tiles; inspect framing and focal readability. This is advisory, not an aesthetic verdict.');
  notes.push('Pixel evidence cannot certify beauty, originality, UI usability, requested content, gameplay completeness or physical-device performance.');
  if(sceneCraft.length){
    notes.push('Scene craft is bounded advisory graph evidence, not a camera visibility or art quality score.');
    const c=sceneCraft.at(-1)!.counts;
    if(c.meshes>=10&&c.mapped===0&&c.blended===0&&c.scanned===0&&c.shader===0)notes.push('No ready base-color texture was observed in the sampled scene. For grounded 3D only, assess whether authored props and coherent scan materials would improve the look.');
    if(c.meshes>=10&&c.shadowLights===0&&!c.environment&&!c.probes)notes.push('No shadow-casting light or environment/probe was observed; if this is meant to be realistic, evaluate grounding and indirect lighting. Intentional unlit styles may be correct.');
  }
  return {version:1,method:'screenshot-pixels',frames,status,notes,...(sceneCraft.length?{sceneCraft:sceneCraft.slice(0,2)}:{})};
}
export function describeVisualReview(report?:VisualReport):string {
  if(!report)return 'Visual review: unverified; no screenshot pixel evidence.';
  return `Visual review (${report.method}): ${report.status}. `+report.frames.map(f=>`${f.phase}: ${f.width}x${f.height}, luminance range ${f.luminanceRange}, contrast ${f.contrast}, ${f.occupiedTiles}/${f.totalTiles} tiles with contrast; central contrast ${f.centerContrast}.`).join(' ')+ (report.sceneCraft?.map(s=>{const c=s.counts;return ` ${s.phase} scene graph: ${c.meshes} visible-flagged meshes, ${c.skinned} skinned, ${c.instanced} instanced (${c.instances} instances), ${c.materials} material families, ${c.pbr} PBR, ${c.mapped} mapped, ${c.normalMapped} normal/bump mapped, ${c.roughnessMapped} roughness mapped, ${c.lightmapped} lightmapped, ${c.scanned} scanned, ${c.blended} terrain blends, ${c.shader} shader materials, ${c.shadowLights} shadow-casting lights, ${c.probes} probes, environment ${c.environment?'yes':'no'}, fog ${c.fog?'yes':'no'}${c.truncated?' (bounded partial sample)':''}.`;}).join('')??'')+` ${report.notes.join(' ')}`;
}
