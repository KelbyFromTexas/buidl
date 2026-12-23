import { useEffect, useState } from 'react';
import { api, type Avatar, type Me } from '../api.ts';
import { auth, requireUser } from '../auth.ts';
import { Link } from '../router.tsx';
import { Notice } from '../ui.tsx';
import { Email, Wallets } from '../Wallets.tsx';

const CHOICES: { key: 'color' | 'skin' | 'hair' | 'pants'; label: string; colors: number[] }[] = [
  { key: 'color', label: 'Shirt', colors: [0xff5a6e, 0xffb23e, 0x3ecf8e, 0x4aa8ff, 0xa97bff, 0xff7ac8] },
  { key: 'skin', label: 'Skin', colors: [0xffe0c4, 0xffd2ac, 0xf2b98a, 0xc98a5e, 0x8e5a3c] },
  { key: 'hair', label: 'Hair', colors: [0x2b2233, 0x4a2e22, 0x8a5230, 0xf2b13c, 0xd8562e] },
  { key: 'pants', label: 'Trousers', colors: [0x4a6fc4, 0x3a3a4a, 0x6b4f3a, 0x3f8f5a] },
];
const HATS = ['straw', 'cap', 'bow', 'none'];
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

export function Profile() {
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
      <main className="center">
        <Notice>Sign in to keep a profile, saves and friends.</Notice>
        <button disabled={restoring} onClick={() => void requireUser().catch(() => {})}>Sign in</button>
      </main>
    );
  if (!me) return <main className="center">{error ? <Notice bad>{error}</Notice> : <p className="muted">Opening…</p>}</main>;

  const wear = (change: Avatar) => run(api.setAvatar({ ...me.avatar, ...change }));
  const earned = Object.entries(me.achievements);
  return (
    <main className="profile">
      {error && <Notice bad>{error}</Notice>}
      <h1>{me.name}</h1>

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

      <p><Link href="/tools">Outside tools: let Claude or another program work on your games</Link></p>

      <Email />
      <Wallets />

      <h2>Friends</h2>
      <p>
        Your friend code: <code>{me.id}</code>{' '}
        <button onClick={() => void navigator.clipboard?.writeText(me.id)}>Copy</button>
      </p>
      <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) { run(api.friend(code.trim())); setCode(''); } }}>
        <input aria-label="A friend's code" placeholder="A friend's code" value={code} onChange={(e) => setCode(e.target.value)} />
        <button type="submit">Add</button>
      </form>
      <ul>
        {me.friends.map((f) => (
          <li key={f.id}>
            {f.name} <span className="muted">{f.achievements} achievements</span>{' '}
            <button className="quiet" onClick={() => run(api.friend(f.id, true))}>Remove</button>
          </li>
        ))}
      </ul>

      <h2>Achievements</h2>
      {earned.length === 0 && <p className="muted">None yet.</p>}
      <ul>
        {earned.flatMap(([game, list]) =>
          Object.entries(list).map(([id, a]) => <li key={`${game}/${id}`}>{a.title}</li>),
        )}
      </ul>
    </main>
  );
}
