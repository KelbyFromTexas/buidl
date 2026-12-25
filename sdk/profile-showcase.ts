/** Safe cross-game profile card projections. No ownership, draft revisions,
 * private game data, pack history, invites or credentials cross this contract. */
export type ShowcaseCard = {
  id: string; title: string; blurb?: string; href: string; image?: string;
  likes: number; plays: number;
};
export type OwnedProjectCard = { id: string; title: string; href: string; state: 'draft' | 'unlisted' };
export type ProfileShowcasePayload = {
  pinned: ShowcaseCard[]; games: ShowcaseCard[]; maxPins: number;
  /** Only the authenticated owner's own response includes non-public projects. */
  otherProjects?: OwnedProjectCard[];
};
