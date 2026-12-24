import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GRAPHICS_PREF_KEY, GRAPHICS_QUALITIES, graphicsQuality, readGraphicsQuality, saveGraphicsQuality } from '../web/src/graphics-preferences.ts';

test('graphics quality only accepts the four local rendering preferences and defaults to auto',()=>{
  for(const q of GRAPHICS_QUALITIES) assert.equal(graphicsQuality(q),q);
  for(const q of [null,undefined,{},'ultra','HIGH','',123]) assert.equal(graphicsQuality(q),'auto');
});
test('a device preference persists and invalid or disabled storage is harmless',()=>{
  const values=new Map<string,string>();const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
  assert.equal(readGraphicsQuality(storage),'auto');
  assert.equal(saveGraphicsQuality(storage,'high'),'high');assert.equal(values.get(GRAPHICS_PREF_KEY),'high');assert.equal(readGraphicsQuality(storage),'high');
  assert.equal(saveGraphicsQuality(storage,'bad'),'auto');assert.equal(readGraphicsQuality(storage),'auto');
  assert.equal(readGraphicsQuality({getItem(){throw Error('denied');}}),'auto');assert.equal(saveGraphicsQuality({setItem(){throw Error('denied');}},'low'),'low');
});
