// The same manifest is used by the browser runtime, creator catalog and model prompt.
// No model call, third-party service, or executable game text is used to select mods.
import {GENRES,listMods,resolveMods,getMod} from '../engine/genre-mods/catalog.js';

export const genrePatterns: Record<string, RegExp>={
  platformer:/\b(?:platformer|metroidvania|wall jump|side scroll(?:er|ing)?|jump puzzle)\b/i,
  shooter:/\b(?:fps|tps|shooter|first.person shoot|third.person shoot|loadout|capture.the.flag|team deathmatch)\b/i,
  fighting:/\b(?:fight(?:er|ing)|martial arts|boxing|kickboxing|duel|parry|combo)\b/i,
  racing:/\b(?:rac(?:e|er|ing)|drift|kart|rally|lap timer|driving|race track)\b/i,
  rpg:/\b(?:rpg|mmorpg|mmo|quest|skill tree|dungeon|role.playing)\b/i,
  survival:/\b(?:survival|extraction|craft(?:ing)?|base build|harvest|hunger|shelter)\b/i,
  strategy:/\b(?:rts|tower defense|strategy|real.time strategy|fog of war|unit command)\b/i,
  tycoon:/\b(?:tycoon|management|business|factory|customer|restaurant|shop simulator)\b/i,
  cards:/\b(?:tcg|ccg|deckbuild(?:er|ing)?|trading card|card game|deck builder|mana)\b/i,
  puzzle:/\b(?:puzzle|riddle|escape room|pressure plate|logic gate|adventure)\b/i,
  sports:/\b(?:sports?|soccer|football|basketball|hockey|tennis|arcade ball|puck)\b/i,
  roguelike:/\b(?:roguelike|roguelite|horde|bullet heaven|wave survival|run modifiers)\b/i,
};
export const STARTER_RECIPES: Record<string,string[]> = {
 platformer:['platformer.movement','platformer.jump-buffer','platformer.checkpoint','platformer.collect','platformer.grading'],
 shooter:['shooter.controller','shooter.aim','shooter.hit','shooter.shields','shooter.rounds','shooter.results'],
 fighting:['fighting.facing-footwork','fighting.frame-data','fighting.hitboxes','fighting.input-buffer','fighting.round-judges','fighting.training-dummy'],
 racing:['racing.drive-controller','racing.surface-grip','racing.track-checkpoints','racing.lap-timer','racing.race-results'],
 rpg:['rpg.classes','rpg.attributes','rpg.leveling','rpg.inventory','rpg.quest-journal'],
 survival:['survival.hunger-thirst','survival.harvesting','survival.crafting','survival.carry-weight','survival.respawn'],
 strategy:['strategy.camera-selection','strategy.command-queue','strategy.resource-economy','strategy.unit-production','strategy.victory'],
 tycoon:['tycoon.ledger','tycoon.customers','tycoon.warehouse','tycoon.pricing','tycoon.daily-reports'],
 cards:['cards.definitions','cards.deck-builder','cards.draw-shuffle','cards.mana','cards.turn-priority','cards.combat'],
 puzzle:['puzzle.interaction','puzzle.switch-doors','puzzle.keys-locks','puzzle.undo-reset','puzzle.chapter-progression'],
 sports:['sports.movement','sports.ball-physics','sports.passing','sports.boundaries','sports.match-timer','sports.statistics'],
 roguelike:['roguelike.rooms','roguelike.run-lifecycle','roguelike.wave-director','roguelike.experience','roguelike.upgrade-choice','roguelike.run-summary'],
};
const MAX=8, MAX_BYTES=10000;
const all=listMods();
const terms=(text:string)=>new Set(text.toLowerCase().match(/[a-z0-9]+/g)?.filter(w=>w.length>=3&&!['the','and','with','from','game','build','make','create','system','add'].includes(w))??[]);
/** Return only documented exact IDs, with explicit requests and existing installations first. */
export function relevantMods(wish:string,code=''){
  const goal=wish.slice(0,2000).split(/\n\s*</)[0]!;
  const words=terms(goal);
  const genres=new Set(Object.entries(genrePatterns).filter(([,re])=>re.test(goal)).map(([g])=>g));
  const existing=new Set([...code.slice(0,200_000).matchAll(/\bmods\.install\s*\(\s*['"]([a-z0-9.-]+)['"]/g)].map(m=>m[1]));
  const ranks=all.map(m=>{
    const id=m.id, exact=goal.toLowerCase().includes(id), direct=[...terms(m.title+' '+id.split('.')[1])].filter(w=>words.has(w)).length;
    const secondary=[...terms(m.summary)].filter(w=>words.has(w)).length;
    const score=exact?10000:existing.has(id)?1000+(direct*4):genres.has(m.genre)?30+direct*12+secondary+(STARTER_RECIPES[m.genre]?.includes(id)?8:0):direct>=2?direct*5+secondary:0;
    return {m,score};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.m.id.localeCompare(b.m.id));
  const ids:string[]=[];
  for(const {m} of ranks){
    try{const next=resolveMods([...ids,m.id]);if(next.length<=MAX)ids.splice(0,ids.length,...next);}catch{/* incompatible recommendation: keep earlier match */}
    if(ids.length>=MAX)break;
  }
  return ids.map(id=>getMod(id)!.meta);
}
export function genreModGuidance(wish:string,code=''){
  const selected=relevantMods(wish,code);
  if(!selected.length)return '';
  let bytes=0;
  const blocks:string[]=[];
  for(const m of selected){
    const s=JSON.stringify({id:m.id,title:m.title,summary:m.summary,defaults:m.defaults,requires:m.requires,incompatible:m.incompatible,commands:m.commands});
    const size=Buffer.byteLength(s);
    if(bytes+size>MAX_BYTES)break;
    blocks.push(s);bytes+=size;
  }
  return ['# Built-in gameplay mod options (exact APIs, no extra model charge)',
    'These are tested local game-rule state machines, NOT full games, models, rendered UI, physics, network matchmaking, security or persistence by themselves. Compose only what the wish actually needs. Add actual gameplay/scene/input/feedback, not a cosmetic or inert demo. Use world.mods.install(id,{config,scope,key}), command({type,...payload}), state(). Use real measurements/events and verify the resulting gameplay. Never invent an ID or command; do not override an existing correct bespoke system merely to use a mod.',
    'Local scope is default. Shared scope is public host-owned state only, limited to four instances; never accept unvalidated client commands, never send private decks/hands, profile secrets, or ranked/payment authority. Card mods stay local. Resolve dependencies before install.',
    ...blocks].join('\n');
}
export function publicGenreCatalog(){return {version:1,genres:GENRES,recipes:STARTER_RECIPES,mods:all};}
