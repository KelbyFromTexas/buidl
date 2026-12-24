import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverFrom, discoverPath, defaultView, filterProjects, markOpened, projectStatus, publicWorlds, readLaunch, launchEntry, launchIdeas, launchRunId, readOnboarding, readRecent, readView, uniqueProjects, writeLaunch, writeOnboarding, writeView, clearLaunch } from '../web/src/creator-state.ts';
import type { Game } from '../web/src/api.ts';
import { validateDiscovery, matchesDiscovery, noDiscoveryFilters, readDiscovery } from '../sdk/discovery.ts';

const game = (id:string, props:Partial<Game>={}):Game=>({id,title:id,ownerId:'one',createdAt:1,draft:1,live:null,...props});
function memory() { const v=new Map<string,string>();return {getItem:(k:string)=>v.get(k)??null,setItem:(k:string,x:string)=>{v.set(k,x);},removeItem:(k:string)=>{v.delete(k);}}; }

test('creator statuses distinguish draft, live, unlisted and unpublished changes; shared projects are deduplicated',()=>{
  const draft=game('aaaaaaaaaa'), live=game('bbbbbbbbbb',{live:1}), unlisted=game('cccccccccc',{live:1,unlisted:true}), changes=game('dddddddddd',{live:1,draft:2,unlisted:true}), shared=game('eeeeeeeeee',{ownerId:'two'});
  assert.deepEqual([draft,live,unlisted,changes].map(projectStatus),['draft','published','unlisted','changes']);
  const all=uniqueProjects([draft,live,unlisted,changes],[live,shared]);assert.equal(all.length,5);
  assert.deepEqual(filterProjects(all,'one',{...defaultView,scope:'shared'},{}).map(g=>g.id),[shared.id]);
  assert.deepEqual(filterProjects(all,'one',{...defaultView,show:'changes'},{}).map(g=>g.id),[changes.id]);
  assert.equal(filterProjects(all,'one',defaultView,{[changes.id]:123})[0]?.id,changes.id);
});

test('preferences, recent project and guide state are scoped to account and survive reopen',()=>{
  const s=memory();writeView('one',{...defaultView,q:'islands',list:true},s);
  assert.equal(readView('one',s).q,'islands');assert.deepEqual(readView('two',s),defaultView);
  markOpened('one','aaaaaaaaaa',s,44);assert.equal(readRecent('one',s).aaaaaaaaaa,44);assert.deepEqual(readRecent('two',s),{});
  const guide=readOnboarding('one','aaaaaaaaaa',1,s);writeOnboarding('one','aaaaaaaaaa',{...guide,played:true,dismissed:true},s);
  assert.equal(readOnboarding('one','aaaaaaaaaa',1,s).dismissed,true);assert.equal(readOnboarding('two','aaaaaaaaaa',1,s).played,false);
  writeLaunch('one',{mode:'template',title:'Title',template:'field',text:'An unsent idea'},s);
  assert.equal(readLaunch('one',s).text,'An unsent idea');assert.equal(readLaunch('two',s).text,'');clearLaunch('one',s);assert.equal(readLaunch('one',s).title,'');
});

test('discover filters parse safely and roundtrip; draft/unlisted can never enter public cards',()=>{
  const filter=discoverFrom('?q=night%20race&sort=top&origin=remix&capacity=small');assert.deepEqual(discoverFrom(discoverPath(filter).split('?')[1]!),filter);
  assert.deepEqual(discoverFrom('?sort=weird&origin=private&capacity=-1&q=x'),{q:'x',sort:'new',...noDiscoveryFilters});
  const pw=game('aaaaaaaaaa',{live:1,remixOf:'x',hosting:{access:'open',maxPlayers:4}});
  const items=[pw,game('bbbbbbbbbb',{live:1,remixOf:'x',hosting:{access:'open',maxPlayers:6}}),game('cccccccccc',{live:1,remixOf:'x',hosting:{access:'open',maxPlayers:4},unlisted:true}),game('dddddddddd',{remixOf:'x'}),game('eeeeeeeeee',{live:1,remixOf:'x'})];
  assert.deepEqual(publicWorlds(items,filter).map(x=>x.id),[pw.id]);
  assert.deepEqual(publicWorlds(items,{origin:'all',capacity:'unknown'}).map(x=>x.id),['eeeeeeeeee']);
});

test('owner-authored discovery metadata is strict, optional and never inferred',()=>{
  assert.deepEqual(validateDiscovery({genre:'rpg',modes:['coop','solo'],style:'3d'}),{genre:'rpg',modes:['coop','solo'],style:'3d'});
  assert.equal(validateDiscovery(null),undefined);assert.equal(validateDiscovery({modes:[]}),undefined);
  for(const bad of [{genre:'unknown'},{modes:['duel']},{modes:['solo','solo']},{style:'foobar'},{genre:'rpg',private:'x'},[],1])assert.throws(()=>validateDiscovery(bad));
  const authored=game('aaaaaaaaaa',{live:1,discovery:{genre:'rpg',modes:['coop'],style:'3d'}});
  const legacy=game('bbbbbbbbbb',{live:1,hosting:{maxPlayers:8,access:'open'}});
  const filters={...noDiscoveryFilters,genre:'rpg',mode:'coop',style:'3d'} as const;
  assert.equal(matchesDiscovery(authored,filters),true);assert.equal(matchesDiscovery(legacy,filters),false);assert.equal(matchesDiscovery({...authored,unlisted:true},filters),false);
  assert.equal(matchesDiscovery(legacy,{...noDiscoveryFilters,mode:'unknown'}),true);assert.deepEqual(readDiscovery({genre:'invalid'}),{});
  const parsed=discoverFrom('?genre=rpg&mode=coop&style=3d');assert.deepEqual(discoverFrom(discoverPath(parsed).split('?')[1]!),parsed);
});

test('first-run entry defaults to an actionable no-AI starter and explicit entry links preserve private drafts',()=>{
  const store=memory();
  assert.deepEqual(launchEntry('one','',true,store),{mode:'manual',template:'open-world',title:'',text:''});
  assert.deepEqual(launchEntry('one','',false,store),{mode:'prompt',template:'open-world',title:'',text:''});
  writeLaunch('one',{mode:'manual',template:'blank',title:'Mine',text:'My unsent idea'},store);
  assert.equal(launchEntry('one','',false,store).mode,'manual');
  assert.deepEqual(launchEntry('one','?template=colossus',true,store),{mode:'manual',template:'open-world',title:'Mine',text:'My unsent idea'});
  assert.equal(launchEntry('one','?mode=prompt',true,store).mode,'prompt');
  assert.equal(launchEntry('one','?mode=unknown&template=../secrets',true,store).template,'open-world');
  assert.equal(launchEntry('two','',true,store).text,'');
  assert.equal(launchEntry('two','?mode=template',false,store).template,'open-world');
  writeLaunch('two',{mode:'prompt',template:'blank',title:'Test',text:'Still my idea'},store);
  assert.equal(launchEntry('two','',true,store).mode,'manual');
  assert.equal(launchEntry('two','',true,store).text,'Still my idea');
  assert.ok(launchIdeas.every(i=>i.title.length>0&&i.text.length>40&&i.text.length<2000));
});

test('initial AI generation always makes a tracked UUID, even on hosts without randomUUID',()=>{
  assert.match(launchRunId(),/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  const fake={getRandomValues(bytes:Uint8Array){bytes.fill(0xff);return bytes;}} as unknown as Crypto;
  assert.equal(launchRunId(fake),'ffffffff-ffff-4fff-bfff-ffffffffffff');
});
