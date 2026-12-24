import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {testGame} from '../genie/test-game.ts';
import {launchChrome} from '../genie/browser.ts';
import {createCandidateQualityGate} from '../genie/candidate-quality.ts';

test('Far Meridian: actual browser input, far-region transitions, opening/progress screenshot gate',{timeout:220_000},async t=>{
 try{const b=await launchChrome();await b.close();}catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome unavailable');}
 const code=await readFile(new URL('../games-templates/expedition-world/game.js',import.meta.url),'utf8');
 const gate=createCandidateQualityGate('');gate.requireVisualReview();gate.requireVerticalSlice();
 const result=await testGame(code,{gameplay:true,visual:true,timeoutMs:150_000,viewport:{width:390,height:220}});
 t.diagnostic(JSON.stringify({errors:result.errors,gameplay:result.gameplay,visual:result.visual}));
 if(process.env.PUMP_EXPEDITION_SCREENSHOTS&&result.visualEvidence){
   await mkdir(process.env.PUMP_EXPEDITION_SCREENSHOTS,{recursive:true});
   for(const [phase,bytes] of Object.entries(result.visualEvidence))if(bytes)await writeFile(path.join(process.env.PUMP_EXPEDITION_SCREENSHOTS,phase+'.png'),bytes);
 }
 assert.equal(gate.check(code,result).ok,true,JSON.stringify(gate.check(code,result).errors));
 assert.equal(result.visual?.status,'observed');
 assert.notEqual(result.visual?.frames[0]?.sha256,result.visual?.frames[1]?.sha256);
 assert.ok(result.gameplay?.checks.some(c=>c.name==='Travel to the border ridge'&&c.status==='passed'));
});
