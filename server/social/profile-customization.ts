import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from '../errors.ts';
import { defaultProfileCustomization, normalizeProfileCustomization, type ProfileAppearanceData } from '../../sdk/profile-customization.ts';

/** Only the profiles router authorizes callers: own edits require the session,
 * and public reads require an opt-in public profile and reciprocal block check.
 * This storage layer never trusts a caller's request body with another identity.
 */
export function createProfileCustomization(db:DatabaseSync){
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_profile_customization (
      user TEXT PRIMARY KEY,
      bio TEXT NOT NULL CHECK(length(bio)<=280),
      tagline TEXT NOT NULL CHECK(length(tagline)<=80),
      pronouns TEXT NOT NULL CHECK(length(pronouns)<=40),
      banner TEXT NOT NULL CHECK(banner IN ('aurora','grid','dusk','ocean','carbon','sunset')),
      pattern TEXT NOT NULL CHECK(pattern IN ('none','dots','grid','diagonal')),
      theme TEXT NOT NULL CHECK(theme IN ('midnight','ember','ocean','forest','violet','mono')),
      accent TEXT NOT NULL CHECK(length(accent)=7 AND substr(accent,1,1)='#' AND substr(accent,2) NOT GLOB '*[^0-9a-f]*'),
      showGames INTEGER NOT NULL CHECK(showGames IN (0,1)),
      showTeams INTEGER NOT NULL CHECK(showTeams IN (0,1))
    ) WITHOUT ROWID;
  `);
  const read=db.prepare('SELECT bio,tagline,pronouns,banner,pattern,theme,accent,showGames,showTeams FROM social_profile_customization WHERE user=?');
  const write=db.prepare(`INSERT INTO social_profile_customization(user,bio,tagline,pronouns,banner,pattern,theme,accent,showGames,showTeams)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user) DO UPDATE SET
    bio=excluded.bio,tagline=excluded.tagline,pronouns=excluded.pronouns,banner=excluded.banner,pattern=excluded.pattern,
    theme=excluded.theme,accent=excluded.accent,showGames=excluded.showGames,showTeams=excluded.showTeams`);
  const del=db.prepare('DELETE FROM social_profile_customization WHERE user=?');
  const userId=(id:string)=>{
    if(typeof id!=='string'||id.length<1||id.length>256||!/^[a-zA-Z0-9_.:\-]+$/.test(id))throw new HttpError(400,'Invalid player code');
    return id;
  };
  function get(id:string):ProfileAppearanceData{
    const row=read.get(userId(id));
    if(!row)return defaultProfileCustomization();
    try{return normalizeProfileCustomization({...row,showGames:row.showGames===1,showTeams:row.showTeams===1});}
    catch{
      // A partially corrupted legacy row must not send arbitrary visual data
      // or accidentally make showcases public. Return private defaults.
      return defaultProfileCustomization();
    }
  }
  function set(id:string,raw:unknown):ProfileAppearanceData{
    const user=userId(id);
    let next:ProfileAppearanceData;
    try{next=normalizeProfileCustomization(raw);}
    catch(e){throw new HttpError(400,e instanceof TypeError?e.message:'Invalid profile customization');}
    if(JSON.stringify(next)===JSON.stringify(defaultProfileCustomization())){
      del.run(user);
    }else{
      write.run(user,next.bio,next.tagline,next.pronouns,next.banner,next.pattern,next.theme,next.accent,+next.showGames,+next.showTeams);
    }
    return next;
  }
  return {get,set};
}
