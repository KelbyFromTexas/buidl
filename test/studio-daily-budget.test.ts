import assert from 'node:assert/strict';
import {test} from 'node:test';
import {openLedger,POOL} from '../server/ledger.ts';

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


test('roadmap uses project markup and cannot borrow the pool or a delegated spending limit',()=>{
  const ledger=openLedger({file:':memory:',testCredits:true,markup:2,pool:{job:1,day:1}});
  try{
    ledger.setRules('g',{on:true,dayLimit:'3',jobLimit:'1'});
    ledger.credit('g','5','merge-credit');
    const free=ledger.poolSpender('user')!;
    assert.throws(()=>ledger.hold(POOL,'wish','invalid',undefined,undefined,true),/owner-funded wish/);
    assert.throws(()=>ledger.hold('g','wish','invalid',undefined,free,true),/owner-funded wish/);
    const manual=ledger.hold('g','wish','manual')!;
    assert.equal(manual.left(),.5);
    manual.spend(.25);manual.end();
    assert.equal(ledger.view('g').usedToday,'0.5');
    const stage=ledger.hold('g','wish','roadmap',undefined,undefined,true)!;
    assert.equal(stage.left(),1.25);
    stage.spend(2);stage.end();
    assert.equal(ledger.view('g').usedToday,'3');
    assert.equal(ledger.view('g').balance,'2');
    assert.equal(ledger.poolView().used,'0');
  }finally{ledger.close();}
});
