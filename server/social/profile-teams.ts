import * as builders from '../builders.ts';
import { isId } from '../files.ts';
import { cleanText, listGames, type Game } from '../store.ts';
import { PROFILE_TEAM_LIMIT, type CreatorProject, type ProfileTeamsPayload } from '../../sdk/profile-teams.ts';

const listed = (g: Game) => Number.isSafeInteger(g.live) && Number(g.live) > 0 && !g.unlisted;
const visibleAs = (g: Game): CreatorProject['visibility'] =>
  !Number.isSafeInteger(g.live) || Number(g.live) <= 0 ? 'draft' : g.unlisted ? 'unlisted' : 'published';

/** The caller authorizes the subject: authenticated own request, or a public,
 * opted-in profile not blocked from the viewer. In public mode this projection
 * independently excludes unpublished, unlisted and deleted projects. */
export function createProfileTeams() {
  async function get(id: string, publicOnly: boolean): Promise<ProfileTeamsPayload> {
    // Use the maintained project index once, then resolve the subject's current
    // builder grants synchronously, after asynchronous loading has completed.
    // A revoked membership (even on a previously joined project) is not a role.
    const games = await listGames(publicOnly ? { published: true } : {});
    const shared = new Set(builders.builds(id));
    const projects: CreatorProject[] = [];
    const seen = new Set<string>();
    let total = 0, owned = 0, building = 0;
    for (const game of games) {
      if (!isId(game.id) || seen.has(game.id) || (publicOnly && !listed(game))) continue;
      const role: CreatorProject['role'] | null = game.ownerId === id ? 'owner' : shared.has(game.id) ? 'builder' : null;
      if (!role) continue;
      seen.add(game.id);
      total++;
      if (role === 'owner') owned++; else building++;
      // Only the most recent eligible projects are returned; all count values
      // come from the same filtered set, never from someone's private projects.
      if (projects.length < PROFILE_TEAM_LIMIT) projects.push({
        id: game.id, title: cleanText(game.title, 80) || 'Untitled project', role,
        visibility: publicOnly ? 'published' : visibleAs(game),
      });
    }
    return { projects, total, owned, building, truncated: total > projects.length };
  }
  return { get };
}
