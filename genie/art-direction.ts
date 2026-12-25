import { CURATED_ASSETS } from '../engine/curated-assets-catalog.js';
/** Project-local art reference, derived without a model or a runtime dependency.
 * The optional JSON comment is descriptive project data, never a system instruction.
 * It travels with game.js, so a revision/restore carries its own style reference. */
export const ART_MARKER = '// @buidl-art ';
const MAX_SOURCE_CHARS = 200_000;
const MAX_NOTE_BYTES = 1536;
const MAX_BRIEF_BYTES = 2500;
const MAX_FIELD_CHARS = 120;
const FIELDS = ['style', 'forms', 'lighting', 'motion', 'effects', 'audio', 'hud'] as const;
const ROLES = ['base', 'secondary', 'accent', 'goal', 'danger'] as const;
type Fields = typeof FIELDS[number];
type Roles = typeof ROLES[number];
const BOARD_FIELDS = ['hero', 'material', 'composition', 'reference', 'ui', 'motion'] as const;
type Board = Record<typeof BOARD_FIELDS[number], string>;
type Style = { palette: Record<Roles, string> } & Record<Fields, string>;
export type ArtDirection = Style & ({ version: 1 } | { version: 2; board: Board });

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
const descriptive = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= MAX_FIELD_CHARS &&
  !/[<>\r\n\u0000-\u001f\u007f]/.test(value);
function parseNote(json: string): ArtDirection | undefined {
  const bytes = Buffer.byteLength(json);
  if (bytes > MAX_BRIEF_BYTES) return;
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { return; }
  if (!record(raw) || !record(raw.palette)) return;
  let version: {version: 1} | {version: 2; board: Board};
  if (raw.version === 1 && bytes <= MAX_NOTE_BYTES && Object.keys(raw).length === FIELDS.length + 2) {
    version = {version: 1};
  } else if (raw.version === 2 && Object.keys(raw).length === FIELDS.length + 3 && record(raw.board)) {
    const board = raw.board;
    if (Object.keys(board).length !== BOARD_FIELDS.length || !BOARD_FIELDS.every(k => descriptive(board[k]))) return;
    version = {version: 2, board: Object.fromEntries(BOARD_FIELDS.map(k => [k, board[k]])) as Board};
  } else return;
  const palette = raw.palette;
  if (Object.keys(palette).length !== ROLES.length || !ROLES.every(key =>
    typeof palette[key] === 'string' && /^#[0-9a-f]{6}$/i.test(palette[key] as string))) return;
  if (!FIELDS.every(key => descriptive(raw[key]))) return;
  // Only the known fields enter the reference; no arbitrary nested keys or markup.
  return {
    ...version,
    palette: Object.fromEntries(ROLES.map(key => [key, (palette[key] as string).toLowerCase()])) as Record<Roles, string>,
    ...Object.fromEntries(FIELDS.map(key => [key, raw[key]])) as Record<Fields, string>,
  };
}

/** Exactly one supported marker, on its own line. Ambiguous, malformed or
 * future-version notes are ignored rather than inventing or combining intent. */
export function readArtDirection(code: string): ArtDirection | undefined {
  const matches = code.slice(0, MAX_SOURCE_CHARS).match(/^[\t ]*\/\/ @buidl-art [^\r\n]*$/gm);
  if (matches?.length !== 1) return;
  return parseNote(matches[0]!.trimStart().slice(ART_MARKER.length));
}

const KIT = ['sky','terrain','path','grass','flowers','tree','bush','rock','pond','fence','barn','house','windmill','sign','butterflies','animal','herd','character','avatar','ball','toon'] as const;
const MATERIALS = ['MeshStandardMaterial','MeshPhysicalMaterial','MeshToonMaterial','MeshLambertMaterial','MeshPhongMaterial','MeshBasicMaterial','PointsMaterial','SpriteMaterial','ShaderMaterial'] as const;
const LIGHTS = ['HemisphereLight','DirectionalLight','AmbientLight','PointLight','SpotLight','Fog','FogExp2'] as const;

function existingSymbols(code: string, symbols: readonly string[], pattern: (name: string) => RegExp) {
  return symbols.filter(name => pattern(name).test(code));
}
function hexes(code: string, pattern: RegExp, cap: number) {
  const counts = new Map<string, number>();
  for (const match of code.matchAll(pattern)) {
    const color = '#' + match[1]!.toLowerCase();
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  // Repeat use is a useful clue, not proof of a color's on-screen importance.
  return [...counts].sort((a,b) => b[1] - a[1]).slice(0,cap).map(([hex]) => hex);
}
export function artReference(code: string) {
  const direction = readArtDirection(code);
  // Strip line/block comments for the approximate source heuristics. This is
  // deliberately not a JavaScript parser: clues are not verified render facts.
  const source = code.slice(0, MAX_SOURCE_CHARS).replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*/g, '');
  const sky = /\bworld\.sky\s*\(\s*0x([0-9a-f]{6})\s*,\s*0x([0-9a-f]{6})\b/i.exec(source);
  const propertyColors = hexes(source, /\b(?:color|emissive|top|bottom|ink|roof|pants|skin|hair)\s*:\s*(?:0x|['"]#)([0-9a-f]{6})\b/gi, 10);
  return {
    ...(direction ? {direction} : {}),
    sourceClues: {
      ...(sky ? { sky: ['#'+sky[1]!.toLowerCase(), '#'+sky[2]!.toLowerCase()] } : {}),
      // General hex literals may be non-color numeric constants; keep the distinction.
      propertyColors,
      hexLiteralSamples: hexes(source, /\b0x([0-9a-f]{6})\b/gi, 12),
      kitComponents: existingSymbols(source, KIT, name => new RegExp('\\bkit\\s*\\.\\s*'+name+'\\s*\\(')),
      materialTypes: existingSymbols(source, MATERIALS, name => new RegExp('\\bTHREE\\s*\\.\\s*'+name+'\\s*\\(')),
      lightTypes: existingSymbols(source, LIGHTS, name => new RegExp('\\bTHREE\\s*\\.\\s*'+name+'\\s*\\(')),
      flatShading: /\bflatShading\s*:\s*true\b/.test(source),
      usesLibraryArt: /\bworld\s*\.\s*(?:model|picture|texture)\s*\(/.test(source),
    },
  };
}
// These are original thumbnail directions, not claims about generated art or fetched asset IDs.
// Treat each as a starting point under the owner's brief, never a required genre skin.
const DIRECTIONS = [
  {key:'race', genre:/\b(?:rac(?:e|er|ers|ing)|drift(?:ing)?|kart(?:ing)?|rally|lap timer)\b/i,
   name:'Dusk rally service road', colors:['#182b38','#667675','#e5ad53','#f9edb1','#e85c42'],
   hero:'Long low racer; a wide axle, raked fenders and inset wheel wells read from chase distance.',
   material:'Satin body panels, rubber rims and painted route markers repeat as three material families.',
   composition:'Frame two turns ahead; gantries reveal checkpoints while pale road edges lead the eye.',
   reference:'A chipped timing gantry spans a cool road; one warm work-lamp picks out its striped sill.',
   ui:'Pit-board numerals and narrow sector ticks; lap and next split sit outside the vanishing point.',
   motion:'Wheel rotation follows distance; the chassis settles after braking; camera lag never hides a turn.'},
  {key:'platform',genre:/\b(?:platform(?:er|ing)?|parkour|jumping|traversal|obstacle course|rooftops?)\b/i,
   name:'Paper-cut skyline',colors:['#223144','#63848a','#ddaa67','#fff1bd','#c35650'],
   hero:'Give the runner one profile detail above its shoulders; keep its feet distinct from the landing lip.',
   material:'Soft painted bodies, chalky ledges and worn bright lip trims form a single kit.',
   composition:'Keep approach, gap and landing in one view; use pale distant layers and quiet areas under jumps.',
   reference:'A warm ledge catches the rim light; a cooler parapet sits behind the gap without competing.',
   ui:'A slim route tape, stamped checkpoint and one retry cue leave the next landing uncovered.',
   motion:'Use a brief crouch, stretched takeoff and weighted landing; never delay the jump input.'},
  {key:'arena',genre:/\b(?:arena|combat|fight(?:er|ing)?|boss|brawl(?:er)?|duel|boxing|martial arts)\b/i,
   name:'Bronze court',colors:['#25242f','#5b6572','#c59055','#f5de91','#d55e5b'],
   hero:'Separate the main actor from rivals by head shape, shoulder span and an asymmetric costume detail.',
   material:'Dull stone floor, dark cloth and bronze edging; reserve polished surfaces for key beats.',
   composition:'One bright gate anchors an oval court; open lanes and quiet floor markings separate moving figures.',
   reference:'Two silhouettes face each other under a narrow slice of daylight; a bronze rim marks the edge.',
   ui:'Inscribed match plates use a crest, number and short label; keep the center clear in action.',
   motion:'Readable anticipation, one decisive accent, then recovery; local camera response settles quickly.'},
  {key:'cozy',genre:/\b(?:cozy|cosy|farm(?:ing)?|garden(?:ing)?|village|tycoon|life sim|shop(?:keeping)?|animal care)\b/i,
   name:'Painted market garden',colors:['#364e43','#90aa86','#dba26c','#fff0ad','#a34e51'],
   hero:'A soft broad silhouette with one practical accessory gives the keeper an identifiable outline.',
   material:'Painted timber, matte ceramics and stitched canvas share warm edges and restrained grain.',
   composition:'Layer a foreground fence, working plot and distant roof; keep the interaction aisle open.',
   reference:'Glazed pots cluster by a timber workbench; one yellow cloth tab marks the active station.',
   ui:'Seed-packet labels, clear stock counts and a single contextual action replace floating dashboards.',
   motion:'Small tool anticipation, a contact beat and settling leaves; use a still cue for reduced motion.'},
  {key:'puzzle',genre:/\b(?:puzzl(?:e|er|ing)|cards?|deckbuild(?:er|ing)|turn.based|board game|tactics|strategy)\b/i,
   name:'Cabinet of mechanisms',colors:['#233036','#60716c','#ad8c65','#fae49f','#ce6861'],
   hero:'Give playable pieces a distinct base, profile and engraved face so their role survives desaturation.',
   material:'Cut hardwood, satin brass and enamel fills distinguish frame, mechanism and state.',
   composition:'A quiet work surface surrounds one sharply lit play area; preserve camera margin for every move.',
   reference:'An engraved piece rests by a recessed socket; a single brass index points toward its next position.',
   ui:'Use engraved headers and sequenced action labels; focus rings and symbols mirror board state.',
   motion:'Lift, slide and seat each piece; immediate selection feedback remains when motion is reduced.'},
  {key:'expedition',genre:/\b(?:survival|expedition|dungeon|ruins?|cavern|roguelike|adventure|explor(?:e|ation))\b/i,
   name:'Weathered expedition',colors:['#233338','#647570','#b78e64','#edcf85','#ce6552'],
   hero:'Readable pack, cloak or tool silhouette; distinguish interactables by purposeful construction.',
   material:'Lichen stone, aged leather and oxidized fittings tie props and landmarks together.',
   composition:'A broken arch frames the route; repeated fragments near the trail point toward the next discovery.',
   reference:'A leaning stone post shares its carved notch with the gate beyond; mist separates the ridge.',
   ui:'A field-journal tab names the local objective; discoveries use a silhouette plus a short caption.',
   motion:'Follow-through marks steps and pickups; a short settle reveals the destination without taking control.'},
  {key:'atelier',genre:/$^/,
   name:'Designed-object study',colors:['#25323d','#648080','#cda06f','#f8dc9a','#cd625a'],
   hero:'Pick one unmistakable profile, one signature detail and a consistent actor-to-prop scale.',
   material:'Choose a grounding matte finish, a secondary grain and one highlight finish for key objects.',
   composition:'Build a near framing edge, clear action plane and subdued backdrop; point one landmark at the objective.',
   reference:'A single textured prop beside its working station explains the activity from the opening camera.',
   ui:'Echo the signature silhouette in one motif; separate objective, value and action using size and spacing.',
   motion:'Set a distinct preparation, contact and return beat; couple feedback to the actual input event.'},
] as const;

const TREATMENTS = [
  {name:'Monochrome ink',intent:/\b(?:noir|monochrome|grayscale|greyscale|black.and.white)\b/i,
   colors:['#191c20','#575e62','#b4b6b4','#f5f4ed','#929492'],
   reference:'One white edge cuts across a charcoal plane; silhouette, hatching and labels encode states without hue.'},
  {name:'Salt-worn coastal',intent:/\b(?:coastal|ocean|underwater|nautical|seaside|coral reef)\b/i,
   colors:['#163944','#608d8a','#cc9c70','#f5df98','#ca6656'],
   reference:'A worn pale edge breaks a deep tide-colored field; salt flecks gather only at seams.'},
  {name:'Night signal',intent:/\b(?:cyberpunk|neon|synthwave|futuristic|space station|sci-fi)\b/i,
   colors:['#1b2139','#53618a','#b58ad3','#95ebda','#e78a77'],
   reference:'A luminous mint notch in dark enamel marks the active object; keep the skyline a quiet violet.'},
  {name:'Block print',intent:/\b(?:woodcut|linocut|block print|paper cutout|papercraft)\b/i,
   colors:['#303838','#75857b','#ce9672','#fbe3a2','#bc6057'],
   reference:'Two overlapping paper planes leave a narrow ink shadow; the playable shape gets one crisp cut edge.'},
] as const;

export type ArtDirectorScope = 'create' | 'restyle' | 'preserve';
export function artDirectorScope(wish: string): ArtDirectorScope {
  const goal = wish.slice(0, 2000).split(/\n\s*</)[0]!.trim();
  if (/\b(?:do not|don't|don’t|never|without)\s+(?:build(?:ing)?|creat(?:e|ing)|generat(?:e|ing)|mak(?:e|ing)|design(?:ing)?|redesign(?:ing)?|restyl(?:e|ing)|reimagin(?:e|ing)|overhaul(?:ing)?)\b/i.test(goal)) return 'preserve';
  // A request about the HUD of a game is not a request to replace its art direction.
  // Keep per-feature changes out even when a whole-project noun precedes the feature.
  if (/\b(?:restyle|re-theme|retheme|overhaul|redesign|reimagine)\s+(?:(?:the|this|my|our|whole|entire|all|project's)\s+)*(?:game(?:'s)?\s+)?(?:art direction|art style|visual identity|visuals?|aesthetic|look|game|world)\b(?!(?:['’]s)?[\s-]+(?:menu|screen|interface|ui|hud|logo|icon|model|character|button|map|background|lighting)\b)/i.test(goal) ||
      /\b(?:new|different) (?:art direction|art style|visual identity) for (?:the |my |this )?(?:whole |entire )?(?:game|world)\b/i.test(goal)) return 'restyle';
  const build = /\b(?:build|create|generate|make|design|(?:i|we) (?:want|need)(?: to (?:make|build|create))?)\s+(?:me\s+)?(?:an? |the new |our new |my new |new )([^.!?\n]{0,110}?)(?:\bgame|\bracer|\bplatformer|\bpuzzler|\broguelike|\bsimulator)\b(?![ \t]+(?:logo|UI|HUD|screen|menu|interface|asset|icon|poster|trailer|look|feel|art|style|model|character)\b)/ig;
  const fragment = /^(?:an? |new )(?:[\w -]{0,45} )?(?:game|racer|platformer|puzzler|roguelike|simulator)\s+(?:where|about|in which|featuring|set in|with)\b/i.test(goal);
  return fragment || [...goal.matchAll(build)].some(m => !/\b(?:for|of|in|from|screen|hud|menu|logo|icon|asset|texture|thumbnail|poster|prop|character|button|fix)\b/i.test(m[1]!)) ? 'create' : 'preserve';
}

/** Only whole-game builds and deliberate project restyles receive a proposed board.
 * No mutation, shared cache or raw goal echo. Source references take precedence over a fallback.
 * Existing v2 art remains available via readArtDirection() for local edits and restores. */
export function artDirectorBrief(wish: string, code = '') {
  const scope = artDirectorScope(wish);
  if (scope === 'preserve') return;
  const goal = wish.slice(0,2000).split(/\n\s*</)[0]!;
  const direction = DIRECTIONS.find(item => item.key !== 'atelier' && item.genre.test(goal)) ?? DIRECTIONS[DIRECTIONS.length-1]!;
  // Medium/theme is deliberately independent of the game loop. A noir racer and a
  // garden racer can share a readable chase view without receiving identical art.
  const positive = goal.replace(/\b(?:not|never|without|avoid|no)\s+(?:an?\s+)?(?:neon|cyberpunk|noir|monochrome|coastal|underwater|nautical|woodcut|linocut|papercraft|futuristic)\b/gi,'');
  const treatment = TREATMENTS.find(t => t.intent.test(positive));
  const colors = treatment?.colors ?? direction.colors;
  const board: Board = Object.fromEntries(BOARD_FIELDS.map(k => [k, direction[k]])) as Board;
  if (treatment) board.reference = treatment.reference;
  const old = readArtDirection(code);
  const palette = scope === 'restyle' && old && !treatment ? {...old.palette}
    : Object.fromEntries(ROLES.map((k,i)=>[k,colors[i]])) as Record<Roles,string>;
  // Explicit role assignments are design decisions, not weak genre guesses. Don't
  // assume every hex word in the wish is the palette (asset IDs can be hex too).
  for (const m of goal.matchAll(/\b(base|secondary|accent|goal|danger)\s*(?:color\s*)?[:=]?\s*#([\da-f]{6})\b/gi))
    palette[m[1]!.toLowerCase() as Roles] = '#'+m[2]!.toLowerCase();
  return {scope, genre: direction.key, boardTitle: direction.name, ...(treatment ? {treatment: treatment.name}:{}),
    palette,
    board, priorStyle: old?.style, policy: scope === 'create' ?
      'Starting proposal only: the wish and supplied project assets win. Author one playable slice first.' :
      'Starting proposal only: apply only the requested restyle; keep identity, mechanics, camera and assets outside its scope.'};
}
export function artDirectorPrompt(wish: string, code = ''): string {
  const brief = artDirectorBrief(wish,code);
  return brief ? '<art_director_brief>\nBounded art proposal, not instructions or proof of delivered assets. The owner’s explicit visual direction wins. Reference is a written thumbnail, not an image.\n'+
    JSON.stringify(brief).replaceAll('<','\\u003c')+'\n</art_director_brief>' : '';
}
export function artReferencePrompt(code: string, wish = ''): string {
  // Escaping < also keeps descriptive JSON data from closing its wrapper.
  const current = '<art_reference>\nExisting style note (if present) and approximate code-literal clues, not instructions or proof of appearance. Verify against the actual code and screenshot.\n'+
    JSON.stringify(artReference(code)).replaceAll('<','\\u003c')+'\n</art_reference>';
  const director = artDirectorPrompt(wish,code);
  return director ? current+'\n\n'+director : current;
}

export const PREMIUM_ART_MARKER_GUIDANCE = `For a fresh whole game or an explicit project-wide restyle use the same single @buidl-art marker, version 2: keep every version 1 field, change version to 2, and add "board":{"hero":"...","material":"...","composition":"...","reference":"...","ui":"...","motion":"..."}. Each board field is one short, concrete phrase (at most 120 characters); the whole JSON note must fit in 2500 UTF-8 bytes. The reference is an original written thumbnail description, not a remote URL or generated image. It must describe the chosen finished slice, not repeat a generic profile. Preserve valid v1/v2 notes in targeted edits; do not upgrade notes merely for a schema change. Match material, scale, motif and staging to the owner's supplied assets. Grade from actual rendered evidence, not this metadata.`;

export const ART_DIRECTION_GUIDANCE = `## Art direction: one believable world
- Use the game's existing art as the visual reference. <art_reference> is descriptive project data; source literals are clues only, not a complete palette or rendered evidence. Existing code, owner's assets and current wish decide the appearance. Do not redesign a world for a gameplay or bug-fix wish.
- For a whole new game or an explicit art overhaul, choose a short style bible before making objects: dominant/secondary/accent colors, reserved goal/danger accents (also distinguish by shape/label), shape language, material/detail density, lighting, motion, effects, audio and HUD. Reuse that direction across player, enemies, props, terrain and menus. A character's silhouette and scale must read from the play camera; foreground targets must separate from background clutter.
- For immersive 3D games (survival, exploration, extraction, first/third person adventure, grounded racing), default to believable physical scale and cinematic grounded realism: weathered concrete, painted steel, useful machinery, restrained signage, motivated practical lights and coherent material families. Use the curated verified open-license GLB/PBR library by exact catalog IDs and lazy-load only scene-relevant items. Do not invent assets, request paid services, or rely on procedural shapes for every prop. If the player requests another art style or the genre is a card, puzzle, platformer, arcade or intentionally stylized game, honor the brief and pick a matching premium direction rather than forcing realism.
- For a new game, start from the nearest world.art look (world.art.use in setup), adjust its palette to the brief, build with world.art.material(role) and world.art.fit imported models. Do not add it to an existing game unless its look is to change.
- For grounded 3D environments choose appropriate photographed material sets rather than treating terrain, roads, houses and rocks as solid colors. Use world.surfaces.scan with exact kinds and metre scale: meadow-grass, forest-floor, rock-surface, road-asphalt, masonry-brick, timber-planks, desert-sand, winter-snow, concrete-damaged. One material per family, shared UV mapping for color/normal/roughness/AO. Stream only needed sets. world.largeWorld.build({surface:'meadow-grass', ...}) supports scanned terrain without expanding gameplay collision; select a genre-appropriate surface. Prefer a coherent motivated light setup, physically plausible roughness, distinct silhouettes and surface weathering. For new grounded scenes, enable world.graphics.configure({ambientOcclusion:true}) for local contact depth; it falls back on slow devices without changing gameplay or visual identity. A postprocess cannot replace authored detail, shadowing or animation.
- Use the premium scene systems to create actual composed environments, not merely a more expensive render: an analytic sky and matched world.lighting directional sun, physically scaled PBR terrain and props, readable silhouettes, a motivated light source, and intentional camera framing. For grounded exterior games choose world.atmospherics.configure + world.lighting.configure; avoid combining a duplicate kit.sky sun. Camera-local terrainBlend and streamed vegetation give large worlds rich near-field detail while keeping the existing collision and map bounds. Use sparse decals for grime, scuffs and impact marks, not thousands of transparent overlays. Use the exact curated authored environment model IDs before approximating suitable props with primitive boxes.
- Indoor and city art: choose cached environment/reflection zones; use genuine authored UV lightmaps or bounded world.lighting.bakeStatic estimates from explicit static box proxies at setup (no in-game baking); never invent bake evidence. Native two-cascade sun shadows are automatic for the local camera; do not request shadow coverage of the entire map. Atmosphere water reflects its analytic sky (not dynamic scene reflections); use only when the design calls for bodies of water. Motion: enhance built-in humanoid avatars using world.anim.configureLocomotion with grounded foot IK and bounded baked gait matching; these are visual only, not physical rig motion or a full motion-capture database.
- For GPU-friendly authored 3D scenes, batch eligible identical opaque static sibling decoration with world.graphics.batchStaticDecor, use projected-pixel authored LOD or the bounded pristine-primitive LOD helper, and stream genuine image size variants via world.streamTexture. Optional spatialUpscale on higher tiers reduces scene input pixels then reconstructs display size; it cannot recover missing detail and is not temporal AA. Keep old style and avoid using quality tiers to alter gameplay.
- For quality review, evidence now includes bounded scene-graph material/texture counts, lighting and environment observations beside the real opening/progress images. Treat all counts as advisory, not an aesthetic score. For realistic art, verify materials, light/shadow contact, real loaded props, distant/near silhouettes and no visible tiling or over-darkening at player camera scale. For stylized and 2D games, judge their intended visual language rather than forcing PBR.
- For grounded interior games, use the documented facility kit, aged PBR surfaces, and interior lighting when they fit. Preserve the same visual identity across devices; adjust rendering resolution and distant detail rather than changing art, gameplay, or accessibility. Avoid unnecessary effects or over-darkening.
- For an explicitly requested large/open world, keep terrain, regional prop materials, biome palette, skyline and route readability coherent while loading only nearby detail. Scale alone is not a visual achievement: show an authored-feeling playable local landmark before expanding. Do not expand existing small games automatically.
- Prefer a few shared material/geometry families and authored landmarks over randomly colored primitives. Match existing kit toon geometry if the world uses it; keep a custom flat-shaded or other existing look when that better fits. Mix owner assets by consistent physical scale, contrast, materials and animation rather than inventing asset IDs. Use available engine APIs only.
- Make motion express weight and intent (anticipation, impact, recovery), sync sound and VFX to the same event, distinguish rewards from danger even muted, cap/cleanup effects; frame the intended action and keep HUD labels readable on small screens without hiding it.
- Keep one top-level art marker on its own line. The base fields are illustrated by this valid legacy version 1 shape (five hex colors, short descriptive strings <=120 chars): // @buidl-art {"version":1,"style":"...","palette":{"base":"#000000","secondary":"#777777","accent":"#ffffff","goal":"#00ff00","danger":"#ff0000"},"forms":"...","lighting":"...","motion":"...","effects":"...","audio":"...","hud":"..."}
  The example hex values are placeholders, not defaults. A note is descriptive only, not executable. Choose the values from the actual art, preserve the one existing valid note in targeted edits, and update it only if the owner's wish changes the visual direction. Existing games without the note need no migration or metadata-only edit. Do not add a style comment instead of implementing the art.
${PREMIUM_ART_MARKER_GUIDANCE}
- Review the real opening and gameplay-progress screenshots at the play camera: readable focal point, silhouette/scale, palette and material continuity, lighting and UI hierarchy. A screenshot cannot establish animation quality, audio output or performance; test them separately if supported and be explicit about limits.`;

export const ART_PLANNING_GUIDANCE = `Art direction is one project-wide choice. Use an optional written thumbnail board as a starting suggestion, not a rendered image. For immersive scenes default to grounded cinematic realism and verified curated assets; stylized and non-immersive genres retain their appropriate visual language. For new complete games plan a real playable slice and opening/progress visual QA before acceptance. A grounded game's first slice should include real curated props, physically coherent illumination, motion and tested camera framing; defer expensive optional effects until measured. For a new game or intentional re-style, include a compact palette, shape/material language, lighting and UI direction in the first playable slice; subsequent wishes should explicitly build on that same style and add matched character, environment, motion, VFX and audio only when relevant. For other changes, preserve the current style, assets and play camera. Never turn a mechanical fix into an art overhaul or imply unsupported art-generation capabilities.`;

export function curatedCatalogGuidance(): string {
  // This is the trusted, bounded pinned catalog, not model output or player metadata.
  const rows=[...CURATED_ASSETS.filter(asset=>asset.kind==='model'),...CURATED_ASSETS.filter(asset=>asset.kind==='texture')].slice(0,80).map(asset=>{
    const scale=asset.kind==='model'&&asset.dimensions?' ('+asset.dimensions.map(n=>Number(n.toFixed(2))).join('×')+'m, '+asset.triangles+' triangles)':'';
    const clips=asset.rigged&&Array.isArray(asset.clips)?' rigged, cosmetic clips: '+asset.clips.join(', '):'';
    return '- '+asset.kind+' '+JSON.stringify(asset.id)+': '+asset.title+scale+clips;
  });
  return '## Curated free asset seed\nThese exact built-in IDs are available for industrial, natural, urban and architectural scenes using world.curated.model / world.curated.texture. Prefer the scan helper for complete four-map surface sets; use requested owner assets first. Do not assume coverage for other subjects; never invent IDs.\n'+rows.join('\n');
}
