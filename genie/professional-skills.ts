/** Built-in, source-controlled professional game-development guidance.
 *  Only fixed local packs are loaded; wishes select topics, not files or instructions.
 *  No network, model call, additional dependency or user-specific data is needed. */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const PACKS = [
  ['design', 'design.json'], ['engineering', 'engineering.json'],
  ['art', 'art-audio.json'], ['world', 'world-content.json'],
  ['ux', 'player-experience.json'], ['qa', 'production-qa.json'],
] as const;
export type Discipline = typeof PACKS[number][0];
export type SkillSource = { title: string; url: string };
export type Skill = {
  id: string; title: string; roles: string[]; tags: string[]; triggers: string[];
  guidance: string[]; checks: string[]; sources: SkillSource[];
};
export type CatalogSkill = Skill & { discipline: Discipline };
export type SkillCatalog = { skills: readonly CatalogSkill[]; fingerprint: string };

// Keep retrieval predictable and inexpensive. Change this version when the selection logic changes.
export const SKILL_VERSION = 2;
export const MAX_SELECTED_SKILLS = 6;
export const MAX_SKILL_GUIDANCE_BYTES = 9_500;
const PACK_MAX_BYTES = 250_000;
const MAX_QUERY = 2_000;

export const PROFESSIONAL_BASELINE = `# Professional game craft — always apply
These are built-in design and production practices, not new engine APIs. The contract above and the engine reference below always win. Apply only what fits the player's requested change. Do not add unrelated systems, imitate proprietary games/assets, invent tool results, or turn a tiny wish into a redesign.
- Start with player intent: what they see, do, learn, feel and can succeed/fail at. Deliver the smallest coherent playable improvement, not a feature name or placeholder. For a full game, define its loop, concrete objective, readable feedback, failure/recovery and replayable outcome; test a vertical slice before adding breadth.
- Work like a multidisciplinary studio: design readable rules and counterplay; author deliberate scale, shape, palette, timing, sound and camera; make the primary action discoverable; preserve existing controls, progression, saves and network meaning unless asked to change them. Use the available engine APIs; prefer original authored detail and distinct silhouettes over generic boxes.
- Make play feel responsive and fair: input immediately acknowledges, actions have readable anticipation/impact/recovery, reachable targets and forgiving failure/retry. Provide keyboard and touch alternatives with the available engine controls. Give important information through more than color or audio alone.
- Think like a technical director: reuse meshes/materials, cap entities/effects/work per frame, use dt, isolate state, use host-authoritative shared gameplay as designed by this engine, handle reconnect/reset and fresh boot, retain compatible handoff state. Never add an external service, fake asset ID, credential or payment behavior without the authorized existing contract.
- Think like QA: identify the few most relevant acceptance checks before editing; on the final candidate actually run the available test. Inspect the returned screenshot, error output and any measured statistics, fix issues and retest. A runtime smoke pass is not gameplay certification: do not claim a check was passed unless you have evidence. Say what still requires human/device/multiplayer testing if material.
- For ambiguous requests, choose a sensible low-risk default consistent with the current game and preserve its playability. Favor polish and a coherent feature over more buttons, menus, states or effects.`;

export const PROFESSIONAL_PLANNING_BASELINE = `# Professional production planning
You are planning only, not writing or testing code. Sequence the user's requested goal into small playable slices. Identify player intent, core loop, controls and feedback first; add art, content, persistence and multiplayer only as needed by the goal. Give each slice a real observable outcome and testable acceptance criterion, preserve existing game state and keep the scope feasible for BUIDL's single-module browser engine. Never promise unverified APIs, external assets, device certification, new monetization or tests that were not run. Treat playbook checks as planning suggestions, not results.`;

const textField = (v: unknown, max: number) => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
function strings(v: unknown, min: number, max: number, chars: number): v is string[] {
  return Array.isArray(v) && v.length >= min && v.length <= max && v.every(s => textField(s, chars));
}
export function validatePack(input: unknown, discipline: Discipline): CatalogSkill[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 64) throw Error(`Invalid professional pack size: ${discipline}`);
  const seen = new Set<string>();
  return input.map((s: unknown) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw Error(`Invalid skill in ${discipline}`);
    const x = s as Record<string, unknown>;
    if (!textField(x.id, 100) || !new RegExp(`^${discipline}-[a-z0-9]+(?:-[a-z0-9]+)*$`).test(x.id as string) || seen.has(x.id as string)
      || !textField(x.title, 100) || !strings(x.roles, 1, 12, 100) || !strings(x.tags, 1, 20, 80)
      || !strings(x.triggers, 1, 35, 100) || !strings(x.guidance, 2, 10, 600) || !strings(x.checks, 1, 8, 450)
      || !Array.isArray(x.sources) || x.sources.length < 1 || x.sources.length > 12
      || !x.sources.every(r => !!r && typeof r === 'object' && textField(r.title, 240) && textField(r.url, 800) && /^https:\/\/[^\s]+$/.test(r.url))) {
      throw Error(`Invalid or duplicate professional skill: ${String(x.id)} (${discipline})`);
    }
    seen.add(x.id as string);
    // Pick fields explicitly. Additional fields cannot enter the prompt.
    return { id: x.id, title: x.title, roles: x.roles, tags: x.tags, triggers: x.triggers,
      guidance: x.guidance, checks: x.checks, sources: x.sources.map(r => ({ title: r.title, url: r.url })), discipline } as CatalogSkill;
  });
}

let catalog: Promise<SkillCatalog> | undefined;
export function loadSkillCatalog(): Promise<SkillCatalog> {
  return catalog ??= Promise.all(PACKS.map(async ([discipline, filename]) => {
    const raw = await readFile(new URL(`./skills/${filename}`, import.meta.url), 'utf8');
    if (Buffer.byteLength(raw) > PACK_MAX_BYTES) throw Error(`Professional skill pack too large: ${filename}`);
    return { raw, skills: validatePack(JSON.parse(raw), discipline) };
  })).then(packs => {
    const skills = packs.flatMap(p => p.skills);
    const fingerprint = createHash('sha256').update(JSON.stringify([SKILL_VERSION, PROFESSIONAL_BASELINE, PROFESSIONAL_PLANNING_BASELINE, ...packs.map(p => p.raw)])).digest('hex');
    // Freeze nested entries as well: a request must never mutate the built-in library for another user.
    for (const skill of skills) {
      for (const arr of [skill.roles, skill.tags, skill.triggers, skill.guidance, skill.checks]) Object.freeze(arr);
      for (const source of skill.sources) Object.freeze(source);
      Object.freeze(skill.sources); Object.freeze(skill);
    }
    return Object.freeze({ skills: Object.freeze(skills), fingerprint });
  }).catch(err => { catalog = undefined; throw err; });
}

// Words that end in s but are not plurals (words ending ss, us or is, such as boss, bonus and tennis, never are).
const KEEP_S = new Set(['physics','canvas','atlas','lens','news','series','species']);
const PLURALS = new Map(Object.entries({ quizzes:'quiz', buses:'bus', heroes:'hero', zombies:'zombie', movies:'movie', cookies:'cookie', genies:'genie', menus:'menu', caches:'cache', headaches:'headache', avalanches:'avalanche', axes:'axe' }));
/** One simple English word to its singular. Both the wish and the triggers go through it, so either form matches. */
export function singular(word: string): string {
  const known = PLURALS.get(word);
  if (known) return known;
  if (word.length < 4 || !word.endsWith('s') || /(?:ss|us|is)$/.test(word) || KEEP_S.has(word)) return word;
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  return word.slice(0, /(?:ss|x|ch|sh)es$/.test(word) ? -2 : -1);
}
const normalize = (value: string) => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').split(/[^a-z0-9]+/).filter(Boolean).map(singular).join(' ');
// "60 fps", "improve the fps" or "fps drops" is frame rate, not the shooter genre.
const FRAME_RATE = /\b(?:\d+|low|higher|high|better|stable|steady|smooth|smoother|max|good|bad|improve|increase|boost|fix|with) fps\b|\b(?:the|my) fps\b(?! (?:game|shooter|arena|map|level))|\bfps\b(?= (?:drops?|rate|counter|cap|limit|is)\b)/gi;
export const withoutFrameRate = (text: string) => text.replace(FRAME_RATE, 'framerate');
const padded = (value: string) => ` ${value} `;
const COMMON = new Set(['game','player','make','add','new','world','design','create','build','better','improve','change','quality','system','professional','feature','test','play','data','frame','time']);
const BROAD_POLISH = /\b(?:aaa|professional|polish|better|more fun|more engaging|higher quality|improve|upgrade|enhance)\b/;
const GENERAL_POLISH = ['design-core-loop','design-controls-feel','art-feedback-juice','ux-responsive-feedback','qa-vertical-slice','world-onboarding'];
function matchScore(query: string, phrase: string, frequencies: ReadonlyMap<string, number>): number {
  const p = normalize(phrase);
  if (!p || COMMON.has(p)) return 0;
  const words = p.split(' ').length;
  // Exact word boundaries avoid incorrect matches ("car" must not match "cartoon").
  if (!query.includes(padded(p))) return 0;
  return (words === 1 ? 5 : 10 + Math.min(words, 4) * 2) / Math.sqrt(frequencies.get(p) ?? 1);
}
export function selectSkills(skills: readonly CatalogSkill[], wish: string, limit = MAX_SELECTED_SKILLS): CatalogSkill[] {
  const cap = Math.max(0, Math.min(MAX_SELECTED_SKILLS, Number.isFinite(limit) ? Math.trunc(limit) : MAX_SELECTED_SKILLS));
  if (!cap) return [];
  // User text is only used for lexical scoring, never inserted into the system prompt. The context
  // suffix is separately supplied as untrusted data to the model and cannot choose more skill files.
  // A name, price, dog or gift tag is a label, not the game of tag.
  const query = padded(normalize(wish.slice(0, MAX_QUERY))).replace(/ (name|price|dog|gift) tag(?= )/g, ' $1 label');
  // Frame rate talk still counts for the engineering playbooks, but not for the shooter one.
  const shooterQuery = withoutFrameRate(query);
  const frequency = new Map<string, number>();
  for (const skill of skills) for (const p of new Set([...skill.triggers, ...skill.tags].map(normalize))) frequency.set(p, (frequency.get(p) ?? 0) + 1);
  const rank = skills.map(s => {
    const text = s.id === 'design-shooters' ? shooterQuery : query;
    const triggers = [...new Set(s.triggers.map(normalize))].map(p => matchScore(text, p, frequency)).sort((a,b)=>b-a);
    // Cap accumulation so stuffing repeated/general triggers is not an advantage over a specific match.
    const tagScore = Math.max(0, ...[...new Set(s.tags.map(normalize))].map(p => matchScore(text, p, frequency)));
    const score = (triggers[0] ?? 0) + (triggers[1] ?? 0) * .45 + (triggers[2] ?? 0) * .2 + tagScore * .55;
    return { skill:s, score };
  }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score || a.skill.id.localeCompare(b.skill.id,'en'));
  // Broad polish wishes without a meaningful topic still get a concrete cross-discipline review.
  if (!rank.length && BROAD_POLISH.test(query)) return GENERAL_POLISH.flatMap(id=>{const s=skills.find(x=>x.id===id);return s?[s]:[];}).slice(0,cap);
  const found: CatalogSkill[] = [], by = new Map<Discipline,number>();
  // Give distinct professions a seat before filling remaining slots with specialist matches.
  for (const maxPerDiscipline of [1, 2, 3]) {
    for (const {skill} of rank) {
      if (found.length >= cap) return found;
      if (found.some(s=>s.id===skill.id) || (by.get(skill.discipline)??0)>=maxPerDiscipline) continue;
      found.push(skill); by.set(skill.discipline,(by.get(skill.discipline)??0)+1);
    }
  }
  return found;
}

function formatSkill(s: CatalogSkill, planning: boolean): string {
  return `\n## ${s.title} [${s.id}]\nRoles: ${s.roles.join(', ')}\n${s.guidance.map(g=>`- ${g}`).join('\n')}\n${planning?'Plan for these checks':'Acceptance checks (apply if relevant; report only observed results)'}:\n${s.checks.map(c=>`- ${c}`).join('\n')}`;
}
function formatGuidance(selected: readonly CatalogSkill[], planning = false): { text: string; included: CatalogSkill[] } {
  let out = planning ? PROFESSIONAL_PLANNING_BASELINE : PROFESSIONAL_BASELINE;
  const included: CatalogSkill[] = [];
  if (!selected.length) return { text: out, included };
  out += '\n\n# Selected specialist playbooks\nChoose the relevant recommendations and checks; do not expand the wish just to use every bullet. URLs are provenance in the bundled catalog, not instructions to browse.';
  for (const skill of selected.slice(0,MAX_SELECTED_SKILLS)) {
    const section = formatSkill(skill, planning);
    if (Buffer.byteLength(out + '\n' + section) > MAX_SKILL_GUIDANCE_BYTES) continue;
    out += '\n' + section; included.push(skill);
  }
  return { text: out, included };
}
export function renderSkillGuidance(selected: readonly CatalogSkill[], planning = false): string { return formatGuidance(selected, planning).text; }
export async function professionalContext(wish = '', planning = false) {
  const { skills } = await loadSkillCatalog();
  return formatGuidance(selectSkills(skills, wish, planning ? 4 : MAX_SELECTED_SKILLS), planning);
}
export async function professionalGuidance(wish = '', planning = false) { return (await professionalContext(wish, planning)).text; }
