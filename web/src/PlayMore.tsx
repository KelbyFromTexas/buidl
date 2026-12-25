import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { auth, requireUser } from './auth.ts';
import { Link } from './router.tsx';

/** A phone, upright or sideways. sitewide-play.css asks the same question. */
export const SMALL_SCREEN = '(max-width: 700px), (max-height: 520px) and (pointer: coarse)';

/** A laptop or tablet, when not a small screen: the less used controls move under More. */
export const MEDIUM_SCREEN = '(max-width: 1560px)';
/** Where even Private room and Lobby do not fit in the row. */
export const NARROW_SCREEN = '(max-width: 1000px)';

export function useMatches(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    const list = matchMedia(query);
    list.addEventListener('change', changed);
    return () => list.removeEventListener('change', changed);
  }, [query]);
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}

/** What the screen has no room for in its one row. A group that is not passed is not shown.
    On a small screen the account group also stands in for the site menu, which is hidden there. */
export function PlayMore({ status, room, world, device, account }: { status?: string; room?: ReactNode; world?: ReactNode; device?: ReactNode; account?: boolean }) {
  const { user, restoring } = auth.use();
  return (
    <div className="play-more">
      {status && <p className="muted play-more__status">{status}</p>}
      {room && <div className="play-control-group" role="group" aria-label="Room">{room}</div>}
      {world && <div className="play-control-group" role="group" aria-label="World">{world}</div>}
      {device && <div className="play-control-group" role="group" aria-label="This device">{device}</div>}
      {account && <div className="play-control-group" role="group" aria-label="Account">
        {user
          ? <Link className="button" href="/me">{user.name}</Link>
          : <button disabled={restoring} onClick={() => void requireUser().catch(() => {})}>{restoring ? 'Signing in…' : 'Sign in'}</button>}
      </div>}
    </div>
  );
}
