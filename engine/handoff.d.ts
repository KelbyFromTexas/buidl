export type HandoffJson = null | string | number | boolean | HandoffJson[] | { [key: string]: HandoffJson };
export type HandoffRecord = { [key: string]: HandoffJson };
export type HandoffVector = [number, number, number];
export type HandoffRide = [string, number] | null;
export interface HandoffState {
  version: 1;
  me: {
    pos: HandoffVector;
    vel: HandoffVector;
    yaw: number;
    pitch: number;
    onGround: boolean;
    data: HandoffRecord;
    ride?: HandoffRide;
    attached?: boolean;
  };
  camera: { position: HandoffVector; quaternion: [number, number, number, number]; mode: string };
  authority: { isHost: boolean; hostId: string | null; playerId: string };
  time: number;
  frame: number;
  things: Array<{ id: string; signature: string; state: HandoffRecord }>;
  holding?: string | null;
  shared?: HandoffRecord;
  baselines?: { me?: HandoffRecord; shared?: HandoffRecord; mode?: string; ride?: HandoffRide };
  clock?: boolean;
  save?: HandoffJson;
  custom?: { version: 1; data: HandoffJson };
  warnings?: string[];
  /** What the world was made of after setup, see engine/forming.js. */
  look?: string;
}
export interface HandoffReport {
  player: boolean;
  shared: boolean;
  things: number;
  custom: boolean;
  warnings: string[];
}
export const MAX_HANDOFF_BYTES: number;
export function validateHandoff(value: unknown): HandoffState;
export function markHandoffBaseline(world: any, game?: any): void;
export function captureHandoff(world: any, game?: any): HandoffState;
export function restoreHandoff(world: any, game: any, value: unknown): HandoffReport;
