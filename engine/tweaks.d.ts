export const ADD: Record<string, string>;
export const MAX_ADDS: number;
export const SKIES: Record<string, object>;
export const SCHEMA: Record<'speed' | 'jump' | 'gravity' | 'distance', { min: number; max: number; base: number }>;
export function cleanTweaks(raw: unknown): Record<string, number | string>;
export function applyTweaks(world: unknown, raw: unknown, before?: object): Record<string, number | string>;
export function readTweaks(code: string): Record<string, number | string>;
export function writeTweaks(code: string, tweaks: unknown): string;
