export type SpatialObject = {
  kind: 'thing'|'mesh'|'solid'|'rigid'|'sensor';
  ref: string;
  measured: 'vertices'|'geometry-envelope'|'stored-solid'|'rapier-shape';
  min: number[];
  max: number[];
  hidden: boolean;
  /** Column-major world transform, only for scene geometry. */
  matrix?: number[];
};
export type SpatialEvidence = {
  version:1;
  frame:number;
  center:number[];
  truncated:boolean;
  objects:SpatialObject[];
  intelligence?:WorldIntelligence;
};
export const SPATIAL_LIMIT: number;
export const SPATIAL_SCAN_LIMIT: number;
export function spatialRef(value:unknown, fallback:string):string;
export function validateSpatial(value:unknown):SpatialEvidence|null;
export type WorldIntelligence = {
  camera?: {position:number[];direction:number[];inFrame:('hidden'|'intersects-frustum'|'outside-frustum')[]};
  reachability?: {method:'ground-solid-grid'; cell:1; origin:number[]; rows:string[]; grounded:boolean; partial:boolean; controller:'stock-ground'|'unsupported'};
  navmesh?: {status:'not-registered'|'unavailable'}|{status:'registered';ref:string;triangleCount:number;triangles:number[][];partial:boolean};
  animations?: {items:{ref:string;clip:string;time:number;duration:number;weight:number}[];partial:boolean};
  constraints?: {items:{a:string;b:string;type:'ball'|'hinge'|'fixed'|'rope'|'other';anchorA:number[];anchorB:number[]}[];partial:boolean};
  events?: {sinceFrame:number;counts:Record<'welcome'|'join'|'leave'|'emote'|'room-observation'|'custom'|'interaction'|'jump'|'error',number>;recent?:{kind:'welcome'|'join'|'leave'|'emote'|'room-observation'|'custom'|'interaction'|'jump'|'error';frame:number}[]};
  performance?: {frames:number;windowMs:number;averageMs:number;peakMs:number;updateMs:number;drawSubmitMs:number;uiMs:number;calls:number;triangles:number;textures:number;geometries:number};
};
export const MAX_SPATIAL_CHARS:number;
