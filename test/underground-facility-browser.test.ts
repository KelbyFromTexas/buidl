import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {testGame} from '../genie/test-game.ts';
import {launchChrome} from '../genie/browser.ts';
import {createCandidateQualityGate} from '../genie/candidate-quality.ts';

test('Below Signal: real curated facility, opening/progress browser captures and full input-driven mission', {timeout:220_000},async t=>{
  try {const b=await launchChrome();await b.close();} catch(e){if(process.env.GENIE_CHROME_PATH)throw e;return t.skip('Chrome unavailable');}
  const code=await readFile(new URL('../games-templates/underground-facility/game.js',import.meta.url),'utf8');
  const gate=createCandidateQualityGate('');gate.requireVisualReview();gate.requireVerticalSlice();
  const result=await testGame(code,{gameplay:true,visual:true,timeoutMs:150_000,viewport:{width:390,height:220}});
  t.diagnostic(JSON.stringify({errors:result.errors,visual:result.visual,gameplay:result.gameplay}));
  if(process.env.PUMP_FACILITY_SCREENSHOTS&&result.visualEvidence){
    await mkdir(process.env.PUMP_FACILITY_SCREENSHOTS,{recursive:true});
    for(const [phase,bytes] of Object.entries(result.visualEvidence))if(bytes)await writeFile(path.join(process.env.PUMP_FACILITY_SCREENSHOTS,phase+'.png'),bytes);
  }
  const accepted=gate.check(code,result);
  assert.equal(accepted.ok,true,JSON.stringify(accepted.errors));
  assert.equal(result.visual?.status,'observed');
  assert.equal(result.visualEvidence?.opening?.length!>0,true);
  assert.equal(result.visualEvidence?.progress?.length!>0,true);
  assert.notEqual(result.visual?.frames[0]?.sha256,result.visual?.frames[1]?.sha256);
});
