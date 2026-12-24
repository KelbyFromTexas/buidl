import { useEffect, useState } from 'react';
import { api, type Avatar, type Me } from '../api.ts';
import { auth, requireUser } from '../auth.ts';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { Email, Wallets } from '../Wallets.tsx';
import { Cubes } from '../Cubes.tsx';
import '../sitewide-account.css';

const CHOICES: { key: 'color' | 'skin' | 'hair' | 'pants'; label: string; colors: number[] }[] = [
  { key: 'color', label: 'Shirt', colors: [0xff5a6e, 0xffb23e, 0x3ecf8e, 0x4aa8ff, 0xa97bff, 0xff7ac8] },
  { key: 'skin', label: 'Skin', colors: [0xffe0c4, 0xffd2ac, 0xf2b98a, 0xc98a5e, 0x8e5a3c] },
  { key: 'hair', label: 'Hair', colors: [0x2b2233, 0x4a2e22, 0x8a5230, 0xf2b13c, 0xd8562e] },
  { key: 'pants', label: 'Trousers', colors: [0x4a6fc4, 0x3a3a4a, 0x6b4f3a, 0x3f8f5a] },
];
const HATS = ['straw', 'cap', 'bow', 'none'];
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

export function Profile({ emailEnabled }: { emailEnabled: boolean }) {
  const { user, restoring } = auth.use();
  const [me, setMe] = useState<Me | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const run = (p: Promise<Me>) => {
    setError('');
    p.then(setMe, fail);
  };

  useEffect(() => {
    document.title = 'Your profile · BUIDL';
    if (user) run(api.me());
    else setMe(null);
  }, [user?.id]);

  if (!user)
    return (
      <main className="center account-entry">
        <section className="account-entry-card">
          <div className="account-entry-mark"><Cubes size={64} /></div>
          <p className="account-kicker">Your account</p>
          <h1>Make it yours.</h1>
          <Notice>Sign in to keep a profile, saves and friends.</Notice>
          <button className="primary" disabled={restoring} onClick={() => void requireUser().catch(() => {})}>Sign in</button>
        </section>
      </main>
    );
  if (!me) return <main className="center account-entry"><section className="account-entry-card"><div className="account-entry-mark"><Cubes size={56} /></div><p className="account-kicker">Your account</p><h1>Profile</h1>{error ? <Notice bad>{error}</Notice> : <p className="muted" role="status">Opening…</p>}</section></main>;

  const wear = (change: Avatar) => run(api.setAvatar({ ...me.avatar, ...change }));
  const earned = Object.entries(me.achievements);
  const achievementCount = earned.reduce((total, [, list]) => total + Object.keys(list).length, 0);
  return (
    <main className="profile account-profile">
      <section className="account-profile-hero" aria-label="Profile overview">
        <div className="account-profile-intro">
          <div className="account-profile-mark" aria-hidden="true"><Cubes size={66} /></div>
          <div>
            <p className="account-kicker">Your profile</p>
            <h1>{me.name}</h1>
            <p className="account-profile-description">Customize your character, connect your account and keep track of the people and worlds you play with.</p><Link href="/players" className="button">Social profile &amp; privacy →</Link>
          </div>
        </div>
        <dl className="account-profile-stats">
          <div><dt>Friends</dt><dd>{me.friends.length}</dd></div>
          <div><dt>Achievements</dt><dd>{achievementCount}</dd></div>
        </dl>
      </section>
      {error && <Notice bad>{error}</Notice>}
      <div className="account-profile-grid">
      <section className="account-card account-character">
      <p className="account-kicker">01 / Personalize</p>
      <h2>Your character</h2>
      <p className="muted">Anything you have not picked stays as he was drawn. Changes show the next time you join a game.</p>
      {CHOICES.map(({ key, label, colors }) => (
        <div className="swatches" key={key}>
          <span>{label}</span>
          {colors.map((c) => (
            <button key={c} aria-label={`${label} ${hex(c)}`} aria-pressed={me.avatar[key] === c}
              style={{ background: hex(c) }} onClick={() => wear({ [key]: c })} />
          ))}
        </div>
      ))}
      <div className="swatches">
        <span>Hat</span>
        {HATS.map((hat) => (
          <button key={hat} className="word" aria-pressed={me.avatar.hat === hat} onClick={() => wear({ hat })}>{hat}</button>
        ))}
      </div>

      <p className="muted">
        <small>
          Character: <a href="https://sketchfab.com/3d-models/anime-male-character-psx-style-2481e2e3fb094b4183bdd87fd00a9cba" target="_blank" rel="noreferrer">Anime male character - PSX style</a> by xym-biomech.{' '}
          The genie: <a href="https://sketchfab.com/3d-models/dancing-genie-4a782e717e924f1eaf5be4fba1c0ab7a" target="_blank" rel="noreferrer">Dancing Genie</a> by pierson3972.{' '}
          Both <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, adapted for this engine.
        </small>
      </p>

      </section>
      <section className="account-card account-access" aria-label="Account access">
        <p className="account-kicker">02 / Account access</p>
        {emailEnabled && <div className="account-subsection"><Email /></div>}
        <div className="account-subsection"><Wallets /></div>
      </section>
      <section className="account-card account-friends">
      <p className="account-kicker">03 / Connections</p>
      <h2>Friends</h2>
      <p className="muted">Share your friend code or add a friend with theirs.</p>
      <div className="account-friend-code">
        <div>Your friend code: <code>{me.id}</code></div>
        <button onClick={() => void navigator.clipboard?.writeText(me.id)}>Copy</button>
      </div>
      <form className="account-friend-form" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { run(api.friend(code.trim())); setCode(''); } }}>
        <input aria-label="A friend's code" placeholder="A friend's code" value={code} onChange={(e) => setCode(e.target.value)} />
        <button type="submit">Add</button>
      </form>
      {me.friends.length === 0 && <p className="account-empty">No friends yet. Add someone with their friend code.</p>}
      <ul className="account-list">
        {me.friends.map((f) => (
          <li key={f.id}>
            <div><strong>{f.name}</strong><span className="muted">{f.achievements} achievements</span></div>
            <button className="quiet" onClick={() => run(api.friend(f.id, true))}>Remove</button>
          </li>
        ))}
      </ul>
      </section>
      <section className="account-card account-achievements">
      <p className="account-kicker">04 / Progress</p>
      <h2>Achievements</h2>
      {achievementCount === 0 && <p className="account-empty">None yet.</p>}
      <ul className="account-awards">
        {earned.flatMap(([game, list]) =>
          Object.entries(list).map(([id, a]) => <li key={`${game}/${id}`}><span aria-hidden="true">◇</span>{a.title}</li>),
        )}
      </ul>
      </section>
      <section className="account-card account-tools">
        <div><p className="account-kicker">05 / Extend your workflow</p><h2>Outside tools</h2><p className="muted">Work with your games using the tools you already use.</p></div>
        <Link className="button" href="/tools">Outside tools: let Claude or another program work on your games</Link>
      </section>
      </div>
    </main>
  );
}
