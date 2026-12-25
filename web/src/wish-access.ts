// Whether the person on the Create page can make a wish, worked out before anything is made. The server decides
// (mayWish in server/api.ts); this only says in advance what it would say.
import type { Pool } from './api.ts';
import type { User } from './auth.ts';

export type WishAccess = 'ready' | 'sign-in' | 'needs-email' | 'closed' | 'used-up' | 'unknown';

/** `pool`: null on a site without one, undefined while it is loading or could not be asked. `emailLinked` is the same
 *  for a guest's email; `privy` says whether the site has email sign-in at all. 'unknown' must never block anybody. */
export function wishAccess(o: { off: boolean; pool: Pool | null | undefined; user: User | null; emailLinked: boolean | undefined; privy: boolean }): WishAccess {
  if (o.off) return 'closed';
  if (o.pool === undefined) return 'unknown';
  if (!o.pool || o.pool.all) return 'ready';
  if (!o.pool.open) return 'closed';
  if (!o.user) return 'sign-in';
  if (o.user.id.startsWith('g_')) {
    if (o.privy && o.emailLinked === undefined) return 'unknown';
    if (!o.emailLinked) return 'needs-email';
  }
  const mine = Number(o.pool.mine ?? NaN), day = Number(o.pool.day ?? NaN);
  return day > 0 && mine >= day ? 'used-up' : 'ready';
}
