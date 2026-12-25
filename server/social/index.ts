import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { dataDir } from '../files.ts';
import { HttpError } from '../errors.ts';
import * as store from '../store.ts';
import type { createRooms } from '../rooms.ts';
import type { SocialDeps, SocialRequest } from './contracts.ts';
import {createDiscovery} from './discovery.ts';
import {createProfiles} from './profiles.ts';
import {createParties} from './parties.ts';
import {createChat,CHAT_RETENTION_SWEEP_MS} from './chat.ts';
import {createCreator} from './creator.ts';
import {createEvents} from './events.ts';

export function createSocialPlatform(rooms:ReturnType<typeof createRooms>) {
  const dir=dataDir();mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(path.join(dir,'social.sqlite'));
  let retentionTimer:ReturnType<typeof setInterval>|undefined;
  try{
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS social_activity(
        game TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, hour INTEGER NOT NULL,
        PRIMARY KEY(game,actor,kind,hour)
      ); CREATE INDEX IF NOT EXISTS social_activity_hour ON social_activity(hour);`);
    const hour=()=>Math.floor(Date.now()/3_600_000);
    function recordActivity(gameId:string,userId:string,kind:'chat'|'feedback'|'vote'|'rsvp'|'like'){
      // Store only a one-way internal identifier; count each actor once per
      // category/game/hour, not message volume. No private conversations here.
      const now=hour(),actor=createHash('sha256').update(userId).digest('hex');
      // Ranking analytics are ancillary. Do not fail an already committed
      // message, feedback, RSVP, or like and encourage a duplicate retry.
      try{
        db.prepare('DELETE FROM social_activity WHERE hour<?').run(now-24);
        const total=Number(db.prepare('SELECT COUNT(*) n FROM social_activity').get()!.n);
        if(total<50_000)db.prepare('INSERT OR IGNORE INTO social_activity VALUES(?,?,?,?)').run(gameId,actor,kind,now);
      }catch{console.error('Public social activity could not be recorded');}
    }
    function recentActivity(){
      return new Map(db.prepare('SELECT game,COUNT(DISTINCT actor) n FROM social_activity WHERE hour>? GROUP BY game').all(hour()-24).map(r=>[String(r.game),Number(r.n)]));
    }
    let profiles:ReturnType<typeof createProfiles>;
    const deps:SocialDeps={db,getGame:store.getGame,listGames:()=>store.listGames({published:true}),snapshot:rooms.snapshot,publicActivity:rooms.publicActivity,recentActivity,recordActivity,
      blocked:(a,b)=>profiles.blocked(a,b),contactable:id=>profiles.contactable(id)};
    profiles=createProfiles(deps);
    const services={discovery:createDiscovery(deps),profiles,parties:createParties(deps),chat:createChat(deps),creator:createCreator(deps),events:createEvents(deps)};
    let closed=false,active=0,waiters:Array<()=>void>=[];
    retentionTimer=setInterval(()=>{
      if(closed)return;
      try{services.chat.pruneExpired();}catch{console.error('Chat retention sweep failed; will retry');}
    },CHAT_RETENTION_SWEEP_MS);
    retentionTimer.unref();
    return {
      async handle(name:string,req:SocialRequest){
        if(closed)throw new HttpError(503,'Social service is stopping');
        if(!Object.hasOwn(services,name))throw new HttpError(404,'Not found');
        active++;
        try{return await services[name as keyof typeof services].handle(req);}finally{if(--active===0){for(const done of waiters)done();waiters=[];}}
      },
      recordActivity,
      blocked:profiles.blocked,
      canShowAchievements:profiles.canShowAchievements,
      async close(){if(closed)return;closed=true;clearInterval(retentionTimer);if(active)await new Promise<void>(resolve=>waiters.push(resolve));db.close();},
    };
  }catch(error){
    // A failed constructor has no close method for startServers to call.
    clearInterval(retentionTimer);
    try{db.close();}catch{console.error('Social database could not be closed after startup failure');}
    throw error;
  }
}
