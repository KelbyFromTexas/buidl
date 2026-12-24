import { useEffect, useState } from 'react';
import { socialRequest } from '../api.ts';
import { auth } from '../auth.ts';
import { Link } from '../router.tsx';
import type { CreatorProject, ProfileTeamsPayload } from '../../../sdk/profile-teams.ts';
import './profile-teams.css';

const visibilityLabel: Record<CreatorProject['visibility'], string> = {
  draft: 'Private draft', unlisted: 'Unlisted', published: 'Public game',
};
const roleLabel: Record<CreatorProject['role'], string> = { owner: 'Owner', builder: 'Builder' };

type Load = {
  key: string;
  data?: ProfileTeamsPayload;
  error?: string;
};

/** Creator roles are not social parties. Only the authenticated subject sees
 * Studio links and their private projects. Parent controls public opt-in.
 * Re-key the result on identity/session change before displaying it. */
export function ProfileTeams({ id, editable }: { id: string; editable: boolean }) {
  const { user, session, restoring } = auth.use();
  const own = editable && user?.id === id;
  const key = JSON.stringify([id, editable, user?.id ?? null, session, restoring]);
  const [loaded, setLoaded] = useState<Load | null>(null);
  useEffect(() => {
    if (restoring || (editable && !own)) return;
    let current = true;
    const route = own ? 'profiles/me/teams' : 'profiles/player/teams?code=' + encodeURIComponent(id);
    socialRequest<ProfileTeamsPayload>(route).then(data => {
      if (current) setLoaded({ key, data });
    }, () => {
      // Don't display server error data from a previous identity or an entity
      // the current session can no longer access.
      if (current) setLoaded({ key, error: 'Creator roles are unavailable right now.' });
    });
    return () => { current = false; };
  }, [id, own, key, restoring, editable]);
  if (editable && !own && !restoring) return null;
  const state = loaded?.key === key ? loaded : null;
  return <ProfileTeamsPanel own={own} data={state?.data} error={state?.error}/>;
}

/** Presentational component kept independent of authentication and I/O. */
export function ProfileTeamsPanel({own,data,error}: {own:boolean;data?:ProfileTeamsPayload;error?:string}) {
  return <section className="pv2-teams" aria-label="Creator teams">
    <header className="pv2-teams-header">
      <div>
        <p className="pv2-teams-eyebrow">Creator collaboration</p>
        <h2>Creator teams</h2>
      </div>
      {own && <Link href="/games" className="pv2-teams-action">Your projects →</Link>}
    </header>
    <p className="pv2-teams-note">
      {own
        ? 'Projects you own or actively build. Private projects are not shown on your public profile; these roles are separate from multiplayer parties.'
        : 'Current owner and builder roles on public games. These are creator memberships, not multiplayer parties.'}
    </p>
    {error ? <p className="pv2-teams-empty" role="alert">{error}</p>
      : !data ? <p className="pv2-teams-empty" role="status">Loading creator roles…</p>
      : <>
        <dl className="pv2-teams-counts">
          <div><dt>Projects</dt><dd>{data.total}</dd></div>
          <div><dt>Owned projects</dt><dd>{data.owned}</dd></div>
          <div><dt>Builder projects</dt><dd>{data.building}</dd></div>
        </dl>
        {data.projects.length ? <ul className="pv2-teams-list">
          {data.projects.map(project => <li key={project.id}>
            <div className="pv2-teams-project">
              <strong>{project.title}</strong>
              <span className="pv2-teams-status">{visibilityLabel[project.visibility]}</span>
            </div>
            <span className="pv2-teams-role">{roleLabel[project.role]}</span>
            <Link href={(own ? '/g/' : '/p/') + encodeURIComponent(project.id)}
              className="pv2-teams-action" aria-label={(own ? 'Open Studio for ' : 'Play ') + project.title}>
              {own ? 'Studio →' : 'Play →'}
            </Link>
          </li>)}
        </ul> : <p className="pv2-teams-empty">{own ? 'No creator projects yet.' : 'No public creator roles to show.'}</p>}
        {data.truncated && <p className="pv2-teams-note">Showing the latest {data.projects.length} of {data.total} projects.</p>}
      </>}
  </section>;
}
