import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { blankEntry, validateEntry, summary, parseArgs } from '../bench/quality.mjs';
import { VERSION, CASES, rubric, promptHash, hash } from '../bench/quality-suite.mjs';

test('five distinct immutable benchmark prompts and shared evidence rubric',()=>{
  assert.equal(CASES.length,5);
  assert.equal(new Set(CASES.map(c=>promptHash(c.id))).size,5);
  for(const c of CASES) {
    assert.equal(rubric(c.id).length,10);
    const e=blankEntry(c.id,'competitor');
    assert.equal(e.suite,VERSION);
    assert.equal(e.promptSha256,promptHash(c.id));
    const s=summary(e);
    assert.equal(s.generation,'not-run');
    assert.equal(s.costUsd,null);
    assert.equal(s.categories.gameplay.score,null);
    assert.equal(s.categories.gameplay.unverified,5);
    assert.equal(s.categories.art.unverified,3);
  }
});
test('never start a paid generation unless explicit opt-in and positive finite budget',()=>{
  const base=['generate','--case','hoop-race','--out','new'];
  assert.throws(()=>parseArgs(base),/requires/);
  assert.throws(()=>parseArgs([...base,'--allow-paid','--max-usd','0']),/requires/);
  assert.throws(()=>parseArgs([...base,'--allow-paid','--max-usd','Infinity']),/requires/);
  assert.equal(parseArgs([...base,'--allow-paid','--max-usd','2']).maxUsd,2);
  assert.throws(()=>parseArgs(['fixture','--case','hoop-race','--out','test','--allow-paid']),/only on generate/);
  assert.throws(()=>parseArgs(['fixture','--case','hoop-race','--out','test','--template','../unsafe']),/Unknown template/);
});
test('validate actual evidence, reject missing/tampered evidence and avoid misleading scores',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'bench-quality-'));
  try {
    const e=blankEntry('hoop-race','external');
    await validateEntry(e,dir);
    e.generation={status:'success',elapsedMs:1000,costUsd:0,costKind:'actual-usd',evidence:[]};
    await assert.rejects(validateEntry(e,dir),/need evidence/);
    await writeFile(path.join(dir,'evidence.txt'),'observed');
    const ref={file:'evidence.txt',sha256:hash('observed')};
    e.generation.evidence=[ref];
    e.generatedBy='manual model version';
    await assert.rejects(validateEntry(e,dir),/needs hashed/);
    e.artifact=ref; e.artifactSha256=ref.sha256; e.artifactKind='recording';
    await validateEntry(e,dir);
    e.checks.ordered={status:'pass',notes:'observed',evidence:[]};
    await assert.rejects(validateEntry(e,dir),/unsubstantiated/);
    e.checks.ordered.evidence=[ref];
    assert.equal(summary(e).categories.gameplay.score,null);
    assert.equal(summary(e).categories.gameplay.pass,1);
    for(const r of rubric(e.case).filter(r=>r.category==='gameplay')) e.checks[r.key]={status:'pass',notes:'observed',evidence:[ref]};
    await validateEntry(e,dir);
    assert.equal(summary(e).categories.gameplay.score,1);
    e.generation.status='partial';
    await assert.rejects(validateEntry(e,dir),/missing generated game/);
    e.generation.status='success';
    await writeFile(path.join(dir,'evidence.txt'),'tampered');
    await assert.rejects(validateEntry(e,dir),/hash mismatch/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
test('reject fixture generation claims and mismatched prompt versions',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'bench-quality-'));
  try {
    const e=blankEntry('moon-miners','buidl','fixture');
    await validateEntry(e,dir);
    e.promptSha256='bad';
    await assert.rejects(validateEntry(e,dir),/incompatible/);
    e.promptSha256=promptHash(e.case);
    e.generation.costUsd=0; e.generation.costKind='actual-usd';
    await assert.rejects(validateEntry(e,dir),/Unrun/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
