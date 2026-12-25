import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { checkStep, describeGameplay, GAMEPLAY_PROBE, parseGameplaySnapshot, parsePhoneScreen, phoneControls, phoneKeys, readPlaytest, summarizeGameplay } from '../genie/gameplay-playtest.ts';
import type { GameplaySnapshot } from '../genie/gameplay-playtest.ts';
import { testGame } from '../genie/test-game.ts';
import { MAX_CODE_BYTES } from '../server/store.ts';
const contract = (steps: object[]) => 'export const playtest = ' + JSON.stringify({version:1,steps}) + ';';
const step = {name:'Collect',key:'KeyE',expect:{shared:'score',equals:1}};
const snapshot=(frame:number,score:number):GameplaySnapshot=>({frame,time:frame/60,position:[0,0,0],mode:'none',hud:[['score','Score: '+score]],shared:[['score',score]]});
test('declarative contracts are data only, bounded and distinguish absent/invalid', async () => {
  assert.equal(readPlaytest('// export const playtest = { x: 2 };\nexport default {};'),undefined);
  assert.equal(readPlaytest('const s = `export const playtest = { x: 2 };`;\nexport default {};'),undefined);
  assert.equal(readPlaytest(contract([step]))?.[0].key,'KeyE');
  for(const bad of [
    'export const playtest = factory();',
    'export const playtest = { version: 2, steps: [] };',
    contract([{...step,key:'F12'}]),
    contract([{...step,holdMs:20000}]),
    contract([{...step,expect:{shared:'__proto__',equals:1}}]),
    contract([{...step,expect:{shared:'score',equals:1,changed:true}}]),
    contract(Array(5).fill(step)),
    contract([{...step,click:[1,1]}]),
    contract([{...step,click:[2,2],key:undefined}]),
  ]) assert.throws(()=>readPlaytest(bad));
  assert.equal((await testGame('export const playtest = bad;')).ok,false,'invalid contract does not reach Chrome');
});
test('observable checks reject already achieved goals and do not turn absence into success', () => {
  const parsed=readPlaytest(contract([step]))![0]!;
  assert.equal(checkStep(parsed,snapshot(1,0),snapshot(2,1)).status,'passed');
  assert.equal(checkStep(parsed,snapshot(1,1),snapshot(2,1)).status,'failed');
  assert.equal(checkStep(parsed,snapshot(1,0),snapshot(2,0)).status,'failed');
  assert.equal(checkStep(parsed,snapshot(1,0),snapshot(1,1)).status,'unverified');
  assert.equal(checkStep(parsed,null,snapshot(2,1)).status,'unverified');
  const changed=readPlaytest(contract([{name:'HUD',key:'KeyE',expect:{hud:'score',changed:true}}]))![0]!;
  assert.equal(checkStep(changed,snapshot(1,0),snapshot(2,1)).status,'passed');
  const passive=readPlaytest(contract([{name:'Started',expect:{hud:'score',contains:'Score: 0'}}]))![0]!;
  assert.equal(checkStep(passive,snapshot(1,0),snapshot(2,0)).status,'passed');
});
test('snapshot report states its limitations; malformed and oversized response rejected', () => {
  assert.ok(parseGameplaySnapshot(JSON.stringify(snapshot(1,0))));
  assert.equal(parseGameplaySnapshot('x'.repeat(25001)), null);
  assert.equal(parseGameplaySnapshot(JSON.stringify({...snapshot(1,0),position:['0',0,1]})),null);
  const r=summarizeGameplay([snapshot(1,0),snapshot(2,0)]);
  assert.equal(r.contract,false);
  assert.match(describeGameplay(r),/UNVERIFIED Objective completion/);
  assert.match(describeGameplay(r),/not a visual quality/);
  assert.match(describeGameplay(undefined),/unavailable/);
});

test('browser probe serializes bounded primitives and preserves explicitly requested fields', () => {
  const context=vm.createContext({});
  vm.runInContext(`window=globalThis; let called=0;
    const shared=Object.fromEntries(Array.from({length:50},(_,i)=>['decoy'+i,i]));
    shared.score=1; shared.payload={toJSON(){called++;throw Error('do not invoke')}};
    Object.defineProperty(shared,'getter',{enumerable:true,get(){called++;throw Error('do not invoke')}});
    const hud=new Map(Array.from({length:40},(_,i)=>['text'+i,{type:'text',text:'x'.repeat(10000)}]));
    hud.set('score',{type:'text',text:'Score: 1'});
    window.__genie={world:{frame:3,time:.5,me:{pos:{x:0,y:0,z:4}},controller:{mode:'top'},hud:{items:hud},shared}};
  `,context);
  vm.runInContext(GAMEPLAY_PROBE,context);
  const raw=vm.runInContext(`__gameplayProbe({shared:['score','payload','getter'],hud:['score']})`,context);
  const s=parseGameplaySnapshot(raw)!;
  assert.ok(s);
  assert.deepEqual(s.shared[0],['score',1]);
  assert.deepEqual(s.hud[0],['score','Score: 1']);
  assert.ok(s.hud.length<=16 && s.shared.length<=16);
  assert.ok(s.hud.every(([,v])=>String(v).length<=200));
  assert.equal(vm.runInContext('called',context),0);
});

test('keys a phone cannot press are read from the code as text, never by running it', () => {
  const read = (key: string) => `world.input.pressed('${key}')`;
  assert.deepEqual(phoneKeys(`${read('KeyF')}; input?.down("r"); input.down(\`shift\`); ${read('KeyF')};`), ['KeyF', 'KeyR', 'ShiftLeft']);
  // the stick, JUMP, the action button and the emote row
  assert.deepEqual(phoneKeys(['w', 'KeyA', 'ArrowUp', 'space', 'e', 'Digit1', 'Digit4'].map(read).join(';')), []);
  assert.deepEqual(phoneKeys(read('Digit5')), ['Digit5']);
  // comments, strings, expressions and computed names say nothing
  assert.deepEqual(phoneKeys(`// ${read('KeyF')}
    /* ${read('KeyG')} */ const s = "${read('KeyH')}", t = \`${read('KeyI')}\`, r = /input.down('KeyJ')/;
    input.down(key); input.down('Key' + letter); input.down(\`Key\${n}\`); other.down('KeyK'); input.down('nonsense');`), []);
  assert.deepEqual(phoneKeys('const s = `score ${input.down(\'KeyF\') ? `${1}` : 2}`; input.down(\'KeyG\')'), ['KeyF', 'KeyG']);
  assert.deepEqual(phoneKeys(`const half = a / 2; // it's\n${read('KeyF')}`), ['KeyF']);
  // a button for it, in the code or seen on the page
  assert.deepEqual(phoneKeys(`world.hud.button('f', 'DASH'); ${read('KeyF')}; ${read('KeyR')}`, ['KeyR']), []);
  // menu keys only while the game uses hud.menu
  assert.deepEqual(phoneKeys(read('KeyZ')), ['KeyZ']);
  assert.deepEqual(phoneKeys(`world.hud.menu('Shop', ['Sword'], buy); ${read('KeyZ')}`), []);
  assert.deepEqual(phoneKeys('FGHIJKLM'.split('').map((k) => read('Key' + k)).join(';')), ['KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ', 'KeyK']);
});
test('hostile code of the largest size is read quickly', () => {
  const started = performance.now();
  for (const piece of ['/*', "'", '"', '`', '`${', '=/[', '(/', '\\', 'input.down(', "'\\", '`\\', '{', '}']) {
    const code = piece.repeat(Math.ceil(MAX_CODE_BYTES / piece.length)).slice(0, MAX_CODE_BYTES);
    assert.deepEqual(phoneKeys(code), [], piece);
  }
  assert.ok(performance.now() - started < 15_000);
});
test('the phone line never fails a game, and page answers are bounded', () => {
  assert.equal(phoneControls(['KeyF', 'KeyR'], { stick: true, buttons: 3 }).detail, 'These keys have no button on a phone: F, R. Add hud.button for each, or another way to do the same.');
  assert.equal(phoneControls(['KeyF'], { stick: true, buttons: 3 }).status, 'unverified');
  assert.equal(phoneControls([], { stick: true, buttons: 3 }).detail, 'The stick and 3 buttons were pressed with touch.');
  assert.equal(phoneControls([], { stick: false, buttons: 1 }).detail, '1 button was pressed with touch.');
  assert.equal(phoneControls([], { stick: false, buttons: 0 }).status, 'unverified');
  const report = summarizeGameplay([], [{ name: 'own', status: 'passed', detail: '' }], phoneControls([], { stick: true, buttons: 0 }));
  assert.deepEqual(report.checks.slice(-2).map((c) => c.name), ['Phone controls', 'own']);
  assert.deepEqual(parsePhoneScreen('1,10,20;x,1,1;\x01\x011\x01KeyF,<b>,'), { buttons: [{ id: 1, x: 10, y: 20 }], prompt: null, stick: true, codes: ['KeyF'] });
  assert.deepEqual(parsePhoneScreen({}).buttons, []);
});
test('visual UI observations use explicit published fields without invoking UI methods',()=>{
 const c=vm.createContext({});
 vm.runInContext(`window=globalThis; let called=0;window.__genie={world:{frame:1,time:1,controller:{mode:'none'},shared:{},ui:{fields:new Map([['ui:objective',{type:'text',text:'Reach the beacon'}],['ui:stat:0',{type:'text',text:'Beacons: 1/3'}]]),read(){called++;throw Error('not invoked')}}}}`,c);
 vm.runInContext(GAMEPLAY_PROBE,c);
 const result=parseGameplaySnapshot(vm.runInContext(`__gameplayProbe({shared:[],hud:['ui:objective','ui:stat:0']})`,c))!;
 assert.deepEqual(result.hud,[['ui:objective','Reach the beacon'],['ui:stat:0','Beacons: 1/3']]);
 assert.equal(vm.runInContext('called',c),0);
});
