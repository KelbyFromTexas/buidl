/** Cheap source checks: parsing and declarative contract only. Never evaluate a game in Node. */
import { stripTypeScriptTypes } from 'node:module';
import { MAX_CODE_BYTES } from '../server/store.ts';
import { readPlaytest } from './gameplay-playtest.ts';

export function preflightSource(code:string, gameplay=true):string[]{
  if(Buffer.byteLength(code)>MAX_CODE_BYTES)return [`game.js is over the ${MAX_CODE_BYTES} byte limit`];
  try{
    const stripped=stripTypeScriptTypes(code);
    if(stripped!==code)return ['Static preflight: game.js must be plain JavaScript, not TypeScript.'];
  }catch(error){
    return ['Static preflight syntax error: '+(error as Error).message.slice(0,400)];
  }
  // This is a cheap presence check, not a proof of module semantics. Browser
  // validation remains mandatory for every actual candidate.
  if(!/\bexport\s+default\b/.test(code))return ['Static preflight: game.js needs an export default.'];
  const tsl=/\bfrom\s*['"](three\/(?:tsl|webgpu))['"]|\bimport\s*\(\s*['"](three\/(?:tsl|webgpu))['"]/.exec(code);
  if(tsl)return [`Static preflight: '${tsl[1]??tsl[2]}' exists on only one of the two renderers. Use world.materials.effect and world.fx, which work on both.`];
  if(gameplay){
    try{readPlaytest(code);}catch(error){return [String((error as Error).message).slice(0,600)];}
  }
  return [];
}
