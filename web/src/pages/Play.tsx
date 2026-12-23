import { useEffect, useRef, useState } from 'react';
import { api, type Game } from '../api.ts';
import { auth, Cancelled, playerFor, requireUser, type Config } from '../auth.ts';
import { GameFrame } from '../GameFrame.tsx';
import { Link, navigate } from '../router.tsx';
import { Notice, ShareLink } from '../ui.tsx';
import { WishBoard } from '../WishBoard.tsx';

export function Play({ config, id }: { config: Config; id: string }) {
  const { user, restoring } = auth.use();
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState('');
  const [players, setPlayers] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [broken, setBroken] = useState(false);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (restoring) return;
    api.game(id).then(
      (g) => {
        setGame(g);
        document.title = `${g.title} · Genie`;
      },
      (e) => setError(e.message),
    );
  }, [id, restoring]);

  const remix = async () => {
    try {
      await requireUser();
      navigate(`/g/${(await api.remix(id)).id}`);
    } catch (e) {
      if (!(e instanceof Cancelled)) setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!game) return <main className="center">{error ? <Notice bad>{error}</Notice> : <p className="muted">Opening…</p>}</main>;
  const owner = user?.id === game.ownerId;
  return (
    <main className="play" ref={stage}>
      <div className="bar">
        <strong>{game.title}</strong>
        {players > 0 && <span className="muted">{players} here</span>}
        <span className="spacer" />
        {owner && <Link className="button" href={`/g/${id}`}>Edit</Link>}
        <button onClick={remix}>Remix</button>
        <button aria-expanded={drawer} onClick={() => setDrawer((d) => !d)}>
          Wishes
        </button>
        {document.fullscreenEnabled && (
          <button
            onClick={() => (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen())}
          >
            Full screen
          </button>
        )}
      </div>
      {error && <Notice bad>{error}</Notice>}
      {broken && <Notice bad>Something in this game broke. Its owner can ask the genie to fix it.</Notice>}
      <div className="stage">
        {game.live === null ? (
          <Notice>This game has not been published yet.</Notice>
        ) : (
          // Keyed by player so signing in rejoins under the new name.
          <GameFrame
            key={playerFor(user).id}
            gameOrigin={config.gameOrigin}
            gameId={id}
            version="live"
            player={playerFor(user)}
            onPlayers={setPlayers}
            onError={() => setBroken(true)}
          />
        )}
        {drawer && (
          <aside className="drawer">
            <ShareLink path={`/p/${id}`} />
            <WishBoard gameId={id} />
          </aside>
        )}
      </div>
    </main>
  );
}
