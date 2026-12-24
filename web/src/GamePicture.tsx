import { useEffect, useRef, useState } from 'react';
import { api, type Game } from './api.ts';
import { art, coverUrl } from './GameCards.tsx';
import { Notice } from './ui.tsx';

const WIDTH = 1280, HEIGHT = 720;

/** Fills a 16:9 frame, cutting the edges evenly. Redrawing also leaves behind what a photo says about where it was taken. */
async function frame(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw Error('That file could not be opened as a picture. Use a PNG, JPEG or WebP.'); });
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0c131c'; // behind see-through pictures: a JPEG has no transparency
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const scale = Math.max(WIDTH / image.width, HEIGHT / image.height);
  const w = image.width * scale, h = image.height * scale;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  image.close();
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(Error('Could not prepare that picture'))), 'image/jpeg', 0.9));
}

/** The owner's own picture for the front page, in place of the screenshot taken when the game is published. */
export function GamePicture({ game, disabled, onSaved }: { game: Game; disabled?: boolean; onSaved?(): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(game);
  const [local, setLocal] = useState<string | null>(null); // a draft's picture has no public address yet
  const [busy, setBusy] = useState(false), [result, setResult] = useState(''), [error, setError] = useState('');
  useEffect(() => setNow(game), [game]);
  useEffect(() => () => { if (local) URL.revokeObjectURL(local); }, [local]);
  const blocked = busy || disabled;
  const change = async (work: () => Promise<Game>, said: string) => {
    setBusy(true); setResult(''); setError('');
    try { setNow(await work()); setResult(said); onSaved?.(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not change the picture'); }
    finally { setBusy(false); }
  };
  const choose = (file: File) => change(async () => {
    const picture = await frame(file);
    const saved = await api.setPicture(game.id, picture);
    setLocal(URL.createObjectURL(picture));
    return saved;
  }, game.live === null ? 'Picture saved. It appears when you publish.' : 'Picture saved. It is on the front page now.');
  const shown = local ?? coverUrl(now);
  return (
    <section className="creator-metadata game-picture" aria-label="Front page picture">
      <h3>Front page picture</h3>
      <p className="muted">{now.picture ? 'Your own picture is used. Publishing again keeps it.' : 'A screenshot is taken each time you publish. Upload your own to use that instead.'} It is cut to a wide 16:9 shape.</p>
      <div className="art" style={art(game.id)}>{shown && <img src={shown} alt="Current front page picture" />}</div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Choose a front page picture" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = ''; // so the same file can be chosen again
        if (file) void choose(file);
      }} />
      <div className="project-actions">
        <button type="button" className="primary" disabled={blocked} onClick={() => input.current?.click()}>{busy ? 'Saving…' : now.picture ? 'Change picture' : 'Upload picture'}</button>
        {now.picture && <button type="button" disabled={blocked} onClick={() => void change(async () => { const saved = await api.removePicture(game.id); setLocal(null); return saved; }, 'Back to the automatic picture.')}>Use automatic picture</button>}
      </div>
      {result && <p role="status">{result}</p>}{error && <Notice bad>{error}</Notice>}
    </section>
  );
}
