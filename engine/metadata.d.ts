export class MetadataError extends Error {}
export function readMetadataStrict(code: string, name: 'layout' | 'tweaks' | 'playtest'): unknown;
export function readMetadata(code: string, name: 'layout' | 'tweaks'): unknown;
export function writeMetadata(code: string, name: 'layout' | 'tweaks', data: object | null): string;
