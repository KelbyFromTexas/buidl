export class MetadataError extends Error {}
export function readMetadata(code: string, name: 'layout' | 'tweaks'): unknown;
export function writeMetadata(code: string, name: 'layout' | 'tweaks', data: object | null): string;
