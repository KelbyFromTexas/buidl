import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditLink } from './GameFrame.tsx';
import type { GraphicsQuality } from './graphics-preferences.ts';
import { parseFrameMessage, type SceneInfo } from './protocol.ts';

/** A disposable, revision-pinned authoring renderer. It cannot join the room
 * or access its player identity, saved progress, wallet or achievement keeper. */
export function AuthoringFrame({ src, link, graphicsQuality = 'auto' }: { src: string; link: EditLink; graphicsQuality?: GraphicsQuality }) {
  const latestQuality = useRef(graphicsQuality); latestQuality.current = graphicsQuality;
  const [pinned] = useState(src);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<{ why: 'error' | 'slow' | 'left'; message?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  useLayoutEffect(() => {
    let initialized = false, prepared = false, sceneReady = false, closed = false;
    let pendingScene: SceneInfo | undefined;
    loads.current = 0;
    setReady(false); setFailed(null);
    const post = (m: object) => frame.current?.contentWindow?.postMessage({ genie: 1, ...m }, '*');
    const send = (m: Record<string, unknown>) => {
      if (sceneReady && !closed) post({ type: 'edit', ...m });
    };
    link.send = send;
    const giveUp = (why: 'error' | 'slow', message?: string) => { if (!closed) setFailed((was) => was ?? { why, message }); };
    let timer = window.setTimeout(() => giveUp('slow'), 20000);
    // A game's error need not stop the editor: the studio is told, and a scene that still comes wins.
    const told = new Set<string>();
    let firstError: string | undefined;
    const gameError = (message: string, stack: string) => {
      message = message.slice(0, 500);
      if (!sceneReady && firstError === undefined) {
        firstError = message; clearTimeout(timer);
        timer = window.setTimeout(() => giveUp('error', message), 5000);
      }
      if (told.has(message) || told.size >= 3) return;
      told.add(message);
      window.dispatchEvent(new CustomEvent('buidl:editor-error', { detail: { message, stack } }));
    };
    const showScene = (data: SceneInfo) => {
      sceneReady = true; clearTimeout(timer); setReady(true);
      link.onScene(data);
    };
    const listener = (event: MessageEvent) => {
      if (closed || event.source !== frame.current?.contentWindow) return;
      const m = parseFrameMessage(event.data);
      if (!m) return;
      if (m.type === 'ready' && !initialized) {
        initialized = true;
        post({ type: 'init', player: { id: 'studio-preview', name: 'Editor' }, save: null, editorOnly: true, graphicsQuality: latestQuality.current });
      } else if (initialized && m.type === 'prepared') {
        prepared = true;
        if (pendingScene) { const first = pendingScene; pendingScene = undefined; showScene(first); }
      } else if (initialized && m.type === 'scene') {
        if (prepared) showScene(m.data);
        else pendingScene = m.data;
      } else if (sceneReady && m.type === 'layout') link.onLayout(m.layout);
      else if (sceneReady && m.type === 'undo') link.onUndo(m.redo);
      else if (m.type === 'error') gameError(m.message, m.stack);
      // Explicit allowlist: ignore forged networking, wallet, awards and saves
      // even if the game's script bypasses the engine's own message guards.
    };
    window.addEventListener('message', listener);
    return () => {
      closed = true; clearTimeout(timer);
      window.removeEventListener('message', listener);
      if (link.send === send) link.send = undefined;
    };
  }, [link, attempt]);
  useEffect(() => { frame.current?.contentWindow?.postMessage({genie:1,type:'graphics-quality',quality:graphicsQuality},'*'); }, [graphicsQuality]);
  return <>
    {!failed && <iframe key={attempt} ref={frame} src={pinned} data-game-frame="editor" title="World editor"
      sandbox="allow-scripts" referrerPolicy="no-referrer" tabIndex={0}
      style={{ zIndex: 4, opacity: 1, pointerEvents: 'auto' }}
      onLoad={() => { if (++loads.current > 1) setFailed({ why: 'left' }); }} />}
    {!ready && !failed && <div className="frame-note solid" style={{ zIndex: 5 }}>Opening the world editor…</div>}
    {failed && <div className="frame-note solid editor-failed" role="alert" style={{ zIndex: 5 }}>
      {failed.why === 'left' ? <p>Editor preview failed: The world editor attempted to leave its sandbox.</p>
        : failed.why === 'slow' ? <p>The world editor did not open.</p>
        : <><p>Your game has an error that stops it from starting. Fix that first, then you can edit the world.</p><small>{failed.message}</small></>}
      <button onClick={() => setAttempt(n => n + 1)}>{failed.why === 'left' ? 'Retry editor' : 'Try again'}</button>
    </div>}
  </>;
}
