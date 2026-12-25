import { useEffect, useRef, useState } from 'react';
import type { AnimationMixer, Camera, Object3D, WebGLRenderer, Scene, BufferGeometry, Material, Texture } from 'three';
import type { Asset } from './api.ts';
import { ASSET_ID, FILE_LIMIT, assetSourceLabel, byteLabel, validatePreviewGlb, type AssetEntry } from './asset-content.ts';

export function assetUrl(origin:string,id:string,thumb=false):string {
  if(!ASSET_ID.test(id))return '';
  return `${origin.replace(/\/$/,'')}/assets/${id}${thumb?'.thumb.png':''}`;
}
export function AssetThumb({asset,origin}:{asset:Asset;origin:string}) {
  const [retry,setRetry]=useState(0),[ok,setOk]=useState(false);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  if(asset.kind==='sound')return <span className="content-thumb content-audio-icon" aria-hidden="true">♫</span>;
  const src=assetUrl(origin,asset.id,asset.kind==='model');
  return <span className="content-thumb">{!ok&&<span aria-hidden="true">{asset.kind==='model'?'◇':'▧'}</span>}
    {src&&<img key={retry} src={retry?`${src}?preview=${retry}`:src} loading="lazy" alt="" style={{opacity:ok?1:0}} onLoad={()=>setOk(true)} onError={()=>{setOk(false);if(asset.kind==='model'&&Date.now()-asset.at<60_000&&retry<10){clearTimeout(timer.current);timer.current=setTimeout(()=>setRetry(n=>n+1),2500);}}}/>}
  </span>;
}

async function boundedModel(url:string, signal:AbortSignal):Promise<ArrayBuffer> {
  const response=await fetch(url,{signal,credentials:'omit',redirect:'error'});
  if(!response.ok||!response.body)throw new Error('Model file is unavailable.');
  const length=Number(response.headers.get('content-length'));if(length>FILE_LIMIT)throw new Error('Model exceeds the preview file limit.');
  const reader=response.body.getReader();const result:Uint8Array[]=[],size={value:0};
  try { for(;;){const next=await reader.read();if(next.done)break;size.value+=next.value.byteLength;if(size.value>FILE_LIMIT)throw new Error('Model exceeds the preview file limit.');result.push(next.value);} }
  finally { await reader.cancel().catch(()=>{}); }
  const bytes=new Uint8Array(size.value);let at=0;for(const part of result){bytes.set(part,at);at+=part.byteLength;}return bytes.buffer;
}
function disposeTree(root:Object3D){
  const geometries=new Set<BufferGeometry>(),materials=new Set<Material>(),textures=new Set<Texture>();
  root.traverse((obj)=>{
    const mesh=obj as Object3D&{geometry?:BufferGeometry;material?:Material|Material[]};
    if(mesh.geometry)geometries.add(mesh.geometry);
    for(const m of Array.isArray(mesh.material)?mesh.material:mesh.material?[mesh.material]:[]){materials.add(m);for(const v of Object.values(m)){if(v&&typeof v==='object'&&v.isTexture)textures.add(v as Texture);}}
  });
  for(const g of geometries)g.dispose();for(const m of materials)m.dispose();for(const t of textures){t.dispose();const source=t.source?.data as {close?:()=>void}|undefined;if(typeof source?.close==='function')source.close();}
}

type ModelControl={orbit:(x:number,y:number)=>void;zoom:(step:number)=>void;reset:()=>void;play:(name:string)=>void};
function ModelPreview({asset,origin}:{asset:Asset;origin:string}){
  const host=useRef<HTMLDivElement>(null),controller=useRef<ModelControl|null>(null),drag=useRef<{x:number;y:number}|null>(null);
  const [state,setState]=useState('Loading model…'),[clips,setClips]=useState<string[]>([]),[chosen,setChosen]=useState('');
  useEffect(()=>{
    const box=host.current;if(!box)return;
    const abort=new AbortController();let live=true,allScenes:Object3D[]=[],renderer:WebGLRenderer|undefined,scene:Scene|undefined,camera:Camera|undefined,model:Object3D|undefined,mixer:AnimationMixer|undefined,resize:ResizeObserver|undefined,raf=0;
    const pause=()=>{cancelAnimationFrame(raf);raf=0;};
    const cleanup=()=>{if(!live)return;live=false;abort.abort();pause();resize?.disconnect();mixer?.stopAllAction();if(model)mixer?.uncacheRoot(model);if(scene)disposeTree(scene);for(const s of allScenes)if(s!==model)disposeTree(s);renderer?.dispose();renderer?.forceContextLoss();renderer?.domElement.remove();controller.current=null;};
    void(async()=>{
      try{
        const url=assetUrl(origin,asset.id);if(!url)throw new Error('Invalid asset ID.');
        const [THREE,loader,bytes]=await Promise.all([import('three'),import('three/addons/loaders/GLTFLoader.js'),boundedModel(url,abort.signal)]);
        if(!live)return;validatePreviewGlb(bytes);
        const manager=new THREE.LoadingManager();manager.setURLModifier(url=>{if(url.startsWith('blob:'))return url;throw new Error('External model resources are not allowed.');});
        const gltf=await new loader.GLTFLoader(manager).parseAsync(bytes,'');
        if(!live){for(const s of gltf.scenes)disposeTree(s);return;}
        allScenes=gltf.scenes;model=gltf.scene;scene=new THREE.Scene();scene.background=new THREE.Color(0x202630);scene.add(model);
        scene.add(new THREE.HemisphereLight(0xffffff,0x646a80,2.5));const key=new THREE.DirectionalLight(0xffffff,3);key.position.set(4,5,3);scene.add(key);
        const bounds=new THREE.Box3().setFromObject(model),center=bounds.getCenter(new THREE.Vector3()),extent=bounds.getSize(new THREE.Vector3()),diameter=Math.max(extent.x,extent.y,extent.z);
        if(!Number.isFinite(diameter)||diameter<=0||!Number.isFinite(center.length()))throw new Error('Model bounds are invalid.');
        camera=new THREE.PerspectiveCamera(42,1,Math.max(diameter/1000,.00001),Math.max(diameter*20,100));
        renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:'low-power'});renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;
        renderer.domElement.setAttribute('aria-label','Interactive model preview');box.appendChild(renderer.domElement);
        let yaw=.65,elevation=.3,distance=diameter*2.4;
        const draw=()=>{if(!live||!renderer||!camera||!scene)return;const c=camera as InstanceType<typeof THREE.PerspectiveCamera>;c.position.set(center.x+distance*Math.sin(yaw)*Math.cos(elevation),center.y+distance*Math.sin(elevation),center.z+distance*Math.cos(yaw)*Math.cos(elevation));c.lookAt(center);renderer.render(scene,c);};
        const reshape=()=>{if(!renderer||!camera)return;const w=Math.max(1,box.clientWidth),h=Math.max(1,box.clientHeight);const c=camera as InstanceType<typeof THREE.PerspectiveCamera>;c.aspect=w/h;c.updateProjectionMatrix();renderer.setSize(w,h,false);draw();};
        const orbit=(x:number,y:number)=>{yaw+=x;elevation=Math.max(-1.35,Math.min(1.35,elevation+y));draw();};
        const zoom=(step:number)=>{distance=Math.max(diameter*.5,Math.min(diameter*8,distance*step));draw();};
        mixer=new THREE.AnimationMixer(model);const animationNames=gltf.animations.map((a,i)=>`${i+1}. ${a.name||'Clip'}`);
        let last=0,until=0;
        const animate=(now:number)=>{if(!live||document.hidden||now>until){pause();return;}mixer?.update(last?Math.min((now-last)/1000,.05):0);last=now;draw();raf=requestAnimationFrame(animate);};
        controller.current={orbit,zoom,reset:()=>{yaw=.65;elevation=.3;distance=diameter*2.4;draw();},play:(name)=>{pause();mixer?.stopAllAction();const selected=gltf.animations[animationNames.indexOf(name)];if(selected){mixer?.clipAction(selected).reset().play();last=0;until=performance.now()+Math.min(Math.max(selected.duration*1000,1000),10000);raf=requestAnimationFrame(animate);}else draw();}};
        setClips(animationNames);setChosen('');resize=new ResizeObserver(reshape);resize.observe(box);reshape();setState('');
      }catch(e){if(!live)return;const message=e instanceof Error?e.message:String(e);cleanup();setState(`Preview unavailable: ${message}`);}
    })();
    return cleanup;
  },[asset.id,origin]);
  return <div className="content-model-view">
    <div ref={host} className="content-model-canvas" aria-label="Model orbit preview" onPointerDown={e=>{drag.current={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(!drag.current)return;controller.current?.orbit((drag.current.x-e.clientX)*.012,(e.clientY-drag.current.y)*.012);drag.current={x:e.clientX,y:e.clientY};}} onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}>{state&&<span role="status">{state}</span>}</div>
    {!state&&<div className="content-preview-controls" aria-label="Model camera controls">
      <button aria-label="Rotate left" onClick={()=>controller.current?.orbit(-.35,0)}>←</button><button aria-label="Rotate right" onClick={()=>controller.current?.orbit(.35,0)}>→</button><button aria-label="Rotate up" onClick={()=>controller.current?.orbit(0,.25)}>↑</button><button aria-label="Rotate down" onClick={()=>controller.current?.orbit(0,-.25)}>↓</button><button aria-label="Zoom model in" onClick={()=>controller.current?.zoom(.8)}>+</button><button aria-label="Zoom model out" onClick={()=>controller.current?.zoom(1.25)}>−</button><button onClick={()=>controller.current?.reset()}>Reset view</button>
      {!!clips.length&&<><select aria-label="Animation clip" value={chosen} onChange={e=>{setChosen(e.target.value);controller.current?.play(e.target.value);}}><option value="">Choose animation</option>{clips.map(n=><option key={n}>{n}</option>)}</select><button disabled={!chosen} onClick={()=>controller.current?.play(chosen)}>Play clip</button><button disabled={!chosen} onClick={()=>{setChosen('');controller.current?.play('');}}>Stop</button></>}
    </div>}
  </div>;
}

export function AssetInspector({asset,origin,meta,source,children}:{asset:Asset;origin:string;meta?:AssetEntry;source?:Asset;children?:React.ReactNode}){
  const [interactive,setInteractive]=useState(false),[tile,setTile]=useState(false),[zoom,setZoom]=useState(false);
  const url=assetUrl(origin,asset.id);
  return <section className="content-inspector" aria-label="Asset details">
    <h3>{asset.name}</h3>
    {asset.kind==='model'?(interactive?<><ModelPreview asset={asset} origin={origin}/><button onClick={()=>setInteractive(false)}>Close 3D preview</button></>:<><div className="content-inspector-thumb"><AssetThumb key={asset.id} asset={asset} origin={origin}/></div><button disabled={!url} onClick={()=>setInteractive(true)}>Open 3D preview</button></>):asset.kind==='picture'?<><div className={`content-picture${tile?' tiled':''}${zoom?' zoomed':''}`} style={tile&&url?{backgroundImage:`url("${url}")`}:undefined}>{!tile&&url&&<img src={url} alt={asset.name}/>}</div><div className="row wrap"><button aria-pressed={tile} onClick={()=>{setTile(v=>!v);setZoom(false);}}>Tile preview</button><button disabled={tile} aria-pressed={zoom} onClick={()=>setZoom(v=>!v)}>Zoom image</button></div></>:url?<audio key={asset.id} controls preload="metadata" src={url} aria-label={`Preview ${asset.name}`}/>:null}
    <dl className="content-facts"><dt>Type</dt><dd>{asset.kind}</dd><dt>File size</dt><dd>{byteLabel(asset.size)}</dd>{asset.kind==='model'&&<><dt>Triangles</dt><dd>{asset.triangles?.toLocaleString()??'Unknown'}</dd>{asset.metres&&<><dt>Size in the file</dt><dd>{asset.metres.join(' × ')} m</dd></>}{!!asset.bones&&<><dt>Skeleton</dt><dd>{asset.bones} bones, kind {asset.skeleton}</dd></>}{!!asset.notes?.length&&<><dt>Good to know</dt><dd>{asset.notes.join(' ')}</dd></>}<dt>Animations</dt><dd>{asset.clips?.join(', ')||'None reported'}</dd></>}{asset.kind==='picture'&&<><dt>Dimensions</dt><dd>{asset.width&&asset.height?`${asset.width} × ${asset.height}`:'Unknown'}</dd></>}<dt>Source</dt><dd>{assetSourceLabel(asset)}</dd><dt>Content ID</dt><dd className="content-id">{asset.id}</dd></dl>
    {meta?.listedIn&&<p className="muted">Acquired from listing: {meta.listedIn} (local note; not a license audit).</p>}
    {meta?.derivedFrom&&<div className="content-comparison"><b>Derived from</b> {source?source.name:meta.derivedFrom} <small>Original retained.</small>{source&&<p>{byteLabel(source.size)} → {byteLabel(asset.size)}{source.triangles!==undefined&&asset.triangles!==undefined&&` · ${source.triangles.toLocaleString()} → ${asset.triangles.toLocaleString()} triangles`}</p>}</div>}
    {children}
  </section>;
}
