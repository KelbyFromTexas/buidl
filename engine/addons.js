// Add-ons: self-contained features kept as marked blocks inside game.js.
//   //#addon hoop-race: Hoop race
//   export const addon_hoop_race = (() => { ... return { options: {}, setup(world, options), update(world, dt, options) }; })();
//   //#end hoop-race
// The engine runs them beside the game, so one can be copied into another game without a model.

const BLOCK = /^\/\/#addon ([a-z][a-z0-9-]{1,30}): ([^\n]{1,60})\n[\s\S]*?^\/\/#end \1[ \t]*$/gm;
const exportName = (name) => `addon_${name.replaceAll('-', '_')}`;

export function findAddons(code) {
  return [...String(code).replaceAll('\r\n', '\n').matchAll(BLOCK)]
    .filter((m) => m[0].includes(`export const ${exportName(m[1])}`))
    .map((m) => ({ name: m[1], title: m[2].trim(), block: m[0] }));
}

export function installAddon(code, addon) {
  let next = removeAddon(code, addon.name).replace(/\s*$/, '\n');
  if (/\bTHREE\./.test(addon.block) && !/import \* as THREE from ['"]three['"]/.test(next)) next = `import * as THREE from 'three';\n${next}`;
  return `${next}\n${addon.block}\n`;
}

export function removeAddon(code, name) {
  const found = findAddons(code).find((a) => a.name === name);
  return found ? String(code).replaceAll('\r\n', '\n').replace(found.block, () => '').replace(/\n{3,}/g, '\n\n') : String(code);
}

/** The game as the engine runs it: itself, then each add-on. One broken add-on does not stop the rest. */
export function withAddons(game, mod, report) {
  const list = Object.keys(mod).filter((k) => k.startsWith('addon_') && mod[k] && typeof mod[k] === 'object')
    .map((k) => ({ addon: mod[k], options: { ...mod[k].options, ...mod[k.replace('addon_', 'options_')] } }));
  if (!list.length) return game;
  const each = (run) => {
    for (const item of list) {
      if (item.broken) continue;
      try { run(item); } catch (e) { item.broken = true; report(e); }
    }
  };
  return Object.assign(Object.create(game), {
    async setup(world) {
      await game.setup?.(world);
      for (const item of list) {
        try { await item.addon.setup?.(world, item.options); } catch (e) { item.broken = true; report(e); }
      }
    },
    update(world, dt) {
      game.update?.(world, dt);
      each(({ addon, options }) => addon.update?.(world, dt, options));
    },
  });
}
