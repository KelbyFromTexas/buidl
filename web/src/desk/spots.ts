// What each thing in the room opens. The room draws them; DeskRoom gives every one a real link.
export type Spot = { id: string; name: string; href?: string; act?: 'sit' | 'coin' | 'tour' | 'lamp' };

export const SPOTS: Spot[] = [
  { id: 'monitor', name: 'Sit down at the computer', act: 'sit' },
  { id: 'notebook', name: 'Create a game', href: '/create' },
  { id: 'globe', name: 'Live worlds', href: '/discover' },
  { id: 'games', name: 'My games', href: '/games' },
  { id: 'printer', name: 'Forge: make 3D models', href: '/forge' },
  { id: 'parcels', name: 'Packs', href: '/packs' },
  { id: 'books', name: 'Docs', href: '/docs' },
  { id: 'phone', name: 'Chat', href: '/chat' },
  { id: 'calendar', name: 'Events', href: '/events' },
  { id: 'polaroids', name: 'Players', href: '/players' },
  { id: 'invite', name: 'Parties', href: '/parties' },
  { id: 'badge', name: 'Your profile', href: '/me' },
  { id: 'sticky', name: 'New here? Show me how', act: 'tour' },
  { id: 'coin', name: 'Copy the $pENGINE address', act: 'coin' },
  { id: 'lamp', name: 'Lamp', act: 'lamp' },
];

/** Links that already say what to show, people who asked for less motion, and browsers without WebGL 2 get the plain page. */
export function opensRoom(at: { search: string; hash: string }, can: { still: boolean; webgl: boolean }): boolean {
  return !at.search && !at.hash && !can.still && can.webgl;
}
