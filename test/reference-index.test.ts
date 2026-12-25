import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReferenceIndex, createReferenceCache, relevantReferences } from '../server/reference-index.ts';
import { wishPrompt } from '../genie/prompt.ts';
import { cacheKey } from '../genie/cache.ts';
const id='abcdefghij',asset='a'.repeat(32)+'.glb';
const source=`// world.thing('comment-trap',{});
const example="world.thing('string-trap',{})";
const regex=/world.thing('regex-trap',{})/;
const template=\`world.thing('template-trap',{})\`;
export const layout = {added:[{id:'door1',what:'asset:${asset}',x:2,z:3,text:'private text'}],zones:[{id:'zone1',name:'private label',x:1,z:1,radius:3}]};
export default {setup(scene){
 scene.thing('relay-door',{}); scene.thing('relay-door',{});
 scene.thing('sk-ant-abcdefghijklmnopqrstuvwxyz',{});
 scene.model('${asset}'); scene.model('https://private.example/image');
 scene.forgeEntity({kind:'enemy',model:'${asset}'});
 scene.props.make('signal-pylon'); scene.levelcraft.compose('signal-circuit');
 scene.mods.install('platformer.collect'); scene.kit.tree({at:[2,3],text:'not indexed'});
 scene.destruction.box({at:[0,1,0],id:'supply-crate'});
 scene.thing(dynamicId,{}); globalThis.__referenceExecuted=true;
}};`;
test('index reads only source hints, de-duplicates and relates editor placements to assets without executing code',()=>{
 const index=buildReferenceIndex(id,2,source),refs=index.references,lookup=(label:string)=>refs.find(r=>r.label===label)!;
 assert.equal(index.version,2);assert.equal(lookup('relay-door').occurrences,2);assert.deepEqual(lookup('relay-door').lines,[7]);
 assert.equal(lookup('signal-pylon').kind,'asset');assert.equal(lookup('signal-circuit').kind,'structure');assert.equal(lookup('platformer.collect').kind,'component');assert.equal(lookup('kit.tree').kind,'structure');assert.equal(lookup('supply-crate').kind,'entity');
 assert.equal(lookup(asset).occurrences,3);assert.deepEqual(lookup('asset placement').related,[lookup(asset).id]);assert.deepEqual(lookup('asset placement').position,[2,3]);
 assert.doesNotMatch(JSON.stringify(index),/comment-trap|string-trap|regex-trap|template-trap|sk-ant|private\.example|private text|private label|dynamicId|not indexed/);
 assert.equal((globalThis as any).__referenceExecuted,undefined);
 assert.equal(buildReferenceIndex(id,3,'// line change\n'+source).references.find(r=>r.label==='relay-door')!.id,lookup('relay-door').id);
 assert.notEqual(buildReferenceIndex('zzzzzzzzzz',2,source).references.find(r=>r.label==='relay-door')!.id,lookup('relay-door').id);
 assert.equal(relevantReferences(index,'change the relay door')[0].id,lookup('relay-door').id);
 const withoutAsset=buildReferenceIndex(id,3,"export default { setup(w) { w.kit.tree(); } };");
 assert.ok(!withoutAsset.references.some(r=>r.id===lookup(asset).id));

});
test('reference count, source size and Genie context are bounded and provenance affects cache',async()=>{
 const big='export default { setup(w){'+Array.from({length:200},(_,i)=>`w.thing('crate-${i}',{});`).join('')+'}};';
 const index=buildReferenceIndex(id,1,big);assert.equal(index.references.length,160);assert.equal(index.truncated,true);assert.equal(relevantReferences(index,'crate').length,12);
 assert.equal(buildReferenceIndex(id,2,'x'.repeat(513*1024)).references.length,0);
 const a=buildReferenceIndex(id,2,source), o={gameId:id,code:source,wish:'relay door',history:[],onEvent(){},projectReferences:{version:a.version,digest:a.digest,truncated:a.truncated,references:relevantReferences(a,'relay door')}};
 const prompt=wishPrompt(o);assert.match(prompt,/<project_references>\nStatic saved-source hints/);assert.ok(prompt.includes('relay-door'));
 assert.notEqual(await cacheKey(o),await cacheKey({...o,projectReferences:{...o.projectReferences,version:3}}));
});


test('bounded derived LRU avoids reparsing unchanged large source and invalidates version, digest, root and deletion',()=>{
 let builds=0;const cache=createReferenceCache(2,(...args)=>{builds++;return buildReferenceIndex(...args);});
 const code="export default {setup(w){w.thing('relay',{});}};\n"+'// x\n'.repeat(70_000);
 const first=cache.get('/data/a',id,2,code);assert.equal(first.index.truncated,true);assert.equal(first.index.references[0].label,'relay');
 first.index.references[0].label='tampered';
 for(let n=0;n<20;n++)assert.equal(cache.get('/data/a',id,2,code).index.references[0].label,'relay');
 assert.equal(builds,1);
 const other=cache.get('/data/a','zzzzzzzzzz',2,code);assert.notEqual(other.index.references[0].id,first.index.references[0].id);assert.equal(builds,2);
 cache.get('/data/a',id,3,code);assert.equal(builds,3);
 cache.get('/data/a',id,3,code.replace('relay','bridge'));assert.equal(builds,4);
 cache.get('/data/b',id,3,code);assert.equal(cache.size,2);assert.equal(builds,5);
 cache.get('/data/a','zzzzzzzzzz',2,code);assert.equal(builds,6,'least recently used was evicted');
 cache.discard('/data/b',id);assert.equal(cache.size,1);cache.get('/data/b',id,3,code);assert.equal(builds,7);
});
