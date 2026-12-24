// Serializable, public-only discovery response understood by web and server.
import type {Genre,Mode,Style} from './discovery.ts';
export type DiscoveryCard={
  id:string;title:string;slug?:string;blurb?:string;live:number;cover?:number;picture?:string;createdAt:number;
  genre?:Genre;style?:Style;modes:Mode[];likes:number;maxPlayers:number;access:'open'|'invite';
  publicPlayers:number;publicRooms:number;recentAccounts:number;sampledAt:number;
};
export type DiscoveryResponse={
  games:DiscoveryCard[];sort:'trending'|'live'|'popular'|'new';matched:number;total:number;
  next:number|null;sampledAt:number;
};
