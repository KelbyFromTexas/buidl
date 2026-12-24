// Social platform release checks use isolated real storage and loopback servers.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const root=resolve(import.meta.dirname,'..');
const npm=process.platform==='win32'?'npm.cmd':'npm';
const browser=process.argv.includes('--browser');
function run(label,cmd,args,{requireTests=false}={}){
  console.log('\n=== '+label+' ===');
  const r=spawnSync(cmd,args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe'],...(process.platform==='win32'&&cmd===npm?{shell:true}:{})});
  if(r.stdout)process.stdout.write(r.stdout);if(r.stderr)process.stderr.write(r.stderr);
  if(r.error||r.status!==0||requireTests&&!/^# skipped 0\s*$/m.test(r.stdout??''))throw Error(label+' failed or had skipped tests');
}
try{
  run('Typecheck',npm,['run','typecheck']);
  run('Core social checks',process.execPath,['--test','--test-concurrency=1','--test-reporter=tap',...['discovery','profiles','parties','chat','creator','events','platform-http'].map(n=>'test/social-'+n+'.test.ts')],{requireTests:true});
  if(browser){
    run('Web build',npm,['run','build']);
    run('Real browser journeys',process.execPath,['--test','--test-concurrency=1','--test-reporter=tap','test/social-platform-browser.test.ts'],{requireTests:true});
  }
  console.log(browser?'\nSOCIAL RELEASE GATE PASSED':'\nSOCIAL CORE GATE PASSED. Run verify:social:browser for browser validation.');
}catch(e){console.error(e.message);process.exitCode=1;}
