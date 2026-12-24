import {readEngineTechnique,techniqueStats} from '../genie/technique-library.ts';
const [mode,arg,section]=process.argv.slice(2);
if(mode==='stats')console.log(JSON.stringify(techniqueStats(),null,2));
else if(['search','guide','pack'].includes(mode)){
 const input=mode==='search'?{mode,query:arg??'',...(section?{category:section}:{})}:{mode,...(arg?{id:arg}:{}),...(section?{section}:{})};
 const result=readEngineTechnique(input);
 console.log(result.text);if(!result.ok)process.exitCode=1;
}else{console.error('Usage: technique-reference.mjs stats|search <topic> [category]|guide <id> [section]|pack [id]');process.exitCode=2}
