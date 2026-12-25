import type { Avatar } from '../api.ts';

/** A lightweight palette preview, not a promise of the exact model a game chooses. */
export const AVATAR_DEFAULTS = { color:0x4aa8ff, skin:0xffd2ac, hair:0x2b2233, pants:0x3a3a4a };
export const avatarHex = (n:number|undefined,fallback=0x4aa8ff) =>
  '#'+(Number.isInteger(n)&&n!>=0&&n!<=0xffffff?n!:fallback).toString(16).padStart(6,'0');

export function AvatarPreview({avatar,label}:{avatar:Avatar;label?:string}){
  const shirt=avatarHex(avatar.color,AVATAR_DEFAULTS.color);
  const skin=avatarHex(avatar.skin,AVATAR_DEFAULTS.skin);
  const hair=avatarHex(avatar.hair,AVATAR_DEFAULTS.hair);
  const trousers=avatarHex(avatar.pants,AVATAR_DEFAULTS.pants);
  const hatch=avatar.hat??'none';
  return <svg className="profile-avatar-drawing" viewBox="0 0 160 190" role={label?'img':undefined} aria-label={label} aria-hidden={label?undefined:true}>
    <ellipse cx="80" cy="179" rx="55" ry="6" fill="#05090e" opacity=".48"/>
    <path d="M49 105h62l-4 32-8 34H81l-1-34-3 34H59l-8-35z" fill={trousers} stroke="#151b26" strokeWidth="3"/>
    <path d="M58 170h19v10H52l-2-4zM83 170h18l8 8-2 2H83z" fill="#1b2730"/>
    <path d="M52 69l-12 15-13 35 11 6 17-28M108 69l12 15 13 35-11 6-17-28" fill={skin} stroke="#1a212a" strokeWidth="3" strokeLinejoin="round"/>
    <path d="M55 63L43 76 35 93l16 8 4-10-3 27h56l-3-27 4 10 16-8-8-17-12-13z" fill={shirt} stroke="#141b23" strokeWidth="3" strokeLinejoin="round"/>
    <path d="M57 70q23 9 46 0M61 111h38" fill="none" stroke="#fff" opacity=".21" strokeWidth="2.5" strokeLinecap="round"/>
    <path d="M69 57h22v14l-11 7-11-7z" fill={skin} stroke="#1a212a" strokeWidth="2"/>
    <path d="M54 31l5-14 21-8 21 8 5 14-4 23-12 13H70L58 54z" fill={skin} stroke="#1a212a" strokeWidth="3" strokeLinejoin="round"/>
    <path d="M52 38l2-22L69 5l24 3 14 12 2 16-14-13-11 8-14-8-16 15" fill={hair} stroke="#151b23" strokeWidth="2"/>
    <path d="M65 42h7m16 0h7M76 55q4 3 8 0" stroke="#212733" strokeWidth="2.5" fill="none" strokeLinecap="round"/>
    {hatch==='straw'&&<g stroke="#5c3a19" strokeWidth="2"><path d="M60 20L63 3Q80-4 97 3l4 17" fill="#efc981"/><path d="M42 20q38-9 76 0l-2 7q-37-5-72 0z" fill="#e8b861"/><path d="M61 12h39v6H61z" fill="#9f552d"/></g>}
    {hatch==='cap'&&<g stroke="#151b23" strokeWidth="2"><path d="M53 20Q55 0 80 1q24 0 27 19z" fill={shirt}/><path d="M65 18q42-4 52 6l-5 4-46-4z" fill={shirt}/></g>}
    {hatch==='bow'&&<g fill={shirt} stroke="#151b23" strokeWidth="2"><path d="M80 8L62 0v18l18-7 18 7V0z"/><rect x="76" y="5" width="8" height="9" rx="2"/></g>}
  </svg>;
}
