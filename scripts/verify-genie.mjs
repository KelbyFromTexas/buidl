// Deterministic release gate. All model calls are mocked/loopback fixtures, never a real provider.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
const root=resolve(import.meta.dirname,'..');
const browserMode=process.argv.includes('--browser');
const npm=process.platform==='win32'?'npm.cmd':'npm';
const env={...process.env};
const common=['--test','--test-concurrency=1','--test-reporter=tap'];
const core=[
  'audit-genie','genie-candidate-quality','gameplay-playtest','visual-review','art-direction','route',
  'genie-run-presentation','wish-run','genie-reliability-http','genie-reliability-fallback','genie-server-lifecycle','creator-ui','engine-handoff-client','engine-handoff-state',
  'handoff-protocol','handoff-room','handoff-integration','draft-room-reconnect','room-reliability',
  'studio-interview','studio-brief-store','studio-daily-budget','studio-http','studio-team-provider','studio-roadmap','studio-detached-wisher','studio-roadmap-transition',
];
const browser=[
  'genie-retry-browser','creator-browser','gameplay-playtest-browser','visual-review-browser',
  'adaptive-studio-browser','handoff-browser','draft-room-reconnect-browser','room-reliability-browser','underground-facility-browser','ledger',
];
function run(label,cmd,args,{strict=false}={}){
  console.log('\n=== '+label+' ===');
  const result=spawnSync(cmd,args,{cwd:root,env,encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe'],...(process.platform==='win32'&&cmd===npm?{shell:true}:{})});
  if(result.stdout)process.stdout.write(result.stdout);
  if(result.stderr)process.stderr.write(result.stderr);
  if(result.error||result.status!==0)throw new Error(label+' failed'+(result.error?': '+result.error.message:''));
  if(strict&&!/^# skipped 0\s*$/m.test(result.stdout??''))throw new Error(label+' did not complete every required browser test');
}
try{
  run('Typecheck',npm,['run','typecheck']);
  run('Core reliability checks',process.execPath,[...common,...core.map(name=>'test/'+name+'.test.ts')],{strict:true});
  if(browserMode){
    run('Production web build',npm,['run','build']);
    // The QA runner requires successful browser observations, not silent skips.
    if(!existsSync(resolve(root,'web/dist/index.html')))throw new Error('Web build is missing');
    for(const name of browser)run(name,process.execPath,[...common,'test/'+name+'.test.ts'],{strict:true});
  }
  console.log(browserMode?'\nGENIE RELEASE GATE PASSED (mocked providers + real browser flows)':'\nGENIE CORE GATE PASSED. Browser validation NOT RUN. Run npm run verify:genie:browser before release.');
}catch(e){console.error('\nGENIE RELEASE GATE FAILED: '+e.message);process.exitCode=1;}
