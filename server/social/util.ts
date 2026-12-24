import { HttpError } from '../errors.ts';
import type { SocialRequest, SocialDeps } from './contracts.ts';
export const me=(req:SocialRequest)=>{if(!req.user)throw new HttpError(401,'Sign in first');return req.user;};
export const is=(req:SocialRequest,method:string,pattern:string)=>req.method===method&&(pattern===''?req.parts.length===0:pattern.split('/').length===req.parts.length&&pattern.split('/').every((p,i)=>p===':'||p===req.parts[i]));
export const missing=()=>{throw new HttpError(404,'Not found');};
export const ok=(body:unknown={},status=200)=>({status,body});
export function text(raw:unknown,max:number,label='Text',min=1):string {
  if(typeof raw!=='string'||raw.length>max)throw new HttpError(400,label+' is invalid or too long');
  const clean=raw.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu,' ').trim();
  if(clean.length<min)throw new HttpError(400,label+' is required');return clean;
}
export function boundedId(raw:unknown,label='ID'){return text(raw,128,label).match(/^[a-zA-Z0-9_.:-]{1,128}$/)?String(raw):(()=>{throw new HttpError(400,label+' is invalid')})();}
export async function publicGame(deps:SocialDeps,id:string){const g=await deps.getGame(id);if(!g||g.live===null||g.unlisted)throw new HttpError(404,'No public game');return g;}
export async function ownedGame(deps:SocialDeps,id:string,user:string){const g=await deps.getGame(id);if(!g||g.ownerId!==user)throw new HttpError(404,'No such game');return g;}
