import type { SpatialEvidence } from '../engine/spatial-evidence.js';

/** Shared wire data only: no provider keys, player state or internal reasoning. */
export type WishContext =
  | { kind: 'selection'; id: string }
  | { kind: 'code'; from: number; to: number }
  | { kind: 'asset'; id: string }
  | { kind: 'error'; text: string }
  | { kind: 'wish'; id: string }
  | { kind: 'spatial'; observation: SpatialEvidence };
export type WishRequest = { runId: string; base: number; review: boolean; context: WishContext[]; constraints: string; intent?: 'new-game'; mentor?: boolean };
export type RunEvent =
  | { type: 'status' | 'say'; text: string }
  | { type: 'route'; route: string; model?: string }
  | { type: 'test'; ok: boolean; errors: string[] }
  | { type: 'done'; version?: number; summary: string; tweaks?: Record<string, unknown>; partial?: true }
  | { type: 'review'; summary: string; partial?: true }
  | { type: 'error'; message: string };
export type RunPhase = 'working' | 'review' | 'applying' | 'done' | 'failed' | 'cancelled' | 'interrupted' | 'rejected';
export type RunReceipt = {
  id: string; gameId: string; base: number; prompt: string; constraints: string; context: WishContext[];
  review: boolean; mentor?: boolean; status: RunPhase; started: number; updated: number; version?: number; summary?: string; partial?: true;
  events: { seq: number; at: number; event: RunEvent }[];
};
export type CandidateReview = { id: string; base: number; before: string; after: string; summary: string; tweaks?: Record<string, unknown>; partial?: true };
export const isRunId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
