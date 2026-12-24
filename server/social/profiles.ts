/** Opt-in cross-game profiles independent from the legacy personal friend list.
 * Achievement awards come from game clients and are not ranked evidence. */
import type { SocialDeps, SocialRequest, SocialService } from './contracts.ts';
import { is, me, missing, ok, text } from './util.ts';
import { HttpError } from '../errors.ts';
import { cleanAvatar, findProfile, myProfile, type Avatar } from '../players.ts';
import { transaction } from '../game-data.ts';
import { createProfileCustomization } from './profile-customization.ts';
import { createProfileShowcase } from './profile-showcase.ts';
import { createProfileAchievements } from './profile-achievements.ts';
import { createProfileTeams } from './profile-teams.ts';

export type ProfilePrivacy = { public: boolean; discoverable: boolean; achievements: boolean; allowContact: boolean };
export type PublicPlayer = { id: string; name: string; avatar: Avatar; contactable: boolean };
type ProfileRow = { id: string; name: string; visible: number; discoverable: number; achievements: number; contact: number };
type Relationship = { a: string; b: string; byUser: string; status: 'pending'|'accepted'; at: number };
const MAX_RESULTS=24, MAX_BLOCKS=200, MAX_RELATIONS=200, MAX_REQUESTS_PER_DAY=12;
const DAY=86_400_000, PENDING_LIFETIME=30*DAY;
const PRIVATE:ProfilePrivacy = Object.freeze({public:false,discoverable:false,achievements:false,allowContact:false});

function code(raw:unknown):string {
  // Existing friend codes include guest/wallet IDs and verified identity subjects.
  if(typeof raw!=='string'||raw.length>256||!/^[a-zA-Z0-9_.:\-]{1,256}$/.test(raw))throw new HttpError(400,'Invalid player code');
  return raw;
}
function name(raw:unknown):string {
  return typeof raw==='string'?raw.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu,' ').trim().slice(0,80)||'Player':'Player';
}
function privacy(row:ProfileRow|undefined):ProfilePrivacy {
  return row?.visible===1?{public:true,discoverable:row.discoverable===1,achievements:row.achievements===1,allowContact:row.contact===1}:{...PRIVATE};
}
function settings(raw:Record<string,unknown>):ProfilePrivacy {
  const keys=['public','discoverable','achievements','allowContact'] as const;
  if(Object.keys(raw).length!==keys.length||!keys.every(k=>Object.hasOwn(raw,k)&&typeof raw[k]==='boolean'))throw new HttpError(400,'Supply all four privacy preferences');
  if(!raw.public)return {...PRIVATE};
  return Object.fromEntries(keys.map(k=>[k,raw[k]])) as ProfilePrivacy;
}
const PANELS=['customization','showcase','achievements','teams'] as const;
type Panel=typeof PANELS[number];
const isPanel=(value:string|undefined):value is Panel=>PANELS.some(panel=>panel===value);
const noPublicPlayer=()=>new HttpError(404,'No public player with that code');
const pair=(a:string,b:string):[string,string]=>a<b?[a,b]:[b,a];
const escapeLike=(s:string)=>s.replace(/[\\%_]/g,'\\$&');

export function createProfiles(deps:SocialDeps):SocialService & {blocked(a:string,b:string):boolean;contactable(id:string):boolean;canShowAchievements(id:string):boolean} {
  const {db}=deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_profiles(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,visible INTEGER NOT NULL CHECK(visible IN (0,1)),
      discoverable INTEGER NOT NULL CHECK(discoverable IN (0,1)),
      achievements INTEGER NOT NULL CHECK(achievements IN (0,1)),
      contact INTEGER NOT NULL CHECK(contact IN (0,1)),
      updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS social_profiles_search ON social_profiles(visible,discoverable,name COLLATE NOCASE,id);
    CREATE TABLE IF NOT EXISTS social_profile_blocks(
      owner TEXT NOT NULL,target TEXT NOT NULL,at INTEGER NOT NULL,
      PRIMARY KEY(owner,target)
    );
    CREATE INDEX IF NOT EXISTS social_profile_blocks_target ON social_profile_blocks(target,owner);
    CREATE TABLE IF NOT EXISTS social_ally_relations(
      a TEXT NOT NULL,b TEXT NOT NULL,byUser TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','accepted')),
      at INTEGER NOT NULL,PRIMARY KEY(a,b),CHECK(a<b),CHECK(byUser=a OR byUser=b)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS social_ally_b ON social_ally_relations(b,a);
    CREATE INDEX IF NOT EXISTS social_ally_expiry ON social_ally_relations(at) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS social_ally_rate(owner TEXT PRIMARY KEY,day INTEGER NOT NULL,count INTEGER NOT NULL);
  `);
  const customization=createProfileCustomization(db),showcase=createProfileShowcase(db),
    achievements=createProfileAchievements(db),teams=createProfileTeams();
  const row=(id:string)=>db.prepare('SELECT id,name,visible,discoverable,achievements,contact FROM social_profiles WHERE id=?').get(id) as ProfileRow|undefined;
  const blocked=(a:string,b:string):boolean=>!!db.prepare('SELECT 1 FROM social_profile_blocks WHERE (owner=? AND target=?) OR (owner=? AND target=?) LIMIT 1').get(a,b,b,a);
  const contactable=(id:string):boolean=>!!db.prepare('SELECT 1 FROM social_profiles WHERE id=? AND visible=1 AND contact=1').get(id);
  const canShowAchievements=(id:string):boolean=>!!db.prepare('SELECT 1 FROM social_profiles WHERE id=? AND visible=1 AND achievements=1').get(id);
  const getRelation=(a:string,b:string)=>db.prepare('SELECT a,b,byUser,status,at FROM social_ally_relations WHERE a=? AND b=?').get(...pair(a,b)) as Relationship|undefined;
  const removeRelation=(a:string,b:string)=>db.prepare('DELETE FROM social_ally_relations WHERE a=? AND b=?').run(...pair(a,b));
  const expiry=()=>db.prepare("DELETE FROM social_ally_relations WHERE status='pending' AND at<?").run(Date.now()-PENDING_LIFETIME);
  const relationCount=(id:string)=>Number(db.prepare('SELECT count(*) AS n FROM social_ally_relations WHERE a=? OR b=?').get(id,id)?.n??0);
  const blocks=(id:string)=>db.prepare('SELECT target FROM social_profile_blocks WHERE owner=? ORDER BY at DESC,target LIMIT ?').all(id,MAX_BLOCKS).map(x=>String(x.target));

  async function publicPlayer(id:string,viewer?:string):Promise<PublicPlayer|null> {
    if(!privacy(row(id)).public||(viewer&&viewer!==id&&blocked(viewer,id)))return null;
    const profile=await findProfile(id).catch(()=>null);
    // Recheck privacy after async file access: no stale public result after revocation.
    const current=privacy(row(id));
    if(!profile||profile.id!==id||!current.public||(viewer&&viewer!==id&&blocked(viewer,id)))return null;
    return {id,name:name(profile.name),avatar:cleanAvatar(profile.avatar),contactable:current.allowContact};
  }

  // These separate panel URLs deliberately never return another player's
  // owner-only response. Only an authenticated session can select an owner ID.
  async function ownPanel(req:SocialRequest,panel:Panel){
    const user=me(req);
    if(req.method==='GET'){
      switch(panel){
        case 'customization':return ok(await customization.get(user.id));
        case 'showcase':return ok(await showcase.get(user.id,false));
        case 'achievements':return ok(await achievements.get(user.id,false));
        case 'teams':return ok(await teams.get(user.id,false));
      }
    }
    const raw=await req.body();
    switch(panel){
      case 'customization':return ok(await customization.set(user.id,raw));
      case 'showcase':return ok(await showcase.set(user.id,raw));
      case 'achievements':return ok(await achievements.set(user.id,raw));
      default:return missing();
    }
  }
  // One uniform not-found response prevents using optional sections to
  // distinguish a blocked, private, missing, or non-opted-in public profile.
  function requirePanelVisibility(id:string,viewer:string|undefined,panel:Panel){
    const prefs=privacy(row(id));
    if(!prefs.public||(viewer&&viewer!==id&&blocked(viewer,id))||
      (panel==='achievements'&&!prefs.achievements))throw noPublicPlayer();
  }
  function permittedPanel(id:string,viewer:string|undefined,panel:Panel){
    requirePanelVisibility(id,viewer,panel);
    if(panel==='showcase'||panel==='teams'){
      const appearance=customization.get(id);
      // Appearance preferences and privacy are separate records in SQLite.
      if((panel==='showcase'&&appearance.showGames!==true)||
        (panel==='teams'&&appearance.showTeams!==true))throw noPublicPlayer();
    }
  }
  async function publicPanel(req:SocialRequest,panel:Panel){
    const id=code(req.query.get('code')),viewer=req.user?.id;
    // Check the authoritative player record as well as the public index.
    if(!await publicPlayer(id,viewer))throw noPublicPlayer();
    permittedPanel(id,viewer,panel);
    if(panel==='customization'){
      const appearance=customization.get(id);
      requirePanelVisibility(id,viewer,panel);
      // Explicit allowlist: new owner-only settings must not accidentally
      // become publicly visible if the customization module grows.
      const {bio,tagline,pronouns,banner,pattern,theme,accent,showGames,showTeams}=appearance;
      return ok({bio,tagline,pronouns,banner,pattern,theme,accent,showGames,showTeams});
    }
    const value=panel==='showcase'?await showcase.get(id,true):
      panel==='achievements'?await achievements.get(id,true):await teams.get(id,true);
    // Game/project source reads are asynchronous. A revocation during those
    // reads must hide the section entirely, not return a cached payload.
    // Keep the final gate synchronous so it cannot introduce another I/O
    // window between projection and response.
    permittedPanel(id,viewer,panel);
    return ok(value);
  }

  async function profileOwn(req:SocialRequest){
    const user=me(req), p=await myProfile(user);
    // Refresh only an existing index entry from the authoritative identity; reading
    // a private profile never makes it a discoverable indexed identity.
    db.prepare('UPDATE social_profiles SET name=? WHERE id=?').run(name(user.name),user.id);
    return {id:user.id,name:name(user.name),avatar:cleanAvatar(p.avatar),privacy:privacy(row(user.id)),blocks:blocks(user.id)};
  }
  async function updateOwn(req:SocialRequest){
    const user=me(req), prefs=settings(await req.body());
    await myProfile(user);
    transaction(db,()=>{
      db.prepare(`INSERT INTO social_profiles(id,name,visible,discoverable,achievements,contact,updated) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,visible=excluded.visible,discoverable=excluded.discoverable,achievements=excluded.achievements,contact=excluded.contact,updated=excluded.updated`)
        .run(user.id,name(user.name),+prefs.public,+prefs.discoverable,+prefs.achievements,+prefs.allowContact,Date.now());
      // Contact opt-out cancels pending requests. Mutual allies can be removed by
      // their own explicit action; a private profile is represented only by its already-known code.
      if(!prefs.allowContact){
        db.prepare("DELETE FROM social_ally_relations WHERE status='pending' AND (a=? OR b=?)").run(user.id,user.id);
        // The party service shares this SQLite transaction when installed.
        // Standalone profile fixtures intentionally need no party schema.
        if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='social_party_invites'").get()){
          db.prepare('DELETE FROM social_party_invites WHERE invitee=?').run(user.id);
        }
      }
    });
    return profileOwn(req);
  }

  async function detail(req:SocialRequest){
    const id=code(req.query.get('code')),viewer=req.user?.id;
    const p=await publicPlayer(id,viewer);
    if(!p)throw new HttpError(404,'No public player with that code');
    const publicAchievements=privacy(row(id)).achievements;
    const earned:{gameId:string;gameTitle:string;items:{id:string;title:string;at:number}[]}[]=[];
    if(publicAchievements){
      const profile=await findProfile(id).catch(()=>null);
      if(profile&&profile.id===id&&profile.achievements&&typeof profile.achievements==='object'){
        // Never expose game IDs/titles of unpublished or unlisted games. Use fresh
        // current game records, bounded by the existing award record cap.
        const gameIds=new Set(Object.keys(profile.achievements).filter(id=>/^[a-z0-9]{10}$/.test(id)).slice(0,200));
        // Intersect the published index once rather than issuing a filesystem
        // request for every achievement game. Recheck selected groups below.
        const publicEntries=(await deps.listGames()).filter(game=>gameIds.has(game.id)&&Number.isSafeInteger(game.live)&&Number(game.live)>0&&!game.unlisted).map(game=>{
          const gameId=game.id;
          const list=Object.entries(profile.achievements[gameId]??{}).filter(([key,a])=>/^[a-z0-9_-]{1,40}$/i.test(key)&&a&&typeof a.title==='string'&&Number.isFinite(a.at))
            .map(([id,a])=>({id,title:name(a.title),at:a.at})).sort((a,b)=>b.at-a.at).slice(0,20);
          return list.length?{gameId,gameTitle:name(game.title),items:list}:null;
        }).filter((x):x is NonNullable<typeof x>=>!!x).sort((a,b)=>b.items[0]!.at-a.items[0]!.at);
        let left=60;
        for(const group of publicEntries.slice(0,12)){
          if(!left)break;
          // Game visibility may have changed while another file was being loaded.
          const current=await deps.getGame(group.gameId);
          if(!current||!Number.isSafeInteger(current.live)||Number(current.live)<=0||current.unlisted)continue;
          const items=group.items.slice(0,left);
          earned.push({...group,gameTitle:name(current.title),items});left-=items.length;
        }
      }
    }
    const final=privacy(row(id));
    if(!final.public||(viewer&&viewer!==id&&blocked(viewer,id)))throw new HttpError(404,'No public player with that code');
    const relation=viewer&&viewer!==id?getRelation(viewer,id):undefined;
    return {...p,contactable:final.allowContact,showAchievements:final.achievements,
      achievements:final.achievements?earned:[],
      relation:relation?.status==='accepted'?'ally':relation?.status==='pending'&&relation.at>=Date.now()-PENDING_LIFETIME?(relation.byUser===viewer?'outgoing':'incoming'):'none'};
  }

  async function search(req:SocialRequest) {
    const q=text(req.query.get('search')??'',80,'Search',0);
    const viewer=req.user?.id;
    const rows=db.prepare(`SELECT id FROM social_profiles
      WHERE visible=1 AND discoverable=1 AND name LIKE ? ESCAPE '\\'
      AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM social_profile_blocks WHERE (owner=? AND target=social_profiles.id) OR (owner=social_profiles.id AND target=?)))
      ORDER BY name COLLATE NOCASE,id LIMIT ?`).all('%'+escapeLike(q)+'%',viewer??null,viewer??null,viewer??null,MAX_RESULTS*2);
    const players:PublicPlayer[]=[];
    for(const entry of rows){
      const id=String(entry.id), p=await publicPlayer(id,viewer);
      // Avoid returning an old name if it changed outside the profile index.
      if(p&&privacy(row(id)).discoverable&&p.name.toLocaleLowerCase().includes(q.toLocaleLowerCase()))players.push(p);
      if(players.length===MAX_RESULTS)break;
    }
    // Earlier entries may have changed while later player files were loading.
    return {players:players.flatMap(p=>{
      const latest=privacy(row(p.id));
      return latest.public&&latest.discoverable&&(!viewer||viewer===p.id||!blocked(viewer,p.id))?[{...p,contactable:latest.allowContact}]:[];
    })};
  }

  async function setBlocked(req:SocialRequest,on:boolean) {
    const user=me(req), raw=await req.body(), target=code(raw.target);
    if(Object.keys(raw).length!==1||target===user.id)throw new HttpError(400,'Choose another player');
    transaction(db,()=>{
      if(on){
        const already=db.prepare('SELECT 1 FROM social_profile_blocks WHERE owner=? AND target=?').get(user.id,target);
        if(!already&&blocks(user.id).length>=MAX_BLOCKS)throw new HttpError(429,'Block list is full');
        // Does not reveal whether the target exists or their current privacy.
        db.prepare('INSERT OR IGNORE INTO social_profile_blocks(owner,target,at) VALUES(?,?,?)').run(user.id,target,Date.now());
        removeRelation(user.id,target);
      }else db.prepare('DELETE FROM social_profile_blocks WHERE owner=? AND target=?').run(user.id,target);
    });
    return {blocks:blocks(user.id)};
  }

  async function allies(req:SocialRequest) {
    const user=me(req);expiry();
    const rows=db.prepare('SELECT a,b,byUser,status,at FROM social_ally_relations WHERE a=? OR b=? ORDER BY at DESC LIMIT ?').all(user.id,user.id,MAX_RELATIONS) as Relationship[];
    const relationships=[];
    for(const r of rows){
      const id=r.a===user.id?r.b:r.a;
      const p=await publicPlayer(id,user.id);
      if(blocked(user.id,id))continue;
      const current=getRelation(user.id,id);
      if(!current||current.status!==r.status||current.byUser!==r.byUser)continue;
      // An existing ally can be removed even if their public profile became private.
      // Only the code already known from the mutual relationship is exposed.
      if(!p&&r.status==='pending')continue;
      const player=p??{id,name:'Private player',avatar:{},contactable:false};
      relationships.push({player,relation:r.status==='accepted'?'ally':r.byUser===user.id?'outgoing':'incoming',at:r.at});
    }
    // Seal the result against privacy or block changes that happened during
    // asynchronous profile lookups. Previously known ally codes can be removed;
    // current private names and avatars are never projected.
    return {relationships:relationships.flatMap(entry=>{
      const id=entry.player.id;
      if(blocked(user.id,id))return [];
      const current=getRelation(user.id,id), prefs=privacy(row(id));
      if(!current)return [];
      const relation=current.status==='accepted'?'ally':current.byUser===user.id?'outgoing':'incoming';
      if(relation!==entry.relation||(!prefs.public&&relation!=='ally'))return [];
      const player=prefs.public?{...entry.player,contactable:prefs.allowContact}:{id,name:'Private player',avatar:{},contactable:false};
      return [{...entry,relation,player}];
    })};
  }
  async function changeAlly(req:SocialRequest) {
    const user=me(req), raw=await req.body(), target=code(raw.target);
    if(Object.keys(raw).length!==2||target===user.id||typeof raw.action!=='string'||!['request','accept','decline','remove'].includes(raw.action))throw new HttpError(400,'Invalid ally action');
    // New contact always requires both players to be publicly opted in and
    // contactable. Existing relations may always be withdrawn.
    const action=raw.action as string;
    if(action==='request'||action==='accept'){
      if(!contactable(user.id)||!contactable(target)||blocked(user.id,target))throw new HttpError(404,'Player is not available for ally requests');
      if(!(await findProfile(target)))throw new HttpError(404,'Player is not available for ally requests');
    }
    transaction(db,()=>{
      expiry();
      const existing=getRelation(user.id,target);
      if(action==='remove'||action==='decline'){
        if(action==='decline'&&(!existing||existing.status!=='pending'||existing.byUser===user.id))throw new HttpError(409,'No incoming ally request');
        removeRelation(user.id,target);return;
      }
      if(!contactable(user.id)||!contactable(target)||blocked(user.id,target))throw new HttpError(404,'Player is not available for ally requests');
      if(action==='accept'){
        if(!existing||existing.status!=='pending'||existing.byUser===user.id)throw new HttpError(409,'No incoming ally request');
        db.prepare("UPDATE social_ally_relations SET status='accepted',at=? WHERE a=? AND b=?").run(Date.now(),...pair(user.id,target));return;
      }
      if(existing)return; // reciprocal request is never an implied accept
      if(relationCount(user.id)>=MAX_RELATIONS||relationCount(target)>=MAX_RELATIONS)throw new HttpError(429,'Ally request list is full');
      const day=Math.floor(Date.now()/DAY);
      db.prepare('INSERT INTO social_ally_rate(owner,day,count) VALUES(?,?,0) ON CONFLICT(owner) DO UPDATE SET day=excluded.day,count=0 WHERE day<>excluded.day').run(user.id,day);
      const n=Number(db.prepare('SELECT count FROM social_ally_rate WHERE owner=?').get(user.id)?.count??0);
      if(n>=MAX_REQUESTS_PER_DAY)throw new HttpError(429,'Daily ally request limit reached');
      db.prepare('UPDATE social_ally_rate SET count=count+1 WHERE owner=?').run(user.id);
      db.prepare("INSERT INTO social_ally_relations(a,b,byUser,status,at) VALUES(?,?,?,'pending',?)").run(...pair(user.id,target),user.id,Date.now());
    });
    return allies(req);
  }

  async function handle(req:SocialRequest){
    if(req.parts.length===2&&isPanel(req.parts[1])){
      const panel=req.parts[1];
      if(req.parts[0]==='me'&&(req.method==='GET'||(req.method==='PUT'&&panel!=='teams')))return ownPanel(req,panel);
      if(req.parts[0]==='player'&&req.method==='GET')return publicPanel(req,panel);
      return missing();
    }
    if(is(req,'GET','me'))return ok(await profileOwn(req));
    if(is(req,'PUT','me'))return ok(await updateOwn(req));
    if(is(req,'GET','player'))return ok(await detail(req));
    if(is(req,'GET',''))return ok(await search(req));
    if(is(req,'GET','allies'))return ok(await allies(req));
    if(is(req,'POST','allies'))return ok(await changeAlly(req));
    if(is(req,'POST','block'))return ok(await setBlocked(req,true));
    if(is(req,'DELETE','block'))return ok(await setBlocked(req,false));
    return missing();
  }
  return {handle,blocked,contactable,canShowAchievements};
}
