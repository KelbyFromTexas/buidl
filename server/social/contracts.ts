import type { DatabaseSync } from 'node:sqlite';
import type { User } from '../auth.ts';
import type { Game } from '../store.ts';
import type { createRooms } from '../rooms.ts';

export type SocialDeps = {
  db: DatabaseSync;
  getGame(id:string):Promise<Game|null>;
  listGames():Promise<Game[]>;
  snapshot:ReturnType<typeof createRooms>['snapshot'];
  publicActivity():Map<string,{players:number;rooms:number}>; // keyed by gameId:liveRevision, current public connected peers only
  recentActivity():Map<string,number>; // unique recent public account actions, no names or private events
  recordActivity(gameId:string,userId:string,kind:'chat'|'feedback'|'vote'|'rsvp'|'like'):void;
  /** True if either player blocked the other; never discloses which direction. */
  blocked(a:string,b:string):boolean;
  /** A public player opted in to invitations or private messages. */
  contactable(id:string):boolean;
};
export type SocialRequest = {
  method:string;
  parts:string[]; // segments following /api/social/<namespace>, exact length must be checked
  query:URLSearchParams;
  user:User|null;
  body:()=>Promise<Record<string,unknown>>;
};
export type SocialResult = {status?:number;body:unknown};
export type SocialService = {handle(req:SocialRequest):Promise<SocialResult>|SocialResult};
