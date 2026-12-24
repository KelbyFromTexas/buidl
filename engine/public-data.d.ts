export const DATA_TIMEOUT_MS: number;
export const DATA_MAX_PENDING: number;
export const DATA_MAX_PER_MINUTE: number;
export const DATA_MAX_BYTES: number;
export type DataRequest = {source:'weather';params:{lat:number;lon:number}} | {source:'encyclopedia';params:{topic:string}};
export type DataError = 'invalid-request'|'unavailable'|'busy'|'rate-limit'|'timeout'|'offline'|'forbidden'|'not-found'|'bad-response';
export type DataFailure = {ok:false;error:DataError};
export type Attribution = {name:string;url:string;license:string};
type DataMetadata = {ok:true;fetchedAt:number;expiresAt:number;attribution:Attribution};
export type WeatherData = {latitude:number;longitude:number;temperatureC:number;windKph:number;weatherCode:number;isDay:boolean;observedAt:string};
export type EncyclopediaData = {title:string;description:string;extract:string};
export type WeatherAnswer = DataMetadata & {source:'weather';data:WeatherData};
export type EncyclopediaAnswer = DataMetadata & {source:'encyclopedia';data:EncyclopediaData};
export type DataAnswer = DataFailure | WeatherAnswer | EncyclopediaAnswer;
export function parseDataRequest(source:unknown, params:unknown):DataRequest|null;
export function dataFailure(error?:unknown):DataFailure;
export function parseDataAnswer(source:DataRequest['source'],payload:unknown):WeatherAnswer|EncyclopediaAnswer|null;
export interface PublicData {
  get(source:'weather',params:{lat:number;lon:number}):Promise<WeatherAnswer|DataFailure>;
  get(source:'encyclopedia',params:{topic:string}):Promise<EncyclopediaAnswer|DataFailure>;
}
export function createPublicData(request?:(req:DataRequest)=>Promise<DataAnswer>):PublicData;
export function createDataClient(options:{
  send(message:DataRequest & {id:number}):void;
  available():boolean;
  now?:()=>number;
  setTimer?:(fn:()=>void,delay:number)=>unknown;
  clearTimer?:(handle:any)=>void;
}):{readonly pending:number;request(req:DataRequest):Promise<DataAnswer>;receive(id:number,answer:unknown):void};
