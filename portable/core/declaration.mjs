import { assertJson, isRecord, normalizeSchemas, validateComponent } from './schema.mjs';
import { createWorld, DEFAULT_TICK_HZ, SNAPSHOT_VERSION } from './world.mjs';

export const DECLARATION_VERSION = 1;
const own = (value, key) => Object.hasOwn(value, key);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const migration = (registry, from) => registry && own(registry, from) ? registry[from] : undefined;

function readDeclaration(input) {
  const data = assertJson(typeof input === 'string' ? JSON.parse(input) : input, 'world declaration');
  if (!isRecord(data) || !Number.isSafeInteger(data.version) || data.version < 0) throw new TypeError('World declaration needs a nonnegative integer version');
  return data;
}

/** Strict declaration loader and migration path. Migration callbacks come
 * only from the trusted application, not from the declaration itself.
 * Each migration registered under version N advances exactly to N+1. */
export function migrateWorldDeclaration(input, { targetSchemas, worldMigrations = {}, componentMigrations = {} } = {}) {
  let declaration = readDeclaration(input);
  while (declaration.version < DECLARATION_VERSION) {
    const from = declaration.version;
    const upgrade = migration(worldMigrations, from);
    if (typeof upgrade !== 'function') throw new TypeError(`Missing world declaration migration from version ${from}`);
    declaration = readDeclaration(upgrade(declaration));
    if (declaration.version !== from + 1) throw new TypeError('World migration must advance exactly one version');
  }
  if (declaration.version !== DECLARATION_VERSION) throw new TypeError(`Unsupported world declaration version ${declaration.version}`);

  for (const key of Object.keys(declaration)) {
    if (!['version', 'schemas', 'entities', 'tickHz', 'seed', 'metadata'].includes(key)) {
      throw new TypeError(`Unknown world declaration field "${key}"`);
    }
  }
  if (!own(declaration, 'schemas') || !Array.isArray(declaration.entities)) throw new TypeError('World declaration requires schemas and an entities array');
  const sourceSchemas = normalizeSchemas(declaration.schemas);
  const seed = own(declaration, 'seed') ? declaration.seed : 1;
  const tickHz = own(declaration, 'tickHz') ? declaration.tickHz : DEFAULT_TICK_HZ;
  // Validate old data using its own schema before any migration. This also
  // validates entity IDs, duplicate entities and JSON data as a whole.
  const source = createWorld(sourceSchemas, { seed, tickHz });
  source.restore({ version: SNAPSHOT_VERSION, tick: 0, entities: declaration.entities });
  const nextSchemas = targetSchemas === undefined ? sourceSchemas : normalizeSchemas(targetSchemas);

  for (const [name, old] of Object.entries(sourceSchemas)) {
    const next = own(nextSchemas, name) ? nextSchemas[name] : undefined;
    if (!next) throw new TypeError(`Missing target schema for ${name}`);
    if (next.version < old.version || next.version - old.version > 100) throw new TypeError(`Invalid target version for ${name}`);
    if (next.version === old.version && !same(old, next)) throw new TypeError(`Schema ${name} changed without a version increment`);
  }

  const entities = source.snapshot().entities.map(entity => {
    const components = {};
    for (const [name, original] of Object.entries(entity.components)) {
      let value = original;
      const previous = sourceSchemas[name].version;
      const target = nextSchemas[name];
      const registry = own(componentMigrations, name) ? componentMigrations[name] : undefined;
      for (let version = previous; version < target.version; version++) {
        const upgrade = migration(registry, version);
        if (typeof upgrade !== 'function') throw new TypeError(`Missing component migration for ${name} from version ${version}`);
        value = assertJson(upgrade(value), `${name} migrated data`);
        if (!isRecord(value)) throw new TypeError(`Migration for ${name} must return a component object`);
      }
      components[name] = validateComponent(target, value, `${entity.id}.${name}`);
    }
    return { id: entity.id, components };
  });
  return {
    version: DECLARATION_VERSION, schemas: nextSchemas, tickHz, seed, entities,
    ...(own(declaration, 'metadata') && { metadata: declaration.metadata }),
  };
}

/** Create a runtime world from validated plain JSON. */
export function loadWorld(input, options = {}) {
  const declaration = migrateWorldDeclaration(input, options);
  const world = createWorld(declaration.schemas, { seed: declaration.seed, tickHz: declaration.tickHz });
  world.restore({ version: SNAPSHOT_VERSION, tick: 0, entities: declaration.entities });
  return world;
}
