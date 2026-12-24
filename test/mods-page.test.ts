import assert from 'node:assert/strict';
import test from 'node:test';
import {appendModWish,modLaunchIds,modStarterPath,modStarterWish} from '../web/src/mod-launch.ts';
import {launchEntry,writeLaunch} from '../web/src/creator-state.ts';

test('mod links carry only bounded public IDs; draft text is preserved and explicitly appended',()=>{
  const ids=['cards.deck-builder','racing.lap-timer','cards.deck-builder','<bad>'];
  const url=new URL(modStarterPath(ids),'https://example.test');
  assert.equal(url.pathname,'/create');assert.deepEqual(modLaunchIds(url.search),ids.slice(0,2));
  const wish=modStarterWish(modLaunchIds(url.search));
  assert.match(wish,/cards.deck-builder, racing.lap-timer/);assert.ok(!wish.includes('<bad>'));
  assert.equal(appendModWish('My private idea',wish),'My private idea\n\n'+wish);
  assert.equal(appendModWish(wish,wish),wish);
  assert.equal(appendModWish('a'.repeat(1999),wish),undefined);
  const m=new Map<string,string>();const storage={getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v)},removeItem:(k:string)=>{m.delete(k)}};
  writeLaunch('person',{mode:'manual',template:'field',title:'Keep',text:'My private idea'},storage);
  assert.deepEqual(launchEntry('person',url.search,false,storage),{mode:'prompt',template:'open-world',title:'Keep',text:'My private idea'});
  assert.deepEqual(launchEntry('person',url.search,true,storage),{mode:'manual',template:'open-world',title:'Keep',text:'My private idea'});
});
