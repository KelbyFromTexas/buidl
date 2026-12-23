export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type FieldType = 'number' | 'integer' | 'string' | 'boolean' | 'json' | 'array' | 'object';
export type Field = FieldType | {
  type: FieldType;
  optional?: boolean;
  default?: Json;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  items?: Field;
  fields?: FieldMap;
  enum?: Json[];
};
export type FieldMap = Record<string, Field>;
export type ComponentSchema = { version?: number; fields: FieldMap } | FieldMap;
export type SchemaRegistry = Record<string, ComponentSchema>;
export type NormalizedSchema = Readonly<{ version: number; fields: Readonly<FieldMap> }>;
export type NormalizedRegistry = Readonly<Record<string, NormalizedSchema>>;
export type Components = Record<string, JsonObject>;
export type Entity = { id: string; components: Components };
export type PortableSnapshot = { version: 1; tick: number; entities: Entity[] };
export type WorldSnapshot = PortableSnapshot & {
  tickHz: number;
  rngState: number;
  schemaVersions: Record<string, number>;
};
export type TickContext = Readonly<{
  tick: number;
  dt: number;
  inputs: Json;
  random(): number;
}>;
export type System = (world: World, context: TickContext) => void;
export type Change = {
  revision: number;
  tick: number;
  id: string;
  kind: 'spawn' | 'set' | 'unset' | 'remove';
  component?: string;
};
export interface World {
  readonly schemas: NormalizedRegistry;
  readonly tick: number;
  readonly tickHz: number;
  readonly dt: number;
  readonly revision: number;
  readonly size: number;
  spawn(id: string, components?: Components): Entity;
  get(id: string): Entity | undefined;
  has(id: string): boolean;
  set(id: string, component: string, value: JsonObject): JsonObject;
  unset(id: string, component: string): boolean;
  remove(id: string): boolean;
  query(...names: string[]): Entity[];
  changesSince(since?: number): { from: number; to: number; reset: boolean; changes: Change[] };
  random(): number;
  step(systems?: System[] | System, inputs?: Json): number;
  snapshot(): WorldSnapshot;
  restore(snapshot: PortableSnapshot | WorldSnapshot): World;
}
export interface WorldDeclaration {
  version: 1;
  schemas: SchemaRegistry;
  entities: Entity[];
  seed?: number;
  tickHz?: number;
  metadata?: Json;
}
export interface DeclarationOptions {
  targetSchemas?: SchemaRegistry;
  worldMigrations?: Record<number, (old: JsonObject) => JsonObject>;
  componentMigrations?: Record<string, Record<number, (old: JsonObject) => JsonObject>>;
}
export const SNAPSHOT_VERSION: 1;
export const DECLARATION_VERSION: 1;
export const DEFAULT_TICK_HZ: 60;
export function assertJson(data: unknown, label?: string): Json;
export function assertName(name: unknown, label?: string): string;
export function freezeJson<T extends Json>(data: T): Readonly<T>;
export function normalizeSchemas(schemas: SchemaRegistry): NormalizedRegistry;
export function validateComponent(schema: NormalizedSchema, value: unknown, label?: string): JsonObject;
export function createWorld(schemas: SchemaRegistry, options?: { seed?: number; tickHz?: number }): World;
export function migrateWorldDeclaration(input: string | unknown, options?: DeclarationOptions): WorldDeclaration;
export function loadWorld(input: string | unknown, options?: DeclarationOptions): World;
