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
};
export const SPATIAL_LIMIT: number;
export const SPATIAL_SCAN_LIMIT: number;
export function spatialRef(value:unknown, fallback:string):string;
export function validateSpatial(value:unknown):SpatialEvidence|null;
