import assert from 'node:assert/strict';
import test from 'node:test';
import {friendlyRunStatus,geniePresentation,recordedProgress,TEST_REFINING,TEST_PASSED} from '../web/src/run-status.ts';
import type {Run} from '../web/src/runs.ts';
import type {RunReceipt} from '../genie/run-contract.ts';

const base:Run={running:true,status:'The Genie is working...',finished:0,items:[]};
const receipt=(phase:RunReceipt['status'],events:RunReceipt['events']):RunReceipt=>({id:'x',gameId:'game',base:1,prompt:'Make a game',constraints:'',context:[],review:false,status:phase,started:0,updated:1,events});
test('transient failed playtests show truthful refinement while retaining exact diagnostic history',()=>{
  const run={...base,status:TEST_REFINING,items:[{key:1,kind:'wish' as const,text:'Make an update'},{key:2,kind:'test' as const,text:'Playtest failed: TypeError missingInput',ok:false}]};
  assert.deepEqual(geniePresentation(run),{mood:'work',text:TEST_REFINING});
  assert.match(run.items[1]!.text,/TypeError missingInput/);
  assert.equal(friendlyRunStatus('Hmm, that one broke. Trying again…'),TEST_REFINING);
  assert.equal(friendlyRunStatus('Gameplay: 2 checks observed, 1 failed, 3 unverified.'),TEST_REFINING);
  assert.equal(friendlyRunStatus('Visual QA: blank (browser evidence)'),TEST_REFINING);
  assert.equal(friendlyRunStatus('Trying the game out...'),'Validating the update in a real game preview…');
  assert.equal(geniePresentation({...run,status:TEST_PASSED}).mood,'work');
});
test('a tracked run restores neutral progress and truthful terminal results from durable events',()=>{
  const failed=receipt('working',[{seq:1,at:0,event:{type:'test',ok:false,errors:['actual diagnostic']}}]);
  assert.equal(recordedProgress(failed),TEST_REFINING);
  assert.equal(recordedProgress(receipt('applying',[])),'Applying the validated update…');
  const error=receipt('failed',[{seq:2,at:1,event:{type:'error',message:'Candidate failed validation. Previous game unchanged.'}}]);
  assert.deepEqual(geniePresentation({...base,running:false,requestId:'x',receipts:[error]}),{mood:'sad',text:'Candidate failed validation. Previous game unchanged.'});
  const done=receipt('done',[{seq:3,at:2,event:{type:'done',version:2,summary:'Validated update saved.'}}]);
  assert.deepEqual(geniePresentation({...base,running:false,requestId:'x',receipts:[done]}),{mood:'happy',text:'Validated update saved.'});
  assert.equal(geniePresentation({...base,running:false,requestId:'x',receipts:[receipt('review',[])]}).text,'Update validated and ready for your review.');
  assert.equal(geniePresentation({...base,running:false,receipts:[error]}).text,'Candidate failed validation. Previous game unchanged.');
});
test('a prior run failure or test narration cannot pose as a new completed wish',()=>{
  assert.deepEqual(geniePresentation({...base,running:false,items:[{key:1,kind:'error',text:'old error'},{key:2,kind:'wish',text:'next wish'},{key:3,kind:'test',text:'Playtest failed',ok:false}]}),{mood:'idle',text:'What would you like to build?'});
  assert.deepEqual(geniePresentation({...base,running:false,items:[{key:1,kind:'wish',text:'wish'},{key:2,kind:'error',text:'Failed to finish. Previous version intact.'}]}),{mood:'sad',text:'Failed to finish. Previous version intact.'});
});
