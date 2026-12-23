export type Layout = Record<string, unknown>;
export const PIECES: Record<string, unknown>;
export const DOES: string[];
export function cleanLayout(raw: unknown): Layout;
export function readLayout(code: string): Layout;
export function writeLayout(code: string, layout: unknown): string;
export function describeLayout(layout: Layout): string;
export function createStage(world: any): any;
