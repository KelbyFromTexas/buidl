// Public discovery never uses the room snapshot's total online count: that
// includes private rooms. Only the public room list of the current release is
// eligible, and a reserved reconnect slot is not a connected player.
import type { SocialDeps, SocialService } from './contracts.ts';
import { is,missing,ok } from './util.ts';
import { HttpError } from '../errors.ts';
import type { DiscoveryCard,DiscoveryResponse } from '../../sdk/social-discovery.ts';
export type { DiscoveryCard,DiscoveryResponse } from '../../sdk/social-discovery.ts';
import type { Game } from '../store.ts';
import { hostingOf } from '../hosting.ts';
import { matchesDiscovery,parseDiscoveryFilters,readDiscovery } from '../../sdk/discovery.ts';

const MAX_OFFSET=10_000, PAGE_MAX=48;
const orders=['trending','live','popular','new'] as const;
type Order=(typeof orders)[number];
const count=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0?n:0;
const compareId=(a:string,b:string)=>a<b?-1:a>b?1:0;
function numberParam(params:URLSearchParams,key:string,def:number,min:number,max:number){
  const raw=params.get(key);if(raw===null)return def;
  if(!/^\d{1,5}$/.test(raw)||Number(raw)<min||Number(raw)>max)throw new HttpError(400,'Invalid '+key);
  return Number(raw);
}

/** Explicit allowlist: never serialize the private draft revision, owner/builder
 * IDs, room keys, private/spectator counts, telemetry or pack provenance. */
const card=(g:Game):Omit<DiscoveryCard,'publicPlayers'|'publicRooms'|'recentAccounts'|'sampledAt'>=>{
  const h=hostingOf(g),d=readDiscovery(g.discovery);
  return {id:g.id,title:g.title,slug:g.slug,blurb:g.blurb,live:g.live!,
    // Existing cover is only useful if the public release still owns it.
    cover:g.cover===g.live?g.cover:undefined,picture:g.picture,createdAt:g.createdAt,
    genre:d.genre,style:d.style,
    modes:d.modes??[],likes:count(g.likes),maxPlayers:h.maxPlayers,access:h.access};
};
/** One bulk server-observed public occupancy map per request, keyed by
 * exact published release. Recent social accounts are deduplicated by the
 * activity service from public chat/feedback/votes/RSVP/likes over 24 hours.
 * No private or draft room state, no extrapolated players, no fake trend data.
 * Rank by live public players, recent distinct public accounts, occupied public
 * rooms, then lifetime likes and creation date/ID. */
export function createDiscovery(deps:SocialDeps,now:()=>number=Date.now):SocialService {
  return {async handle(req){
    if(!is(req,'GET',''))return missing();
    const raw=req.query.get('q')??'';if(raw.length>100)throw new HttpError(400,'Search is too long');
    const words=raw.trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0,8);
    const order=(req.query.get('sort')??'trending') as Order;
    if(!orders.includes(order))throw new HttpError(400,'Unknown discovery sort');
    const limit=numberParam(req.query,'limit',24,1,PAGE_MAX);
    const offset=numberParam(req.query,'offset',0,0,MAX_OFFSET);
    const filters=parseDiscoveryFilters(req.query);
    const games=(await deps.listGames()).filter(g=>matchesDiscovery(g,filters)&&words.every(w=>(g.title+' '+(g.blurb??'')).toLowerCase().includes(w)));
    const at=now(),live=deps.publicActivity(),recent=deps.recentActivity();
    const cards=games.map(g=>{
      const h=hostingOf(g);
      // An invite-only listing cannot advertise its existing room presence.
      const occupancy=h.access==='open'?live.get(g.id+':'+g.live):undefined;
      return {...card(g),publicPlayers:count(occupancy?.players),publicRooms:count(occupancy?.rooms),
        recentAccounts:count(recent.get(g.id)),sampledAt:at};
    });
    const chronological=(a:DiscoveryCard,b:DiscoveryCard)=>b.createdAt-a.createdAt||compareId(a.id,b.id);
    const popular=(a:DiscoveryCard,b:DiscoveryCard)=>b.likes-a.likes||chronological(a,b);
    const trending=(a:DiscoveryCard,b:DiscoveryCard)=>b.publicPlayers-a.publicPlayers||b.recentAccounts-a.recentAccounts||b.publicRooms-a.publicRooms||popular(a,b);
    const ranked=cards.filter(g=>order!=='live'||g.publicPlayers>0).sort(order==='popular'?popular:order==='new'?chronological:trending);
    return ok({games:ranked.slice(offset,offset+limit),sort:order,matched:games.length,total:ranked.length,next:offset+limit<ranked.length&&offset+limit<=MAX_OFFSET?offset+limit:null,
      sampledAt:at} satisfies DiscoveryResponse);
  }};
}
