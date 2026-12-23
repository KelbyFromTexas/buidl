import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_ID, FILE_LIMIT, assetMetrics, cleanMeta, cleanSearches, cleanTags, draftAssetIds, metadataKey, preflightFile, quotedOffer, scopeAssets, validatePreviewGlb } from '../web/src/asset-content.ts';
import type { Asset } from '../web/src/api.ts';

const id=(n:number,ext='png')=>n.toString(16).padStart(32,'0')+'.'+ext;
const assets:Asset[]=Array.from({length:300},(_,i)=>({id:id(i,i%3===0?'glb':i%3===1?'png':'wav'),name:`Content ${String(i).padStart(3,'0')}`,size:i+100,at:i,kind:i%3===0?'model':i%3===1?'picture':'sound',...(i%3===0?{triangles:i}:i%3===1?{width:32,height:16}:{})}));
export function triangleGlb(change?:(j:any)=>void):ArrayBuffer {
  const j={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:36}],bufferViews:[{buffer:0,byteOffset:0,byteLength:36,target:34962}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,1,0]}]};
  change?.(j);const text=Buffer.from(JSON.stringify(j)),padded=(text.length+3)&~3,out=Buffer.alloc(20+padded+8+36);out.writeUInt32LE(0x46546c67);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(padded,12);out.writeUInt32LE(0x4e4f534a,16);out.fill(0x20,20,20+padded);text.copy(out,20);out.writeUInt32LE(36,20+padded);out.writeUInt32LE(0x004e4942,24+padded);[-1,0,0,1,0,0,0,1,0].forEach((n,i)=>out.writeFloatLE(n,28+padded+i*4));return new Uint8Array(out).buffer;
}

test('all 300 assets remain accessible; project search composes type, tags, reference evidence and collections',()=>{
  const first=assets[0]!,last=assets[299]!;const meta=cleanMeta({[first.id]:{project:true,favorite:true,collection:'Environment',tags:['Stone','FLOOR','stone']},[last.id]:{project:true}});
  assert.equal(scopeAssets(assets,meta,null).length,300);
  assert.equal(scopeAssets(assets,meta,null,{query:'299'})[0]?.id,last.id);
  assert.deepEqual(scopeAssets(assets,meta,new Set([assets[18]!.id]),{project:true,sort:'name'}).map(a=>a.id),[first.id,assets[18]!.id,last.id]);
  assert.deepEqual(scopeAssets(assets,meta,null,{project:true,query:'stone floor',kind:'model',favorite:true,collection:'Environment'}).map(a=>a.id),[first.id]);
  assert.equal(scopeAssets(assets,meta,null,{references:'not-found'}).length,0,'unknown reference evidence is not absence');
  assert.equal(scopeAssets(assets,meta,new Set([last.id]),{references:'not-found'}).length,299);
  assert.equal(scopeAssets(assets,meta,null,{sort:'size'})[0]?.id,last.id);
});
test('local collection metadata is bounded, sanitized and scoped by both account and project',()=>{
  const a=assets[0]!;const dirty=JSON.parse(`{"${a.id}":{"project":true,"favorite":false,"tags":["  Forest ","forest","WALL"],"collection":" kit ","derivedFrom":"../oops"},"__proto__":{"project":true},"invalid.png":{"favorite":true}}`);
  const clean=cleanMeta(dirty);assert.deepEqual(Object.keys(clean),[a.id]);assert.deepEqual(clean[a.id]?.tags,['forest','wall']);assert.equal(clean[a.id]?.collection,'kit');assert.equal(clean[a.id]?.derivedFrom,undefined);
  assert.equal(cleanTags('a,a,b').length,2);assert.deepEqual(cleanSearches([{name:'  Morning ',view:'project',kind:'model',sort:'size',query:'tree',favorite:true},{name:'bad',view:'unknown'}]),[{name:'Morning',view:'project',query:'tree',kind:'model',collection:'',favorite:true,references:'all',sort:'size'}]);assert.notEqual(metadataKey('a','x'),metadataKey('b','x'));assert.notEqual(metadataKey('a','x'),metadataKey('a','y'));
});
test('reference detection stays evidence-only and asset budgets deduplicate stable IDs',()=>{
  const [a,b,c]=assets;assert.ok(a&&b&&c);assert.ok(ASSET_ID.test(a.id));
  const refs=draftAssetIds(`world.model('${a.id}'); world.picture("${b.id}"); const x='${a.id}'; const longer='f${c.id}'; const suffix='${c.id}.bak';`);
  assert.deepEqual([...refs],[a.id,b.id]);
  const m=assetMetrics([a,b,a,c]);assert.equal(m.count,3);assert.equal(m.bytes,a.size+b.size+c.size);assert.equal(m.rgbaBytes,32*16*4);assert.equal(m.modelTexturesUnknown,1);
});
test('preflight and generation quote honor backend file limit, explicit provider and reference price',()=>{
  assert.equal(preflightFile({name:'x.GLB',size:FILE_LIMIT}),null);assert.match(preflightFile({name:'x.glb',size:FILE_LIMIT+1})!,/20 MiB/);assert.match(preflightFile({name:'x.html',size:10})!,/Choose/);assert.match(preflightFile({name:'empty.png',size:0})!,/empty/);
  const offers=[{kind:'model' as const,service:'a',name:'A',price:2,fromPicture:.5},{kind:'model' as const,service:'b',name:'B',price:1,fromPicture:1.5}];
  assert.equal(quotedOffer(offers,'model',undefined,false)?.offer.service,'b');assert.equal(quotedOffer(offers,'model',undefined,true)?.offer.service,'a');assert.equal(quotedOffer(offers,'model','b',true)?.ceiling,1.5);assert.equal(quotedOffer(offers,'voice',undefined,false),null);
});
test('interactive model preflight rejects external URLs, cyclic graph, oversized decoded geometry and corrupt files',()=>{
  assert.doesNotThrow(()=>validatePreviewGlb(triangleGlb()));
  assert.throws(()=>validatePreviewGlb(triangleGlb(j=>{j.buffers[0].uri='https://example.invalid/file.bin';})),/self-contained/);
  assert.throws(()=>validatePreviewGlb(triangleGlb(j=>{j.nodes[0].children=[0];})),/cyclic/);
  assert.throws(()=>validatePreviewGlb(triangleGlb(j=>{j.accessors[0].count=10_000_000;})),/accessor/);
  assert.throws(()=>validatePreviewGlb(triangleGlb(j=>{j.bufferViews[0].byteLength=100000;})),/buffer view/);
  assert.throws(()=>validatePreviewGlb(new ArrayBuffer(10)),/GLB/);
});
