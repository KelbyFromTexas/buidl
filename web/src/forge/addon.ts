// What a model does in a game, as an add-on block for game.js: only data and one call, readable and changeable by anybody.
import { defaultStates, readRule, stateMachine } from '../../../engine/forge.js';
import type { Rule, State } from '../../../engine/forge.js';
import type { Addon } from '../../../engine/addons.js';
import type { Behaviour, Doc } from './doc.ts';
import { seen } from './doc.ts';
import { fitBoxes } from './mesh.ts';

export const KIND_INFO: Record<string, { title: string; about: string; numbers: [string, string, number, number, number][]; words?: [string, string, string][]; solid?: boolean }> = {
  static: { title: 'Scenery', about: 'Stands still. Players walk around it, on it and through its openings.', numbers: [], solid: true },
  physics: { title: 'Thing to throw', about: 'Players pick it up, carry it and throw it; it bounces and rolls.', numbers: [['bounce', 'Bounce', 0, 1, 0.4], ['radius', 'Size when it lands (m)', 0.05, 5, 0.4], ['power', 'Throw', 1, 40, 9]], words: [['label', 'Button', 'Pick up']] },
  player: { title: 'Playable character', about: 'Every player looks like this. Its movements follow what the player does.', numbers: [] },
  enemy: { title: 'Enemy', about: 'Wanders, hunts players it sees, attacks, can be hurt and comes back.', numbers: [['health', 'Health', 1, 1000, 3], ['speed', 'Speed (m/s)', 0, 20, 3.5], ['sight', 'Sees players from (m)', 0, 100, 12], ['reach', 'Attack reach (m)', 0.3, 20, 1.8], ['damage', 'Damage', 0, 100, 1], ['rate', 'Seconds between attacks', 0.2, 20, 1.2], ['roam', 'Wanders (m)', 0, 100, 8], ['respawn', 'Comes back after (s, 0 = never)', 0, 600, 8], ['points', 'Points', 0, 1000, 1]] },
  npc: { title: 'Friendly character', about: 'Walks about and says something when a player talks to it.', numbers: [['speed', 'Speed (m/s)', 0, 20, 1.6], ['roam', 'Wanders (m)', 0, 100, 4], ['range', 'Talk from (m)', 0.5, 20, 2.6]], words: [['says', 'Says', 'Hello, traveller!'], ['label', 'Button', 'Talk']] },
  wildlife: { title: 'Wild animal', about: 'Grazes and runs away from players that come close.', numbers: [['speed', 'Speed (m/s)', 0, 20, 4.5], ['shy', 'Runs from (m)', 0, 100, 5], ['roam', 'Wanders (m)', 0, 100, 12]] },
  companion: { title: 'Companion', about: 'Follows the nearest player.', numbers: [['speed', 'Speed (m/s)', 0, 20, 5], ['gap', 'Keeps this far (m)', 1, 20, 3]] },
  vehicle: { title: 'Vehicle', about: 'Players get in and drive, or fly it or sail it.', numbers: [['speed', 'Speed (× walking)', 0.2, 8, 2.4], ['turn', 'Turning', 0.2, 6, 2]], words: [['label', 'Button', 'Drive']] },
  weapon: { title: 'Weapon', about: 'Players take it in the right hand and swing it at Forge enemies and breakable things.', numbers: [['damage', 'Damage', 0, 100, 1], ['reach', 'Reach (m)', 0.3, 20, 1.8], ['rate', 'Seconds between swings', 0.1, 10, 0.5]] },
  collectible: { title: 'Collectible', about: 'Turns slowly and is picked up by touch for points.', numbers: [['points', 'Points', 0, 1000, 1], ['reach', 'Picked up from (m)', 0.3, 10, 1.4], ['respawn', 'Comes back after (s, 0 = never)', 0, 600, 0]] },
  destructible: { title: 'Breakable thing', about: 'Blocks the way until it has been hit often enough.', numbers: [['health', 'Hits', 1, 1000, 3], ['points', 'Points', 0, 1000, 1], ['respawn', 'Comes back after (s, 0 = never)', 0, 600, 0]], solid: true },
  platform: { title: 'Moving platform', about: 'Goes up and down or across and carries whoever stands on it.', numbers: [['x', 'Goes sideways (m)', -100, 100, 0], ['up', 'Goes up (m)', -100, 100, 4], ['z', 'Goes forward (m)', -100, 100, 0], ['seconds', 'Seconds there and back', 0.5, 600, 6]], solid: true },
  machine: { title: 'Machine', about: 'Plays its "use" movement when a player uses it.', numbers: [['range', 'Used from (m)', 0.5, 20, 2.6]], words: [['label', 'Button', 'Use']], solid: true },
};
export const slug = (name: string) => `forge-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'thing'}`;

/** The states a thing has: the user's own, or the usual ones. Lengths come from the clips themselves. */
export function statesOf(d: Doc, b: Behaviour = d.behaviour): { states: Record<string, State>; rules: Rule[] } {
  const spec = b.states ? { states: b.states, rules: b.rules ?? [] } : defaultStates(d.clips.map((c) => c.name), b.kind), states: Record<string, State> = {};
  for (const [k, s] of Object.entries(spec.states)) { const c = d.clips.find((x) => x.name === s.clip); if (c) states[k] = { clip: c.name, ...(s.loop ? { loop: true } : { seconds: Math.round(c.seconds * 100) / 100 }), ...(c.events.length ? { events: c.events } : {}) }; }
  return { states, rules: spec.rules.filter((r) => states[r.to] && (r.from === '*' || states[r.from]) && readRule(r.when)) };
}
export const machineOf = (d: Doc, play: Parameters<typeof stateMachine>[1], fire?: (e: any) => void) => stateMachine(statesOf(d), play, fire);

/** The add-on for a saved model. at: where it stands, metres. */
export function addonFor(d: Doc, asset: string, at: [number, number] = [0, -6]): Addon {
  const b = d.behaviour, info = KIND_INFO[b.kind] ?? KIND_INFO.static!, name = slug(d.name), title = d.name.replace(/[^\w .'-]/g, '').trim().slice(0, 40) || 'Forge model', { states, rules } = statesOf(d);
  const meshes = d.nodes.filter((n) => !n.hidden).map(seen), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const m of meshes) for (let i = 0; i < m.position.length; i++) { lo[i % 3] = Math.min(lo[i % 3]!, m.position[i]!); hi[i % 3] = Math.max(hi[i % 3]!, m.position[i]!); }
  // world.model puts the middle of a model over its spot and its lowest point on the ground: the walls go with it
  const boxes = info.solid && b.walls ? fitBoxes(meshes, b.walls, 14).map(([x, y, z, ...s]) => [x! - (lo[0]! + hi[0]!) / 2, y! - lo[1]!, z! - (lo[2]! + hi[2]!) / 2, ...s].map((v) => Math.round(v * 1000) / 1000)) : null;
  const numbers = Object.fromEntries(info.numbers.map(([k, , min, max, or]) => [k, Math.max(min, Math.min(max, b.numbers[k] ?? or))])), words = Object.fromEntries((info.words ?? []).map(([k, , or]) => [k, (b.words[k] ?? or).slice(0, 200)]));
  const height = Math.round((hi[1]! - lo[1]!) * 1000) / 1000, seat = d.rig?.joints.find((j) => j.name === 'seat')?.at;
  const thing: Record<string, unknown> = { id: name, name: title, kind: b.kind, model: asset, height, ...words, ...(boxes ? { boxes } : {}), ...(Object.keys(states).length ? { states, rules } : {}), ...(b.kind === 'vehicle' && seat ? { seat: [seat[0], seat[1] - lo[1]!, -seat[2]].map((v) => Math.round(v * 100) / 100) } : {}), ...(b.words.travel === 'fly' ? { fly: true } : b.words.travel === 'water' ? { water: true } : {}) };
  const { x = 0, up = 0, z = 0, ...rest } = numbers; if (b.kind === 'platform') thing.path = [[0, 0, 0], [x, up, z]];
  const options = { x: at[0], z: at[1], turn: 0, size: 1, ...(b.kind === 'platform' ? rest : numbers) };
  const lines = Object.entries(thing).map(([k, v]) => `    ${k}: ${JSON.stringify(v)},`).join('\n');
  return { name, title, block: `//#addon ${name}: ${title}\n// Made in the Forge. Open the model there to change how it looks or moves.\nexport const addon_${name.replaceAll('-', '_')} = (() => {\n  const thing = {\n${lines}\n  };\n  return {\n    options: ${JSON.stringify(options)},\n    setup(world, { x, z, turn, size, ...numbers }) {\n      world.forgeEntity({ ...thing, ...numbers, at: [x, z], rot: turn * Math.PI / 180, scale: size });\n    },\n  };\n})();\n//#end ${name}` };
}
