// Data-only appearance contract shared between the server and the profile UI.
// Presets are identifiers, not URLs, HTML, arbitrary CSS, or uploaded assets.
export const PROFILE_BANNERS=[
  ['aurora','Aurora'],['grid','Neon grid'],['dusk','Dusk'],['ocean','Ocean'],['carbon','Carbon'],['sunset','Sunset'],
] as const;
export const PROFILE_PATTERNS=[['none','None'],['dots','Dots'],['grid','Grid'],['diagonal','Diagonal']] as const;
export const PROFILE_THEMES=[
  ['midnight','Midnight','#35d6b0'],['ember','Ember','#ff9d77'],['ocean','Ocean','#68caff'],['forest','Forest','#a4d98b'],['violet','Violet','#c2a4ff'],['mono','Monochrome','#e1e7ee'],
] as const;
export const PROFILE_TEXT_LIMITS={bio:280,tagline:80,pronouns:40} as const;
export type ProfileBanner=typeof PROFILE_BANNERS[number][0];
export type ProfilePattern=typeof PROFILE_PATTERNS[number][0];
export type ProfileTheme=typeof PROFILE_THEMES[number][0];
export type ProfileAppearanceData={
  bio:string;tagline:string;pronouns:string;
  banner:ProfileBanner;pattern:ProfilePattern;theme:ProfileTheme;accent:string;
  showGames:boolean;showTeams:boolean;
};
export function defaultProfileCustomization():ProfileAppearanceData{
  return {bio:'',tagline:'',pronouns:'',banner:'aurora',pattern:'none',theme:'midnight',accent:'#35d6b0',showGames:false,showTeams:false};
}
export const PROFILE_CUSTOMIZATION_KEYS=Object.freeze(Object.keys(defaultProfileCustomization()) as (keyof ProfileAppearanceData)[]);
const invalid=(name:string):never=>{throw new TypeError('Invalid profile '+name);};
const preset=<T extends ReadonlyArray<readonly [string,...string[]]>>(raw:unknown,list:T,label:string):T[number][0]=>
  typeof raw==='string'&&list.some(item=>item[0]===raw)?raw as T[number][0]:invalid(label);
const plain=(raw:unknown,label:keyof typeof PROFILE_TEXT_LIMITS):string=>{
  if(typeof raw!=='string'||raw.length>PROFILE_TEXT_LIMITS[label])return invalid(label);
  // Bio allows ordinary line breaks. Other text fields are single-line.
  // Reject control chars, bidi overrides/isolates and lone surrogate code units.
  const value=raw.replace(/\r\n/g,'\n');
  if(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(label==='bio'?value.replace(/\n/g,''):value))return invalid(label);
  return value.trim();
};
export function normalizeProfileCustomization(raw:unknown):ProfileAppearanceData{
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(raw))||
    Object.keys(raw).length!==PROFILE_CUSTOMIZATION_KEYS.length||!PROFILE_CUSTOMIZATION_KEYS.every(key=>Object.hasOwn(raw,key)))return invalid('customization fields');
  const obj=raw as Record<string,unknown>;
  if(typeof obj.accent!=='string'||!/^#[0-9a-f]{6}$/i.test(obj.accent))return invalid('accent (use #RRGGBB)');
  if(typeof obj.showGames!=='boolean'||typeof obj.showTeams!=='boolean')return invalid('showcase preferences');
  return {
    bio:plain(obj.bio,'bio'),tagline:plain(obj.tagline,'tagline'),pronouns:plain(obj.pronouns,'pronouns'),
    banner:preset(obj.banner,PROFILE_BANNERS,'banner'),pattern:preset(obj.pattern,PROFILE_PATTERNS,'pattern'),theme:preset(obj.theme,PROFILE_THEMES,'theme'),
    accent:obj.accent.toLowerCase(),showGames:obj.showGames,showTeams:obj.showTeams,
  };
}
