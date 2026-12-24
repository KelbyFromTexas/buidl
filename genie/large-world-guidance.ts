/** Opt-in prompt guidance for explicitly large worlds; never expand a small game's scene automatically. */
const largeWorldIntent=/\b(?:open[ -]?world|large[ -]?(?:scale[ -]?)?(?:world|map|terrain)|huge[ -](?:world|map)|massive[ -](?:world|map)|endless[ -](?:world|terrain)|seamless[ -](?:world|terrain)|(?:\d[\d,]*(?:\.\d+)?)\s*(?:sq\.?\s*(?:mi(?:les?)?|km)|square\s+(?:miles?|kilomet(?:res?|ers?))|mi²|km²))(?![A-Za-z0-9_])/i;
export function wantsLargeWorld(goal:string):boolean{
  // User wish only, not diagnostic payloads appended by the service.
  return largeWorldIntent.test(goal.split(/\n\s*<(?:(?:error|selected|context|constraint|editor)_)/i)[0]!.slice(0,2000));
}
export function largeWorldGuidance(goal:string):string{
  if(!wantsLargeWorld(goal))return '';
  return `## Opt-in large-world construction
- Only expand the world when explicitly requested; retain an existing map's size and art for unrelated changes. The supported maximum is exactly 1,000 square miles of area (about 50.89 km per side for a square), not 1,000 miles in width. Grid snapping can make the realized area slightly smaller; report the actual bounds. Do not claim an infinite world, 1,000 fully authored square miles, or massive concurrent-player support.
- Use the engine's documented deterministic chunk-streamed terrain and regional decoration APIs, with a seeded geographic identity. Never instantiate a giant all-at-once mesh/grid or every prop/entity across the full area. Build terrain, collision, detail and interactions only as needed in bounded local regions; avoid one timer per distant object.
- Design purposeful points of interest, routes, skyline landmarks, meaningful travel distances and elevation-aware arrivals. Provide navigation and an intentional map/fast-travel method when travel would otherwise take unreasonable time; use stable world coordinates and the actual terrain height for safe destinations. Never move players outside the playable bounds.
- Keep remote simulation, saves and multiplayer shared state compact and validated. Use local visual interest to cull distant avatars and props without changing authority; do not claim network interest management or new concurrent player limits. Rendering quality must never change terrain, collision, objectives or arrival coordinates. Reuse the same seed, persistent IDs, authored route clues, and local detail budget across devices.
- Demonstrate a small playable expedition first: a real objective, reachable landmark, player input, clear progress/finish/retry, and actual browser opening and progress screenshots. Verify streaming bounds and distant travel with deterministic tests; avoid pretending the whole map was traversed or hand-authored. Expand with deliberate points of interest only after this slice works.`;
}
