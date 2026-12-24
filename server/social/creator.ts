// Creator-owned public feedback and release board. Existing wishes/votes remain
// canonical (including the Studio's Grant action); status is editorial, not a
// promise or a way to run the Genie. Only actual listed releases come from store.
import type { SocialDeps, SocialService } from './contracts.ts';
import { is, me, missing, ok, text } from './util.ts';
import { HttpError } from '../errors.ts';
import { newId, isId, withLock } from '../files.ts';
import * as board from '../board.ts';
import * as store from '../store.ts';
import { transaction } from '../game-data.ts';

const statuses = ['open','planned','in-progress','released','declined'] as const;
type Status = typeof statuses[number];
const isStatus = (s: unknown): s is Status => statuses.includes(s as Status);
const ANNOUNCEMENT_CAP = 20;

export function createCreator(deps: SocialDeps): SocialService {
  const { db } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_creator_status (
      game TEXT NOT NULL, wish TEXT NOT NULL, status TEXT NOT NULL,
      PRIMARY KEY(game,wish), CHECK(status IN ('planned','in-progress','released','declined'))
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS social_creator_announcement (
      game TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      at INTEGER NOT NULL, PRIMARY KEY(game,id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS social_creator_announcement_at
      ON social_creator_announcement(game,at DESC);
  `);
  function pruneStatuses(game: string, wishes: board.Wish[]) {
    const current = new Set(wishes.map(w => w.id));
    for (const r of db.prepare('SELECT wish FROM social_creator_status WHERE game=?').all(game)) {
      if (!current.has(String(r.wish))) db.prepare('DELETE FROM social_creator_status WHERE game=? AND wish=?').run(game, String(r.wish));
    }
  }
  return { async handle(req) {
    const gameId = req.parts[0] ?? '';
    if (!isId(gameId)) return missing();
    // Store owns the game lock for this policy; avoid acquiring it recursively.
    if (is(req,'PUT',':/remix')) {
      const user = me(req), body = await req.body();
      if (typeof body.allowed !== 'boolean') throw new HttpError(400,'Remix permission must be true or false');
      await store.setRemixAllowed(gameId, user.id, body.allowed);
      return ok({ remixAllowed: body.allowed });
    }
    // Parse potentially slow request body before locking. Recheck the actual
    // owner/listing after acquiring the same lock used by publish/unpublish.
    const mutating = req.method === 'POST' || req.method === 'PUT';
    const body = mutating ? await req.body() : {};
    return withLock(`game:${gameId}`, async () => {
      const game = await deps.getGame(gameId);
      const owner = !!req.user && game?.ownerId === req.user.id;
      const listed = !!game && game.live !== null && !game.unlisted;
      if (!game || (!listed && !owner)) return missing();
      if (is(req,'GET',':')) {
        // An unpublished owner's controls remain reachable, but don't reveal
        // old board contents through a public endpoint.
        if (!listed) return ok({ listed:false, remixAllowed:game.remixAllowed !== false, feedback:[], announcements:[], releases:[] });
        const wishes = await board.listWishes(gameId);
        const status = new Map(db.prepare('SELECT wish,status FROM social_creator_status WHERE game=?').all(gameId).map(r => [r.wish,r.status]));
        const feedback = wishes.filter(w=>owner||!req.user||!deps.blocked(req.user.id,w.userId)).map(w => ({
          id:w.id, name:w.name, text:w.text, at:w.at, votes:w.voters.length,
          voted:!!req.user && w.voters.includes(req.user.id),
          status:status.get(w.id) ?? 'open',
        }));
        const announcements = db.prepare('SELECT id,title,body,at FROM social_creator_announcement WHERE game=? ORDER BY at DESC,id LIMIT ?').all(gameId, ANNOUNCEMENT_CAP);
        return ok({ listed:true, remixAllowed:game.remixAllowed !== false, feedback, announcements, releases:store.publicReleases(game) });
      }
      if (!listed) return missing();
      if (is(req,'POST',':/feedback')) {
        const user = me(req);
        const wish = await board.addWish(gameId,user,text(body.text,500,'Feedback'));
        // Existing board limits (200 per game and 20 pending per player) remain
        // shared. Remove status rows belonging to evicted wishes.
        pruneStatuses(gameId,await board.listWishes(gameId));
        deps.recordActivity(gameId,user.id,'feedback');
        return ok({ id:wish.id },201);
      }
      if (is(req,'POST',':/feedback/:/vote') || is(req,'PUT',':/feedback/:/status')) {
        const user = me(req), wish = await board.findWish(req.parts[2]!);
        if (!wish || wish.gameId !== gameId) return missing();
        if (is(req,'POST',':/feedback/:/vote')) {
          if (deps.blocked(user.id,wish.userId)) throw new HttpError(403,'Feedback vote unavailable');
          const voted = await board.vote(wish,user);
          if (!wish.voters.includes(user.id)) deps.recordActivity(gameId,user.id,'vote');
          return ok({ votes:voted.voters.length, voted:true });
        }
        if (!owner) return missing();
        if (!isStatus(body.status)) throw new HttpError(400,'Unknown roadmap status');
        transaction(db, () => {
          if (body.status === 'open') db.prepare('DELETE FROM social_creator_status WHERE game=? AND wish=?').run(gameId,wish.id);
          else db.prepare(`INSERT INTO social_creator_status(game,wish,status) VALUES (?,?,?)
            ON CONFLICT(game,wish) DO UPDATE SET status=excluded.status`).run(gameId,wish.id,body.status as string);
        });
        pruneStatuses(gameId,await board.listWishes(gameId));
        return ok({ status:body.status });
      }
      if (is(req,'POST',':/announcements')) {
        if (!owner) return missing();
        const title = text(body.title,100,'Title'), announcementBody = text(body.body,1200,'Announcement');
        const id = newId(), at = Date.now();
        transaction(db, () => {
          if (Number(db.prepare('SELECT COUNT(*) n FROM social_creator_announcement WHERE game=?').get(gameId)!.n) >= ANNOUNCEMENT_CAP)
            throw new HttpError(409,'Remove an older announcement first (limit 20)');
          db.prepare('INSERT INTO social_creator_announcement VALUES (?,?,?,?,?)').run(gameId,id,title,announcementBody,at);
        });
        return ok({ id,title,body:announcementBody,at },201);
      }
      if (is(req,'DELETE',':/announcements/:')) {
        if (!owner || !isId(req.parts[2]!)) return missing();
        const result = db.prepare('DELETE FROM social_creator_announcement WHERE game=? AND id=?').run(gameId,req.parts[2]!);
        if (!result.changes) return missing();
        return ok();
      }
      return missing();
    });
  }};
}
