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
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  useLayoutEffect(() => {
    let initialized = false, prepared = false, sceneReady = false, closed = false;
    let pendingScene: SceneInfo | undefined;
    loads.current = 0;
    setReady(false); setError('');
    const post = (m: object) => frame.current?.contentWindow?.postMessage({ genie: 1, ...m }, '*');
    const send = (m: Record<string, unknown>) => { if (sceneReady && !closed) post({ type: 'edit', ...m }); };
    link.send = send;
    const timer = window.setTimeout(() => { if (!closed) setError('The world editor has not loaded.'); }, 20000);
    const showScene = (data: SceneInfo) => {
      sceneReady = true; clearTimeout(timer); setReady(true); link.onScene(data);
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
      else if (m.type === 'error') { clearTimeout(timer); setError(m.message); }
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
    {!error && <iframe key={attempt} ref={frame} src={pinned} data-game-frame="editor" title="World editor"
      sandbox="allow-scripts" referrerPolicy="no-referrer" tabIndex={0}
      style={{ zIndex: 4, opacity: 1, pointerEvents: 'auto' }}
      onLoad={() => { if (++loads.current > 1) setError('The world editor attempted to leave its sandbox.'); }} />}
    {!ready && !error && <div className="frame-note solid" style={{ zIndex: 5 }}>Opening isolated world editor…</div>}
    {!!error && <div className="frame-note solid" role="alert" style={{ zIndex: 5 }}>
      <p>Editor preview failed: {error}</p><button onClick={() => setAttempt(n => n + 1)}>Retry editor</button>
    </div>}
  </>;
}
