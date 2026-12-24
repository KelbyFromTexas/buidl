// Party membership is durable; its destination is only a release-pinned invitation,
// not a reserved seat or a room authorization token.
import { randomBytes } from 'node:crypto';
import { HttpError } from '../errors.ts';
import { hostingOf } from '../hosting.ts';
import type { SocialDeps, SocialRequest, SocialService } from './contracts.ts';
import { is, me, missing, ok, publicGame, text } from './util.ts';

const MAX_MEMBERS = 8, MAX_INVITES = 12, INVITE_LIFETIME = 24 * 60 * 60 * 1000;
type Party = { id:string; leader:string; gameId:string|null; release:number|null; room:string|null };
type Member = { id:string; name:string; joined:number };
type Invite = { id:string; partyId:string; invitee:string; expires:number };
const fail = (status:number,message:string):never => { throw new HttpError(status,message); };
const userId = (v:unknown) => {
  const id = text(v,128,'Player');
  if(!/^[A-Za-z0-9_:.\-]+$/.test(id)) fail(400,'Invalid player');
  return id;
};
export function createParties(deps:SocialDeps):SocialService {
  const {db} = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_parties (
      id TEXT PRIMARY KEY, leader TEXT NOT NULL, gameId TEXT, release INTEGER, room TEXT
    );
    CREATE TABLE IF NOT EXISTS social_party_members (
      id TEXT PRIMARY KEY, partyId TEXT NOT NULL, name TEXT NOT NULL, joined INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS social_party_member_party ON social_party_members(partyId, joined);
    CREATE TABLE IF NOT EXISTS social_party_invites (
      id TEXT PRIMARY KEY, partyId TEXT NOT NULL, invitee TEXT NOT NULL, expires INTEGER NOT NULL,
      UNIQUE(partyId,invitee)
    );
    CREATE INDEX IF NOT EXISTS social_party_invite_recipient ON social_party_invites(invitee,expires);
    CREATE INDEX IF NOT EXISTS social_party_invite_expiry ON social_party_invites(expires);
  `);
  function transaction<T>(fn:()=>T):T {
    db.exec('BEGIN IMMEDIATE');
    try { const v=fn(); db.exec('COMMIT'); return v; }
    catch(e){ db.exec('ROLLBACK'); throw e; }
  }
  const party = (id:string) => db.prepare('SELECT * FROM social_parties WHERE id=?').get(id) as Party|undefined;
  const own = (id:string) => db.prepare('SELECT p.* FROM social_parties p JOIN social_party_members m ON p.id=m.partyId WHERE m.id=?').get(id) as Party|undefined;
  const members = (id:string) => db.prepare('SELECT id,name,joined FROM social_party_members WHERE partyId=? ORDER BY joined,id').all(id) as Member[];
  const prune = () => db.prepare('DELETE FROM social_party_invites WHERE expires<=?').run(Date.now());
  const clearDestination = (id:string) => db.prepare('UPDATE social_parties SET gameId=NULL,release=NULL,room=NULL WHERE id=?').run(id);
  const need = (id:string) => own(id) ?? fail(409,'You are not in a party');
  const lead = (id:string) => { const p=need(id); if(p.leader!==id) fail(403,'Only the party leader may do that'); return p; };
  const safeTogether = (id:string,group:Member[]) => group.every(m=>m.id===id||!deps.blocked(id,m.id));
  const mutuallySafe = (group:Member[]) => group.every(m=>safeTogether(m.id,group));
  const remove = (p:Party,id:string) => {
    db.prepare('DELETE FROM social_party_members WHERE id=? AND partyId=?').run(id,p.id);
    // Membership changes invalidate destination; known old room links cannot be revoked by party service.
    clearDestination(p.id);
    const remaining=members(p.id);
    if(!remaining.length){
      db.prepare('DELETE FROM social_party_invites WHERE partyId=?').run(p.id);
      db.prepare('DELETE FROM social_parties WHERE id=?').run(p.id);
    } else if(p.leader===id){
      db.prepare('UPDATE social_parties SET leader=? WHERE id=?').run(remaining[0].id,p.id);
      db.prepare('DELETE FROM social_party_invites WHERE partyId=?').run(p.id);
    }
  };
  // Revoke pending invitations when the recipient no longer allows contact.
  // Evaluate after any async reads so the response respects current privacy.
  const pendingInvites = (id:string) => {
    if(!deps.contactable(id)){
      db.prepare('DELETE FROM social_party_invites WHERE invitee=?').run(id);
      return [];
    }
    const raw=db.prepare('SELECT * FROM social_party_invites WHERE invitee=? AND expires>? ORDER BY expires DESC LIMIT ?').all(id,Date.now(),MAX_INVITES) as Invite[];
    return raw.flatMap(i=>{
      const candidate=party(i.partyId);
      if(!candidate||!safeTogether(id,members(candidate.id))) return [];
      const leader=members(candidate.id).find(m=>m.id===candidate.leader);
      return leader?[{id:i.id,leaderName:leader.name,expires:i.expires}]:[];
    });
  };
  const state = async (id:string) => {
    prune();
    const p=own(id), group=p?members(p.id):[];
    // Do not expose private code even in member reads; follow is an explicit authenticated POST.
    let destination:null|{gameId:string;title:string;release:number;available:boolean}=null;
    if(p?.gameId&&p.release&&mutuallySafe(group)){
      const game=await deps.getGame(p.gameId);
      if(game&&!game.unlisted&&game.live!==null) destination={gameId:game.id,title:game.title,release:p.release,available:game.live===p.release&&hostingOf(game).maxPlayers>=group.length};
    }
    // Async game lookup may race membership mutations. Never return an old private destination or membership.
    const latest=own(id);
    if(latest?.id!==p?.id||latest?.leader!==p?.leader||latest?.room!==p?.room||latest?.gameId!==p?.gameId) {
      return {party:null,invites:[],refresh:true};
    }
    const currentGroup=latest?members(latest.id):[];
    return {party:latest?{id:latest.id,leader:latest.leader,members:currentGroup.filter(m=>m.id===id||!deps.blocked(id,m.id)).map(({id,name})=>({id,name})),memberCount:currentGroup.length,capacity:MAX_MEMBERS,blocked:!mutuallySafe(currentGroup),destination:mutuallySafe(currentGroup)?destination:null}:null,invites:pendingInvites(id)};
  };
  return {async handle(req:SocialRequest){
    const user=me(req), id=user.id;
    if(is(req,'GET','')) return ok(await state(id));
    if(is(req,'POST','create')){
      transaction(()=>{ if(own(id)) fail(409,'Leave your current party first');
        const pid=randomBytes(16).toString('hex');
        db.prepare('INSERT INTO social_parties(id,leader) VALUES(?,?)').run(pid,id);
        db.prepare('INSERT INTO social_party_members VALUES(?,?,?,?)').run(id,pid,user.name.slice(0,64),Date.now());
      });
    } else if(is(req,'POST','invite')){
      const target=userId((await req.body()).userId);
      transaction(()=>{prune(); const p=lead(id), group=members(p.id);
        if(target===id||!deps.contactable(target)||!safeTogether(target,group)||own(target)) fail(409,'Player unavailable for invitation');
        if(group.length>=MAX_MEMBERS) fail(409,'Party is full');
        const existing=db.prepare('SELECT id FROM social_party_invites WHERE partyId=? AND invitee=?').get(p.id,target);
        if(existing) return;
        const outgoing=Number(db.prepare('SELECT COUNT(*) AS n FROM social_party_invites WHERE partyId=?').get(p.id)?.n);
        const incoming=Number(db.prepare('SELECT COUNT(*) AS n FROM social_party_invites WHERE invitee=?').get(target)?.n);
        if(outgoing>=MAX_INVITES||incoming>=MAX_INVITES) fail(409,'Invitation limit reached');
        db.prepare('INSERT INTO social_party_invites VALUES(?,?,?,?)').run(randomBytes(16).toString('hex'),p.id,target,Date.now()+INVITE_LIFETIME);
      });
    } else if(is(req,'POST','accept')||is(req,'POST','decline')){
      const inviteId=text((await req.body()).inviteId,32,'Invitation');
      if(req.parts[0]==='accept'&&!deps.contactable(id)){
        // Revoke outside a rolling-back rejection transaction.
        db.prepare('DELETE FROM social_party_invites WHERE invitee=?').run(id);
        fail(409,'Invitation unavailable');
      }
      transaction(()=>{prune(); const inv=db.prepare('SELECT * FROM social_party_invites WHERE id=? AND invitee=?').get(inviteId,id) as Invite|undefined;
        if(!inv) fail(404,'Invitation unavailable');
        if(req.parts[0]==='decline'){db.prepare('DELETE FROM social_party_invites WHERE id=?').run(inviteId);return;}
        if(own(id)) fail(409,'Leave your current party first');
        const p=party(inv!.partyId);
        if(!p||!deps.contactable(id)||!safeTogether(id,members(p.id))) fail(409,'Invitation unavailable');
        if(members(p!.id).length>=MAX_MEMBERS) fail(409,'Party is full');
        db.prepare('INSERT INTO social_party_members VALUES(?,?,?,?)').run(id,p!.id,user.name.slice(0,64),Date.now());
        db.prepare('DELETE FROM social_party_invites WHERE invitee=?').run(id);
        clearDestination(p!.id);
      });
    } else if(is(req,'POST','leave')){
      transaction(()=>{const p=need(id); remove(p,id);});
    } else if(is(req,'POST','kick')||is(req,'POST','transfer')){
      const target=userId((await req.body()).userId);
      transaction(()=>{const p=lead(id); if(target===id||!members(p.id).some(m=>m.id===target)) fail(404,'No such member');
        if(req.parts[0]==='kick') remove(p,target);
        else { if(deps.blocked(id,target)) fail(409,'Member unavailable'); db.prepare('UPDATE social_parties SET leader=? WHERE id=?').run(target,p.id); db.prepare('DELETE FROM social_party_invites WHERE partyId=?').run(p.id); }
      });
    } else if(is(req,'POST','remove-blocked')){
      transaction(()=>{const p=lead(id); for(const m of members(p.id)) if(m.id!==id&&deps.blocked(id,m.id)) remove(p,m.id);});
    } else if(is(req,'GET','games')){
      const p=need(id);
      const group=members(p.id);
      const games=(await deps.listGames()).filter(g=>g.live!==null&&!g.unlisted&&hostingOf(g).maxPlayers>=group.length).slice(0,200).map(g=>({id:g.id,title:g.title,maxPlayers:hostingOf(g).maxPlayers}));
      return ok({games});
    } else if(is(req,'POST','destination')){
      const gameId=text((await req.body()).gameId,128,'Game');
      const p=lead(id);
      const game=await publicGame(deps,gameId);
      transaction(()=>{const now=lead(id); if(now.id!==p.id) fail(409,'Party changed');
        const group=members(now.id);
        if(!mutuallySafe(group)) fail(409,'Resolve blocked party members before choosing a world');
        if(hostingOf(game).maxPlayers<group.length) fail(409,'World cannot fit this party');
        if(game.live===null||game.live>999999999) fail(409,'Release unavailable');
        db.prepare('UPDATE social_parties SET gameId=?,release=?,room=? WHERE id=?').run(game.id,game.live,randomBytes(6).toString('hex'),now.id);
      });
    } else if(is(req,'POST','follow')){
      const p=need(id);
      if(!p.gameId||!p.release||!p.room) fail(409,'No party destination selected');
      const game=await publicGame(deps,p.gameId!);
      const latest=need(id);
      if(latest.id!==p.id||latest.room!==p.room||latest.gameId!==p.gameId||latest.release!==p.release) fail(409,'Destination changed; refresh and try again');
      const group=members(p.id);
      if(!mutuallySafe(group)) fail(409,'Resolve blocked party members before following');
      if(game.live!==p.release||hostingOf(game).maxPlayers<group.length) fail(409,'Destination changed; ask your leader to choose again');
      // Actual Play route, independently enforces published release, room cap, token gates.
      return ok({path:'/p/'+encodeURIComponent(game.id)+'?'+new URLSearchParams({room:p.room!,release:String(p.release)})});
    } else return missing();
    return ok(await state(id));
  }};
}
