/** Private saved-draft source references, not live scene observations. */
export type ReferenceKind = 'entity' | 'asset' | 'structure' | 'component' | 'scene';
export type GameReference = {
  id: string; kind: ReferenceKind; label: string; apis: string[]; tags: string[];
  occurrences: number; lines: number[]; related: string[];
  editorId?: string; position?: [number, number];
};
export type ReferenceIndex = {
  schema: 1; version: number; digest: string; truncated: boolean;
  references: GameReference[];
};
