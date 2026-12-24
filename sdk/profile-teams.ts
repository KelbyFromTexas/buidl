/** Deliberately narrow projection of one player's creator roles. No collaborator,
 * membership identifiers, room IDs, invites, draft versions, or budget data. */
export type CreatorProject = {
  id: string;
  title: string;
  role: 'owner' | 'builder';
  visibility: 'draft' | 'unlisted' | 'published';
};
export type ProfileTeamsPayload = {
  projects: CreatorProject[];
  total: number;
  owned: number;
  building: number;
  truncated: boolean;
};
export const PROFILE_TEAM_LIMIT = 32;
