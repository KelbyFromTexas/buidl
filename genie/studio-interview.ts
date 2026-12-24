/** Shared offline design interview, editable brief validation and optional mentor.
 * No provider calls, stateful counters, account data or external requests. */
import type { StudioBrief } from './studio-contract.ts';

export const STUDIO_BRIEF_MAX = 400;
export const STUDIO_BRIEF_FIELDS = ['vision','genre','coreLoop','controls','artDirection','scope','constraints'] as const;
export type StudioBriefField = typeof STUDIO_BRIEF_FIELDS[number];
export type StudioQuestion = {
  field: StudioBriefField; index: number; total: number;
  prompt: string; description: string; choices: string[]; recommended: string;
};
export type StudioMentorTip = { lessonId: string; title: string; why: string; path: string };
const forbidden = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const tidy = (text: string) => text.replace(/[\t\r\n]+/g,' ').trim();
function fieldText(value: unknown): string {
  if(typeof value !== 'string' || forbidden.test(value))throw new TypeError('Brief answers must be plain text');
  if(value.length > STUDIO_BRIEF_MAX)throw new RangeError('Each brief answer can contain at most 400 characters');
  return tidy(value);
}

/** Missing text is intentionally allowed: creator can edit or skip the optional interview. */
export function validateStudioBrief(input: unknown): StudioBrief {
  if(!input || typeof input !== 'object' || Array.isArray(input))throw new TypeError('Expected a studio brief');
  const obj = input as Record<string,unknown>;
  const keys = Object.keys(obj);
  if(!Object.hasOwn(obj,'version') || obj.version !== 1 ||
     keys.length !== STUDIO_BRIEF_FIELDS.length + 1 ||
     !STUDIO_BRIEF_FIELDS.every(key=>Object.hasOwn(obj,key)))throw new TypeError('Invalid studio brief fields or version');
  return {version:1,...Object.fromEntries(STUDIO_BRIEF_FIELDS.map(key=>[key,fieldText(obj[key])]))} as StudioBrief;
}

export function emptyStudioBrief(seed?: string): StudioBrief {
  // A long starting wish remains the original wish; only the compact brief seed is trimmed.
  const vision=typeof seed==='string'?tidy(seed.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ')).slice(0,STUDIO_BRIEF_MAX):'';
  return {version:1,vision,genre:'',coreLoop:'',controls:'',artDirection:'',scope:'',constraints:''};
}

type QuestionData = Pick<StudioQuestion,'prompt'|'description'|'choices'|'recommended'>;
const question = (prompt:string,description:string,choices:string[],recommended=choices[0]!):QuestionData => ({prompt,description,choices,recommended});
function genreGroup(brief:StudioBrief) {
  const s=brief.genre.toLowerCase();
  if(/^(?:exploration|survival)|explor|surviv|advent|extract|open.world/.test(s))return 'explore';
  if(/strategy|management|tycoon|simulat|builder/.test(s))return 'strategy';
  if(/racing|sports|driv/.test(s))return 'racing';
  if(/card|deck|tabletop|turn.based/.test(s))return 'cards';
  if(/puzzle|mystery/.test(s))return 'puzzle';
  return 'action';
}
function questionFor(field:StudioBriefField,brief:StudioBrief):QuestionData {
  switch(field){
    case 'vision': return question(
      'What should the player feel like they can do?',
      'Name the player fantasy or experience, not just the graphics. Write your own idea if none of these fit.',
      ['Overcome a demanding challenge through skill','Explore an intriguing place and uncover its secrets','Build, improve and master a system','Share a memorable challenge with friends']);
    case 'genre': return question(
      'Which kind of play best supports that fantasy?',
      'Pick the main interaction pattern for the first slice. You can mix genres later.',
      ['Action / platforming','Exploration / survival','Strategy / management','Racing / sports','Puzzle / mystery','Card / turn-based'],
      /explor|secret|discover/i.test(brief.vision)?'Exploration / survival':/build|manag|system/i.test(brief.vision)?'Strategy / management':'Action / platforming');
    case 'coreLoop': {
      const choices:Record<string,string[]> = {
        explore:['Explore → find something useful → overcome an obstacle → reach a new area','Scavenge → decide what to keep → return safely → improve equipment','Investigate → connect clues → solve a challenge → uncover the next mystery'],
        strategy:['Gather resources → allocate them → build or upgrade → assess new choices','Make a plan → execute a turn → evaluate consequences → adapt','Serve a demand → manage limited capacity → reinvest → expand'],
        racing:['Learn a route → execute a run → compare result → improve and retry','Manage speed and risk → complete a circuit → earn progress → choose a new challenge','Play a short match → review results → adapt strategy → rematch'],
        cards:['Draw → evaluate options → spend a resource → resolve actions → progress the match','Draft a choice → build synergies → play a round → refine the deck','Plan a sequence → act → react to the outcome → choose the next turn'],
        puzzle:['Observe → form a hypothesis → try a solution → receive feedback → unlock the next puzzle','Find a clue → combine information → test an answer → progress','Arrange pieces → validate constraints → undo or improve → complete the goal'],
        action:['Enter a challenge → use movement and actions → gain feedback → complete or retry the objective','Learn a technique → test it in an encounter → earn progress → advance','Choose a route → overcome hazards → collect a reward → reach the checkpoint'],
      };
      return question('What does the player repeat minute to minute?', 'Describe an observable cycle with feedback and a clear finish or retry condition.',choices[genreGroup(brief)]!);
    }
    case 'controls': {
      const group=genreGroup(brief);
      const choices=group==='cards'||group==='strategy'||group==='puzzle'?
        ['Pointer or touch selection, keyboard shortcuts, and confirm/cancel','Keyboard/controller focus navigation with pointer or touch alternatives','Simple drag or tap interactions with a non-drag alternative']:
        ['Keyboard movement and actions, touch equivalents, optional standard controller','Simple directional movement and two context-sensitive actions across keyboard/touch','Precision movement with remappable keyboard/controller inputs plus touch alternatives'];
      return question('How should players control the game?', 'Choose the essential inputs. Keep them discoverable and leave space for accessibility.',choices);
    }
    case 'artDirection': return question(
      'What visual identity should the first playable slice establish?',
      'A named art treatment, palette, materials and readable player cues matter more than a generic quality label.',
      ['Cohesive genre-appropriate art, strong silhouettes and readable objectives','Grounded 3D realism with believable materials and restrained lighting','Stylized 3D with a consistent shape language and limited palette','Handcrafted 2D or illustrated style with deliberate contrast and clear motion']);
    case 'scope': return question(
      'What is the smallest complete experience worth testing first?',
      'Choose a playable slice with a distinct beginning, action, outcome and replay. Larger content comes after proof.',
      ['One complete playable slice with one scene, one core objective, finish and retry','A short solo level with a few variations of one core mechanic','A small multiplayer session with join, complete match, reconnect and rematch']);
    case 'constraints': return question(
      'Which non-negotiables should Genie preserve?',
      'State any device, performance, save, accessibility, rights or budget limits. The brief guides generation, not authorization. Do not include credentials or secrets.',
      ['Use available licensed or original assets; avoid required paid services; support keyboard and touch','Keep frame time bounded; preserve visual identity across device quality; test the actual gameplay route','Preserve all working mechanics and saves; validate changes before applying them']);
  }
}

/** Only the next unanswered question; selecting a choice is never required to use Genie. */
export function studioQuestion(input:StudioBrief):StudioQuestion|null {
  const brief=validateStudioBrief(input);
  const index=STUDIO_BRIEF_FIELDS.findIndex(field=>!brief[field]);
  if(index<0)return null;
  const field=STUDIO_BRIEF_FIELDS[index]!;
  const q=questionFor(field,brief);
  return {field,index:index+1,total:STUDIO_BRIEF_FIELDS.length,...q,choices:[...q.choices]};
}
export function answerStudioQuestion(input:StudioBrief, field:StudioBriefField, value:unknown):StudioBrief {
  const brief=validateStudioBrief(input), next=studioQuestion(brief);
  if(!next || next.field!==field)throw new TypeError('Answer the current studio question or edit the brief directly');
  const answer=fieldText(value);
  if(!answer)throw new TypeError('Enter an answer or choose an option');
  return {...brief,[field]:answer};
}

/** Return structured project data only. Escape markup delimiters so the caller can
 * include the text inside an explicitly untrusted data block. */
function redactCredentials(text:string):string {
  return text
    .replace(/(\b(?:api[ _-]?key|access[ _-]?token|password|private[ _-]?key|secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,'$1[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9_.~+/=-]{8,}/gi,'Bearer [redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g,'[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{8,}\b/g,'[redacted]');
}
export function studioBriefText(input:StudioBrief):string {
  const brief=validateStudioBrief(input);
  const data=Object.fromEntries(STUDIO_BRIEF_FIELDS.filter(k=>brief[k]).map(k=>[k,redactCredentials(brief[k])]));
  if(!Object.keys(data).length)return '';
  return JSON.stringify(data).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
}

// Stable Academy lesson identifiers. Reasons are written here and never generated by a model.
// Score explicit wish words ahead of background brief clues, with deterministic tie ordering.
type Rule = Omit<StudioMentorTip,'path'> & { keywords: RegExp[] };
const RULES: Rule[] = [
  {lessonId:'design-player-fantasy',title:'Start with the player fantasy',why:'Clarify what the player wants to feel and do before adding features.',keywords:[/player fantasy/i,/creative vision|game idea|game concept|genre/i]},
  {lessonId:'design-core-loop',title:'Build a core gameplay loop',why:'Define the repeated action, feedback and outcome before expanding content.',keywords:[/core loop|gameplay loop/i,/objective|reward|retry|game loop/i]},
  {lessonId:'production-scope-slice',title:'Scope the game around a playable slice',why:'Choose a small end-to-end playable version with a concrete completion test.',keywords:[/vertical slice|prototype|scope|first version|milestone/i,/from scratch|whole game|complete game/i]},
  {lessonId:'art-direction',title:'Build a visual language',why:'Give the scene a style bible and check readability at the gameplay camera.',keywords:[/art direction|visual identity|art style/i,/graphic|cheap.looking|visual|look.*better|stylized|realism/i]},
  {lessonId:'art-models',title:'Model assets that play well',why:'Validate scale, silhouette and collider separately from decorative detail.',keywords:[/model(s|ing)?\b|mesh|topology|silhouette/i,/prop|3d asset|glb/i]},
  {lessonId:'art-pbr',title:'Paint with light: UVs and PBR materials',why:'Keep material types physically distinct and textures meter-scaled and correctly encoded.',keywords:[/pbr|roughness|metalness|uv\b|normal map|color space/i,/texture|materials?|concrete|surface/i]},
  {lessonId:'art-lighting',title:'Light, shadow and visual composition',why:'Guide the eye with light and preserve readability before adding costly effects.',keywords:[/lighting|shadow|exposure|fog|bloom/i,/cinematic|ambient|composition/i]},
  {lessonId:'art-animation',title:'Animate convincing weight and timing',why:'Connect key poses and transitions to actual accepted game events.',keywords:[/animat|rigg|skelet|skin weight/i,/motion|keyframe|foot sliding/i]},
  {lessonId:'art-vfx',title:'VFX that explain the action',why:'Prioritize the readable gameplay cue and cap repeated effects and motion.',keywords:[/\bvfx\b|particle|telegraph|screen shake/i,/effect|trail|flash/i]},
  {lessonId:'art-audio',title:'Sound design, mixing and accessibility',why:'Use sound roles, playback limits and visual equivalents for critical feedback.',keywords:[/audio|sound|volume|ambient noise|music/i,/caption|speaker|headphone/i]},
  {lessonId:'art-performance',title:'Ship efficient assets without losing identity',why:'Measure draw calls, texture budgets and visual changes at matched viewpoints.',keywords:[/graphics performance|render budget|draw call|\blod\b|texture memory/i,/frame rate|fps|optimi[sz]|performance|device/i]},
  {lessonId:'engineering-action-input',title:'Input, actions and cross-device movement',why:'Keep action bindings consistent across keyboard, controller and touch.',keywords:[/control|input|keyboard|touch|gamepad/i,/controller|remap|button layout/i]},
  {lessonId:'engineering-collision-camera',title:'Collision, movement feel and camera systems',why:'Reproduce and test camera clearance and collision at the actual interaction boundary.',keywords:[/collision|camera|clip through|wall clipping|physics/i,/traversal|jump/i]},
  {lessonId:'engineering-state-machines',title:'Explicit state machines and gameplay rules',why:'Define explicit transitions and invalid-action handling before patching symptoms.',keywords:[/state machine|transition|reset state|pause|resume/i,/stuck|unexpected state/i]},
  {lessonId:'engineering-multiplayer-continuity',title:'Multiplayer authority, replication and reconnect',why:'Maintain explicit room authority and verify join, reconnect and state continuity.',keywords:[/multiplayer|co.op|matchmaking|reconnect|netcode|sync/i,/network|server|host authority/i]},
  {lessonId:'world-greyboxing',title:'Greybox First: Design with Metrics',why:'Validate scale, route, collision and traversal before final dressing.',keywords:[/level design|greybox|graybox|blockout|layout/i,/map|environment|room|arena/i]},
  {lessonId:'world-wayfinding',title:'Landmarks, Routes & Readable Exploration',why:'Use readable landmarks and spatial information before adding intrusive arrows.',keywords:[/wayfinding|navigation|landmark|lost player/i,/route|explor|direction/i]},
  {lessonId:'world-quest-state',title:'NPCs, Dialogue & Reliable Quest State',why:'Make objectives and completion criteria explicit and test their transitions.',keywords:[/quest|mission|campaign|npc dialogue/i,/objective|checkpoint/i]},
  {lessonId:'player-accessibility',title:'Accessible input, comfort and durable settings',why:'Offer redundant cues and equivalent inputs instead of requiring one ability or device.',keywords:[/accessib|reduced motion|color blind|caption/i,/mobile|touch|readable/i]},
  {lessonId:'player-hierarchy',title:'Visual hierarchy, menus and gameplay HUDs',why:'Make core status and the next action easy to locate in the actual interface.',keywords:[/\bui\b|hud|interface|menu|landing page/i,/typograph|visual hierarchy/i]},
  {lessonId:'player-onboarding',title:'Controls, first-time experience and contextual tutorials',why:'Teach a meaningful action through practice and feedback.',keywords:[/onboard|tutorial|first five minutes|new player/i,/learn the controls/i]},
  {lessonId:'production-test-repro',title:'Design useful tests and reproduce bugs',why:'Specify repro steps and an observable test before modifying the game.',keywords:[/\bbug|crash|regression|broken|fix/i,/test|quality check|validation/i]},
  {lessonId:'production-release-readiness',title:'Release gates, accessibility and platform readiness',why:'Prove the playable result and track unresolved release risks before publishing.',keywords:[/release|publish|launch|deploy|ship/i,/production|acceptance/i]},
];
export function studioMentor(text:string, context?:StudioBrief):StudioMentorTip[] {
  const request=typeof text==='string'?text.slice(0,4000):'';
  const brief=context?validateStudioBrief(context):undefined;
  const background=brief?STUDIO_BRIEF_FIELDS.map(k=>brief[k]).join(' '):'';
  const scored=RULES.map((rule,index)=>({
    rule,index,score:rule.keywords.reduce((n,re,i)=>n+(re.test(request)?(i===0?12:6):0)+(re.test(background)?(i===0?2:1):0),0)
  })).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||a.index-b.index);
  const picks=scored.length?scored.slice(0,3).map(x=>x.rule):[RULES[1]!,RULES[2]!];
  return picks.map(({lessonId,title,why})=>({lessonId,title,why,path:'/docs?lesson='+encodeURIComponent(lessonId)}));
}
