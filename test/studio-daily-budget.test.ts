import assert from 'node:assert/strict';
import {test} from 'node:test';
import {openLedger} from '../server/ledger.ts';

test('owner roadmap reserves remaining daily project allowance, while ordinary wishes keep the existing per-job protection',()=>{
 const ledger=openLedger({file:':memory:',testCredits:true,markup:1});
 try {
   assert.throws(()=>ledger.hold('g','wish','roadmap',undefined,undefined,true),/funded project budget/);
   ledger.setRules('g',{on:true,dayLimit:'4',jobLimit:'1'});
   ledger.credit('g','10','studio-test-credit');
   const ordinary=ledger.hold('g','wish','manual')!;
   assert.equal(ledger.view('g').held,'1');
   ordinary.spend(.5);ordinary.end();
   const stage=ledger.hold('g','wish','approved stage',undefined,undefined,true)!;
   assert.equal(ledger.view('g').held,'3.5');
   assert.throws(()=>ledger.hold('g','wish','concurrent',undefined,undefined,true),/budget for today/);
   stage.spend(2);stage.end();stage.end();
   assert.equal(ledger.view('g').usedToday,'2.5');
   const remaining=ledger.hold('g','wish','next stage',undefined,undefined,true)!;
   assert.equal(ledger.view('g').held,'1.5');
   remaining.spend(8); // in-flight provider overrun remains platform loss, not creator debt
   remaining.end();
   assert.equal(ledger.view('g').usedToday,'4');assert.equal(ledger.view('g').balance,'6');
   assert.throws(()=>ledger.hold('g','wish','blocked',undefined,undefined,true),/budget for today/);
   assert.throws(()=>ledger.hold('g','plan','invalid',undefined,undefined,true),/owner-funded wish/);
 } finally {ledger.close();}
});
