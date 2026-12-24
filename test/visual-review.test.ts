import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { inspectScreenshot,reviewScreenshots,describeVisualReview } from '../genie/visual-review.ts';
import { createCandidateQualityGate,requiresVisualReview } from '../genie/candidate-quality.ts';
// Tiny RGB PNG fixture. Screenshot parser is not an asset ingestion API.
function png(checker=false, filter=0){
 const w=96,h=54,head=Buffer.alloc(13);head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=2;
 const raw=Buffer.alloc((w*3+1)*h);for(let y=0;y<h;y++){raw[y*(w*3+1)]=filter;for(let x=0;x<w;x++)raw.fill(checker?((Math.floor(x/6)+Math.floor(y/4))%2?180:20):0,y*(w*3+1)+1+x*3,y*(w*3+1)+4+x*3);}
 const chunk=(name:string,b:Buffer)=>{const c=Buffer.alloc(b.length+12);c.writeUInt32BE(b.length);c.write(name,4);b.copy(c,8);return c;};
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
export const visibleReport=()=>reviewScreenshots([{phase:'opening',image:png(true)},{phase:'progress',image:png(true)}]);
test('screenshot measurements distinguish blank output without claiming aesthetic quality',()=>{
 const blank=inspectScreenshot(png(),'opening');assert.equal(blank.status,'blank');assert.equal(blank.luminanceRange,0);
 const visible=inspectScreenshot(png(true),'progress');assert.equal(visible.status,'observed');assert.equal(visible.luminanceRange,160);assert.equal(visible.width,96);assert.equal(visible.height,54);assert.match(visible.sha256,/^[a-f0-9]{64}$/);
 const r=visibleReport();assert.equal(r.status,'observed');assert.match(describeVisualReview(r),/cannot certify beauty/);
 assert.equal(reviewScreenshots([{phase:'opening',image:png()}]).status,'unverified');
 assert.equal(reviewScreenshots([{phase:'opening',image:png()},{phase:'progress',image:png()}]).status,'blank');
 assert.equal(reviewScreenshots([{phase:'opening',image:png(true)},{phase:'progress',image:png()}]).status,'blank');
});
test('PNG processing is bounded and malformed images are unverified rather than fake passes',()=>{
 for(const bytes of [Buffer.alloc(0),Buffer.from('not an image'),png(true,6),png().subarray(0,30),Buffer.alloc(16_000_001)])assert.throws(()=>inspectScreenshot(bytes,'opening'));
 assert.equal(reviewScreenshots([{phase:'opening',image:Buffer.from('bad')}]).status,'unverified');
 const oversized=png();oversized.writeUInt32BE(100000,16);assert.throws(()=>inspectScreenshot(oversized,'opening'));
});
test('full-game visual evidence is required, but legacy or small edits are not rejected',()=>{
 const source='export default {setup(){}};',gate=createCandidateQualityGate(source),plain={ok:true,errors:[]};
 assert.equal(gate.check(source,plain).ok,true);gate.requireVisualReview();
 assert.equal(gate.check(source,plain).ok,false);
 const blank=reviewScreenshots([{phase:'opening',image:png()},{phase:'progress',image:png()}]);
 assert.match(gate.check(source,{...plain,visual:blank}).errors.join(),/nearly uniform/);
 assert.equal(gate.check(source,{...plain,visual:visibleReport()}).ok,true);
 for(const s of ['Create a platformer','Build a kart racing game','make a puzzle game','Build a first-person shooter','Create an MMORPG'])assert.equal(requiresVisualReview(s),true,s);
 for(const s of ['add a win condition','make the sky blue','make a game logo','create a character for a game','make a new game UI'])assert.equal(requiresVisualReview(s),false,s);
});

test('a vertical slice requires all four observed stages, not renamed or passive declarations',()=>{
 const steps=[{name:'Ready',stage:'start',expect:{shared:'score',equals:0}},
 {name:'Progress',stage:'progress',key:'KeyE',expect:{shared:'score',equals:1}},
 {name:'Finish',stage:'finish',key:'KeyF',expect:{shared:'won',equals:true}},
 {name:'Retry',stage:'retry',key:'KeyR',expect:{shared:'score',equals:0}}];
 const source=(items:unknown[])=>'export default {setup(){}}; export const playtest='+JSON.stringify({version:1,steps:items})+';';
 const gate=createCandidateQualityGate('');gate.requireVerticalSlice();
 const report={ok:true,errors:[],gameplay:{contract:true,samples:8,checks:steps.map(s=>({name:s.name,status:'passed' as const,detail:'Observed state transition'}))}};
 assert.equal(gate.check(source(steps),report).ok,true);
 assert.equal(gate.check(source(steps.slice(0,3)),report).ok,false);
 assert.equal(gate.check(source(steps.map(s=>s.stage==='finish'?{...s,stage:'progress'}:s)),report).ok,false);
 assert.equal(gate.check(source(steps.map(s=>s.stage==='retry'?{...s,key:undefined}:s)),report).ok,false);
 assert.equal(gate.check(source(steps),{...report,gameplay:{...report.gameplay,checks:report.gameplay.checks.map(c=>c.name==='Retry'?{...c,status:'unverified' as const}:c)}}).ok,false);
 assert.equal(gate.check(source(steps),{...report,gameplay:{...report.gameplay,checks:report.gameplay.checks.map(c=>c.name==='Finish'?{...c,status:'failed' as const}:c)}}).ok,false);
});
