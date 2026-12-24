/** Profile showcase: an explicit, bounded selection of existing awards and
 * current platform-recorded creator milestones. Client-reported awards
 * cannot certify gameplay, wealth, rankings or entitlement to a prize. */
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from '../errors.ts';
import { isId, withLock } from '../files.ts';
import { findProfile } from '../players.ts';
import { cleanText, getGame, listGames, type Game } from '../store.ts';

export const MAX_ACHIEVEMENT_PINS = 6;
const MAX_ITEMS = 100;
const MAX_AWARD_GAMES = 200;
const MAX_AWARDS_PER_GAME = 100;
const AWARD_ID = /^[a-z0-9_-]{1,40}$/i;
const KEY = /^(?:a:[a-f0-9]{64}|m:[a-z-]{1,30})$/;
type Item = {
  key:string; title:string; description:string; source:'platform'|'game';
  verified:boolean; gameTitle?:string; at?:number;
};
type Candidate = Item & { gameId?:string };
export type ProfileAchievement = Item & {pinned:boolean};
export type ProfileAchievements = {items:ProfileAchievement[];pins:string[];maxPins:number};
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const timestamp=(x:unknown):x is number=>Number.isSafeInteger(x)&&Number(x)>=0&&Number(x)<=8_640_000_000_000_000;
const listed=(g:Game|undefined|null):g is Game=>!!g&&Number.isSafeInteger(g.live)&&Number(g.live)>0&&!g.unlisted;
const published=(g:Game):boolean=>Number.isSafeInteger(g.live)&&Number(g.live)>0;
const awardKey=(user:string,game:string,award:string)=>'a:'+createHash('sha256').update(JSON.stringify([user,game,award])).digest('hex');
const order=(a:Item,b:Item)=>Number(b.source==='platform')-Number(a.source==='platform')||(b.at??0)-(a.at??0)||a.key.localeCompare(b.key);

function milestoneItems(own:Game[],publicOnly:boolean):Item[] {
  const games=own.filter(g=>!publicOnly||listed(g)), releases=games.filter(published);
  const out:Item[]=[];
  const add=(key:string,title:string,description:string)=>out.push({key:'m:'+key,title,description,source:'platform',verified:true});
  // Derived afresh from current records, not a points system, a fabricated
  // activity history, or an award handed out from client requests.
  if(games.length)add('creator','Game creator',publicOnly?'Created a game that is currently publicly listed.':'Created a game in this account.');
  if(releases.length)add('publisher','Game publisher',publicOnly?'Has a listed public game release.':'Has a game with a current published release.');
  if(releases.some(g=>Number.isSafeInteger(g.plays)&&Number(g.plays)>0)){
    // The existing counter records accepted visits, not unique players,
    // hours played, a gameplay completion or this account's personal plays.
    add('first-visit','First recorded game visit','A published game from this creator has a platform-recorded visit. Not proof of gameplay or unique players.');
  }
  return out;
}

function validPins(raw:unknown):string[]{
  if(!object(raw)||Object.keys(raw).length!==1||!Array.isArray(raw.pins)||raw.pins.length>MAX_ACHIEVEMENT_PINS||
    !raw.pins.every(key=>typeof key==='string'&&KEY.test(key))||new Set(raw.pins).size!==raw.pins.length){
    throw new HttpError(400,'Choose up to six distinct achievement keys');
  }
  return raw.pins as string[];
}

export function createProfileAchievements(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS social_profile_achievement_pins(
    owner TEXT PRIMARY KEY,pins TEXT NOT NULL CHECK(json_valid(pins) AND json_type(pins)='array' AND json_array_length(pins)<=6)
  ) WITHOUT ROWID;`);
  const stored=(id:string):string[]=>{
    const row=db.prepare('SELECT pins FROM social_profile_achievement_pins WHERE owner=?').get(id);
    if(!row)return [];
    const raw:unknown=JSON.parse(String(row.pins));
    return Array.isArray(raw)?raw.filter((x):x is string=>typeof x==='string'&&KEY.test(x)).slice(0,MAX_ACHIEVEMENT_PINS):[];
  };

  async function collect(id:string,publicOnly:boolean,preferred:string[]):Promise<ProfileAchievements>{
    const [profile,owned,initialPublic]=await Promise.all([findProfile(id).catch(()=>null),listGames({ownerId:id}),listGames({published:true})]);
    const visible=new Map(initialPublic.filter(listed).map(g=>[g.id,g]));
    const ownById=new Map(owned.map(g=>[g.id,g]));
    const candidates:Candidate[]=[];
    if(profile?.id===id&&object(profile.achievements)){
      const groups=Object.entries(profile.achievements).filter(([gameId,awards])=>isId(gameId)&&object(awards)).slice(0,MAX_AWARD_GAMES);
      for(const [gameId,raw] of groups){
        if(publicOnly&&!visible.has(gameId))continue;
        if(!object(raw))continue;
        const known=visible.get(gameId)??ownById.get(gameId);
        const gameTitle=known?cleanText(known.title,80)||'Game':'Unavailable or private game';
        for(const [awardId,a] of Object.entries(raw).slice(0,MAX_AWARDS_PER_GAME)){
          if(!AWARD_ID.test(awardId)||!object(a)||!timestamp(a.at))continue;
          const title=cleanText(a.title,60);
          if(!title)continue;
          candidates.push({key:awardKey(id,gameId,awardId),title,source:'game',verified:false,gameId,gameTitle,at:a.at,
            description:'Client-reported achievement. Not verified against a specific release, ranking, or reward.'});
        }
      }
    }
    candidates.sort(order);
    // Keep saved pins visible when newer awards would otherwise displace them.
    // Fetch fresh game records for only the bounded selection (including pins).
    // A final index snapshot seals earlier reads against visibility changes
    // while later files were loading.
    const pinSet=new Set(preferred);
    const chosen=[...candidates.filter(c=>pinSet.has(c.key)),...candidates.filter(c=>!pinSet.has(c.key))].slice(0,MAX_ITEMS+MAX_ACHIEVEMENT_PINS);
    const gameIds=[...new Set(chosen.map(c=>c.gameId!))];
    const refreshed=new Map<string,Game|null>();
    for(let i=0;i<gameIds.length;i+=16){
      await Promise.all(gameIds.slice(i,i+16).map(async gameId=>{refreshed.set(gameId,await getGame(gameId).catch(()=>null));}));
    }
    const [latestOwned,latestPublished]=await Promise.all([listGames({ownerId:id}),listGames({published:true})]);
    const finalPublic=new Map(latestPublished.filter(listed).map(g=>[g.id,g]));
    const finalOwn=new Map(latestOwned.map(g=>[g.id,g]));
    const awards:Item[]=chosen.flatMap(({gameId,...c})=>{
      const fresh=refreshed.get(gameId!);
      if(publicOnly&&(!listed(fresh)||!finalPublic.has(gameId!)))return [];
      const known=(listed(fresh)&&finalPublic.get(gameId!))||(fresh?.ownerId===id&&finalOwn.get(gameId!));
      return [{...c,gameTitle:known?cleanText(known.title,80)||'Game':'Unavailable or private game'}];
    });
    // Milestones only represent current authoritative owned records. Public
    // calculations never count a draft or unlisted release.
    const milestoneGames=publicOnly?[...finalPublic.values()].filter(game=>game.ownerId===id):latestOwned;
    const items=[...milestoneItems(milestoneGames,publicOnly),...awards].sort(order);
    const pins=preferred.filter(key=>items.some(item=>item.key===key));
    const byKey=new Map(items.map(item=>[item.key,item]));
    const pinItems=pins.flatMap(key=>{const item=byKey.get(key);return item?[item]:[];});
    return {pins,maxPins:MAX_ACHIEVEMENT_PINS,items:[...pinItems,...items.filter(item=>!pins.includes(item.key))].slice(0,MAX_ITEMS)
      .map(item=>({...item,pinned:pins.includes(item.key)}))};
  }

  async function get(id:string,publicOnly:boolean){return collect(id,publicOnly,stored(id));}
  async function set(id:string,raw:unknown){
    const pins=validPins(raw);
    return withLock('profile-achievements:'+id,async()=>{
      const response=await collect(id,false,pins);
      // No arbitrary custom badges or awards; only an achievement earned in
      // the current records is eligible. Resubmit if an item disappeared.
      if(response.pins.length!==pins.length)throw new HttpError(409,'An achievement is no longer available');
      db.prepare('INSERT INTO social_profile_achievement_pins(owner,pins) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET pins=excluded.pins').run(id,JSON.stringify(pins));
      return response;
    });
  }
  return {get,set};
}
