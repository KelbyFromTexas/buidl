// No provider call unless explicit "generate --allow-paid --max-usd N"; see docs/BUIDL-GAME-QUALITY-BENCHMARK.md.
import { readFile, writeFile, mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { VERSION, CASES, CASE_BY_ID, hash, promptHash, rubric } from './quality-suite.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
const seed = 42207;
const maxEvidenceBytes = 100 * 1024 * 1024;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][\w.-]{0,63}$/.test(id) && id !== '..';
const measured = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const text = v => typeof v === 'string' && !!v.trim();
const revision = () => {
  try { return execFileSync('git', ['rev-parse','HEAD'], {cwd:ROOT,encoding:'utf8'}).trim(); } catch { return null; }
};

export function blankEntry(id, name, source='generated') {
  if (!CASE_BY_ID(id) || !validId(name) || !['generated','fixture'].includes(source)) throw new Error('Invalid case/platform/source');
  return {
    suite: VERSION, case: id, promptSha256: promptHash(id), platform: name, source,
    runId: 'run-1', generatedBy: null, artifactSha256: null, artifact: null, artifactKind: null, baseline: null, revision: null,
    generation: { status: 'not-run', elapsedMs: null, costUsd: null, costKind: null, evidence: [] },
    checks: Object.fromEntries(rubric(id).map(r=>[r.key,{ status:'not-run', notes:'', evidence:[] }])),
    automatedSmoke: [],
  };
}

async function verifyEvidence(ref, root) {
  if (!ref || !text(ref.file) || !/^[a-f0-9]{64}$/.test(ref.sha256) || path.isAbsolute(ref.file) || ref.file.includes('\\')) throw new Error('Invalid evidence reference');
  const base = await realpath(root), file = await realpath(path.resolve(root, ref.file));
  if (!file.startsWith(base+path.sep)) throw new Error('Evidence outside the manifest directory');
  const info = await stat(file);
  if (!info.isFile() || info.size > maxEvidenceBytes) throw new Error('Invalid or oversized evidence file: '+ref.file);
  if (hash(await readFile(file)) !== ref.sha256) throw new Error('Evidence hash mismatch: '+ref.file);
}

export async function validateEntry(e, root) {
  if(e?.suite!==VERSION || !CASE_BY_ID(e.case) || e.promptSha256!==promptHash(e.case) || !validId(e.platform) || !validId(e.runId) || !['generated','fixture'].includes(e.source)) throw new Error('Invalid entry or incompatible suite/prompt');
  const g=e.generation;
  if(!g || !['not-run','success','partial','failed'].includes(g.status) || ![null,'actual-usd','api-list-estimate'].includes(g.costKind) || !(g.costUsd===null ? g.costKind===null : measured(g.costUsd) && g.costKind!==null) || !(g.elapsedMs===null || measured(g.elapsedMs)) || !Array.isArray(g.evidence)) throw new Error('Invalid generation measurement');
  if(g.status==='not-run' && (g.costUsd!==null || g.elapsedMs!==null || g.evidence.length)) throw new Error('Unrun generation cannot contain measurements');
  if(g.status!=='not-run' && (!g.evidence.length || !text(e.generatedBy))) throw new Error('Generation measurements need evidence and model/version/source');
  if(e.source==='fixture' && g.status!=='not-run') throw new Error('Fixtures are not generated entries');
  if(e.source==='generated' && ['success','partial'].includes(g.status) && !e.artifact) throw new Error('Generated result needs hashed source/export or gameplay recording');
  if(e.artifactSha256!==null && (!/^[a-f0-9]{64}$/.test(e.artifactSha256) || e.artifact?.sha256!==e.artifactSha256 || !['source','export','recording'].includes(e.artifactKind))) throw new Error('Invalid artifact hash/reference');
  if(e.baseline!=null) await verifyEvidence(e.baseline,root);
  if(e.artifact!==null) { if(e.artifact?.sha256!==e.artifactSha256 || !['source','export','recording'].includes(e.artifactKind)) throw new Error('Artifact hash mismatch'); await verifyEvidence(e.artifact,root); }
  for(const ref of g.evidence) await verifyEvidence(ref,root);
  if(!e.checks || Object.keys(e.checks).length!==rubric(e.case).length) throw new Error('Invalid rubric');
  for(const r of rubric(e.case)) {
    const c=e.checks[r.key];
    if(!c || !['pass','fail','not-run'].includes(c.status) || !Array.isArray(c.evidence) || (c.status!=='not-run' && (!text(c.notes)||!c.evidence.length))) throw new Error('Invalid/unsubstantiated check: '+r.key);
    if(c.status==='not-run' && c.evidence.length) throw new Error('Unrun check has evidence: '+r.key);
    if(c.status!=='not-run' && e.source==='generated' && g.status!=='success') throw new Error('Cannot review a missing generated game');
    for(const ref of c.evidence) await verifyEvidence(ref,root);
  }
  if(!Array.isArray(e.automatedSmoke)) throw new Error('Missing automated smoke array');
  for(const s of e.automatedSmoke) {
    if(!['desktop','phone'].includes(s.profile) || !['pass','fail','unavailable'].includes(s.status) || !measured(s.elapsedMs) || !Array.isArray(s.evidence) || !s.evidence.length) throw new Error('Invalid automated smoke');
    for(const ref of s.evidence) await verifyEvidence(ref,root);
  }
  return e;
}

export function summary(e) {
  const categories = Object.fromEntries(['gameplay','art','stability'].map(category => {
    const statuses=rubric(e.case).filter(r=>r.category===category).map(r=>e.checks[r.key].status);
    const pass=statuses.filter(x=>x==='pass').length, fail=statuses.filter(x=>x==='fail').length;
    return [category,{pass,fail,unverified:statuses.length-pass-fail,total:statuses.length,score:pass+fail===statuses.length ? pass/statuses.length : null}];
  }));
  return {case:e.case,platform:e.platform,runId:e.runId,source:e.source,generation:e.generation.status,elapsedMs:e.generation.elapsedMs,costUsd:e.generation.costUsd,costKind:e.generation.costKind,categories,automatedSmoke:e.automatedSmoke.map(s=>({profile:s.profile,status:s.status,elapsedMs:s.elapsedMs,stats:s.stats??null,gameplay:s.gameplay??null,screenshot:s.screenshot??false}))};
}

async function save(root,file,data) {
  const bytes=typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data,null,2)+'\n';
  await writeFile(path.join(root,file),bytes,{flag:'wx'});
  return {file,sha256:hash(bytes)};
}
async function newDir(dir) { await mkdir(path.dirname(dir),{recursive:true}); await mkdir(dir); }
function outputError(err) { return String(err?.message??err).replace(/https?:\/\/[^\s]+/g,'[url]').slice(0,800); }

async function smoke(code, out, profile, {testGame}) {
  const start=performance.now();
  let result;
  try {
    result=await testGame(code,{gameplay:true,bot:8,seed,viewport:profile==='phone'?{width:390,height:844}:{width:1280,height:720},timeoutMs:90000});
  } catch(err) { result={ok:false,errors:[outputError(err)],unavailable:true}; }
  // A browser/renderer infrastructure failure cannot prove a game's instability.
  const status=result.unavailable || result.errors?.some(s=>/executable|browser.*(closed|launch|timeout)|failed to launch|webgl.*(unavailable|not supported)/i.test(s))?'unavailable':result.ok?'pass':'fail';
  const item={profile,seed,botSeconds:8,elapsedMs:Math.round(performance.now()-start),status,stats:result.stats??null,gameplay:result.gameplay??null,screenshot:!!result.screenshot,errors:result.errors??[]};
  const evidence=[];
  if(result.screenshot) evidence.push(await save(out,profile+'.png',result.screenshot));
  evidence.push(await save(out,profile+'.json',item));
  return {...item,evidence};
}

async function runEntry(id, output, opts) {
  const e=blankEntry(id,'buidl',opts.mode==='generate'?'generated':'fixture');
  e.revision=revision();
  await newDir(output);
  let code;
  const template=opts.template??'blank';
  if(opts.mode==='fixture') {
    code=await readFile(path.join(ROOT,'games-templates',template,'game.js'),'utf8');
    e.generatedBy='Existing '+template+' starter, not prompt-generated';
  } else {
    // Keep real provider metrics, reservation, caches and any writes isolated per benchmark.
    process.env.DATA_DIR=path.join(output,'run-data');
    process.env.GENIE_DAILY_BUDGET_USD=String(opts.maxUsd);
    const {grantWish,genieMode}=await import('../genie/index.ts');
    const mode=genieMode();
    if(mode!=='api') throw new Error('Generation benchmark requires explicit API configuration. Subscription CLI is not a measured cash cost.');
    e.generatedBy=mode+'; configured model '+(process.env.GENIE_MODEL??'default; see route events');
    const base=await readFile(path.join(ROOT,'games-templates','blank','game.js'),'utf8');
    e.baseline=await save(output,'starting-game.js',base);
    const marks=[];
    let spend=0, start=performance.now(), failure=null, partial=false;
    try {
      const result=await grantWish({gameId:'qbench0001',code:base,wish:CASE_BY_ID(id).prompt,history:[],purse:{spend:n=>spend+=n,empty:()=>spend>=opts.maxUsd},onEvent:x=>{marks.push({ms:Math.round(performance.now()-start),type:x.type,route:x.route,model:x.model,ok:x.ok})}});
      code=result.code; partial=result.partial===true;
    } catch(err) { failure=outputError(err); }
    const elapsedMs=Math.round(performance.now()-start);
    const status=code?(partial?'partial':'success'):'failed';
    const evidence=[await save(output,'generation.json',{status,elapsedMs,costUsd:spend,costKind:'api-list-estimate',softBudgetUsd:opts.maxUsd,events:marks,error:failure})];
    e.generation={status,elapsedMs,costUsd:code||spend>0?spend:null,costKind:code||spend>0?'api-list-estimate':null,evidence};
  }
  if(code) {
    e.artifactSha256=hash(code);
    e.artifact=await save(output,'game.js',code); e.artifactKind='source';
    const tester=await import('../genie/test-game.ts');
    for(const profile of opts.profiles) e.automatedSmoke.push(await smoke(code,output,profile,tester));
  }
  await save(output,'manifest.json',e);
  console.log(JSON.stringify(summary(e),null,2));
  return e;
}
export function parseArgs(args) {
  const [mode,...rest]=args;
  if(mode==='compare') {
    if(!rest.length) throw new Error('Provide manifest files to compare');
    return {mode,files:rest};
  }
  if(mode==='briefs') { if(rest.length) throw new Error('briefs takes no options'); return {mode}; }
  const opts={mode,profiles:['desktop','phone']};
  const seen=new Set();
  for(let i=0;i<rest.length;i++){
    const key=rest[i];
    if(seen.has(key)) throw new Error('Duplicate option: '+key);
    seen.add(key);
    if(key==='--allow-paid') opts.allowPaid=true;
    else if(['--case','--out','--template','--platform','--max-usd','--profiles'].includes(key)){
      const val=rest[++i];
      if(!val||val.startsWith('--')) throw new Error('Missing value: '+key);
      opts[{'--case':'id','--out':'out','--template':'template','--platform':'platform','--max-usd':'maxUsd','--profiles':'profiles'}[key]]=key==='--max-usd'?Number(val):key==='--profiles'?val.split(','):val;
    } else throw new Error('Unknown option: '+key);
  }
  if(!['fixture','generate','init'].includes(mode)||!CASE_BY_ID(opts.id)||!opts.out) throw new Error('Use briefs, compare MANIFEST..., or fixture/init/generate --case ID --out NEW_DIRECTORY');
  if(opts.profiles.some(x=>!['desktop','phone'].includes(x))||new Set(opts.profiles).size!==opts.profiles.length) throw new Error('Invalid profiles');
  if(opts.template && !['blank','field','colossus'].includes(opts.template)) throw new Error('Unknown template');
  if(mode==='generate') {
    if(!opts.allowPaid || !measured(opts.maxUsd) || opts.maxUsd===0) throw new Error('Paid generation requires --allow-paid --max-usd positive amount (soft limit)');
    if(opts.template||opts.platform) throw new Error('Generation always uses the fixed starter and platform');
  } else if(opts.allowPaid || opts.maxUsd!==undefined) throw new Error('Paid options accepted only on generate');
  if(mode==='init'&&!validId(opts.platform)) throw new Error('Manual entry needs --platform name');
  return opts;
}
async function main(args) {
  const opts=parseArgs(args);
  if(opts.mode==='briefs') {
    console.log(JSON.stringify({suite:VERSION,cases:CASES.map(c=>({...c,promptSha256:promptHash(c.id),rubric:rubric(c.id)}))},null,2));return;
  }
  if(opts.mode==='compare'){
    const rows=[], ids=new Set();
    for(const f of opts.files){
      const e=await validateEntry(JSON.parse(await readFile(f,'utf8')),path.dirname(path.resolve(f)));
      const key=[e.case,e.platform,e.source,e.runId].join('/');
      if(ids.has(key)) throw new Error('Duplicate run: '+key);
      ids.add(key); rows.push(summary(e));
    }
    const generated=rows.filter(r=>r.source==='generated');
    const platforms=[...new Set(generated.map(r=>r.platform))];
    const coverage=platforms.map(platform=>({platform,cases:CASES.map(c=>({case:c.id,runs:generated.filter(r=>r.platform===platform&&r.case===c.id).map(r=>({runId:r.runId,status:r.generation})),}))}));
    console.log(JSON.stringify({suite:VERSION,coverage,comparison:generated,fixtures:rows.filter(r=>r.source==='fixture'),note:'Scores are null until every check in that category has evidence. Automated smoke differs from the shared manual stability rubric. Compare like cost kinds only; not a leaderboard.'},null,2));return;
  }
  const output=path.resolve(opts.out);
  if(opts.mode==='init'){
    await newDir(output);
    await save(output,'prompt.txt',CASE_BY_ID(opts.id).prompt);
    await save(output,'rubric.json',rubric(opts.id));
    await save(output,'manifest.json',blankEntry(opts.id,opts.platform));
    return;
  }
  await runEntry(opts.id,output,opts);
}
if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)
  main(process.argv.slice(2)).catch(e=>{console.error(outputError(e));process.exitCode=1;});
