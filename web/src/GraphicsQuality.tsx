import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { graphicsQuality, type GraphicsQuality } from './graphics-preferences.ts';
import { LOOK_MAX, LOOK_MIN, setPlayerSettings, usePlayerSettings } from './player-settings.ts';
import './graphics-quality.css';

/** A local quality choice, intentionally separate from the game's revision and save data. */
export function GraphicsQualitySelect({quality,onChange}:{quality:GraphicsQuality;onChange(value:GraphicsQuality):void}) {
  return <span className="graphics-quality-wrap">
    <label className="graphics-quality-control" title="Visual quality on this device. Does not restart your game or change gameplay.">
      <span>Graphics</span>
      <select aria-label="Graphics quality" value={quality} onChange={e=>onChange(graphicsQuality(e.target.value))}>
        <option value="auto">Auto</option>
        <option value="low">Performance</option>
        <option value="balanced">Balanced</option>
        <option value="high">High</option>
      </select>
    </label>
    <SoundAndControls />
  </span>;
}

/** Beside the button where there is room, else above it, and always inside the window. */
function place(button: HTMLElement): CSSProperties {
  const at = button.getBoundingClientRect();
  const wide = document.documentElement.clientWidth, high = window.innerHeight;
  const width = Math.min(280, wide - 16);
  const left = Math.max(8, Math.min(wide - width - 8, at.right - width));
  const below = high - at.bottom - 14, above = at.top - 14;
  if (Math.max(below, above) < 230) return { left, width, top: 8, maxHeight: high - 16 };
  return below >= 230 || below >= above
    ? { left, width, top: at.bottom + 6, maxHeight: below }
    : { left, width, bottom: high - at.top + 6, maxHeight: above };
}

/** Sound and look speed for every game on this device. The panel stays inside this component, so full screen shows it too. */
function SoundAndControls() {
  const { sound, muted, look } = usePlayerSettings();
  const id = useId();
  const native = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [where, setWhere] = useState<CSSProperties>({});
  const shut = () => {
    if (native) panel.current?.hidePopover();
    else setOpen(false);
  };
  const close = () => { shut(); button.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    const move = () => setWhere(place(button.current!));
    // A click in the game never reaches this page; focus going to its frame is how it shows. The game keeps the focus.
    const away = () => { if (document.activeElement?.tagName === 'IFRAME') shut(); };
    const outside = (e: PointerEvent) => { if (!native && !button.current!.parentElement!.contains(e.target as Node)) close(); };
    move();
    window.addEventListener('resize', move);
    window.addEventListener('scroll', move, true);
    window.addEventListener('blur', away);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('resize', move);
      window.removeEventListener('scroll', move, true);
      window.removeEventListener('blur', away);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);

  // Escape closes this alone, not also the menu or sheet around it.
  const escape = (e: KeyboardEvent) => {
    // (asked of the panel itself: React hears of a native opening a moment late)
    if (e.key !== 'Escape' || !(native ? panel.current?.matches(':popover-open') : open)) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const quiet = muted || sound === 0;
  const speed = `${Number(look.toFixed(2))}×`;
  return <span className="player-settings" onKeyDown={escape}>
    <button ref={button} type="button" className="player-settings-button" aria-label="Sound and controls" title="Sound and controls" aria-expanded={open} aria-controls={id}
      popoverTarget={native ? id : undefined} onClick={native ? undefined : () => { if (!open) setWhere(place(button.current!)); setOpen(!open); }}>
      <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9h4l5-4v14l-5-4H4z" />
        <path data-muted={quiet || undefined} d={quiet ? 'm16 9 5 6m0-6-5 6' : 'M16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12'} />
      </svg>
    </button>
    <div ref={panel} id={id} role="dialog" aria-label="Sound and controls" tabIndex={-1} className={`player-settings-panel${native ? '' : ' is-plain'}`}
      popover={native ? 'auto' : undefined} hidden={!native && !open} style={where}
      onBeforeToggle={e => { if (e.newState === 'open') setWhere(place(button.current!)); }}
      onToggle={e => {
        const shown = e.newState === 'open';
        setOpen(shown);
        // Closed by a click on nothing: focus comes back. A click on another control keeps it there.
        if (!shown && (document.activeElement === document.body || panel.current?.contains(document.activeElement))) button.current?.focus({ preventScroll: true });
      }}>
      <label className="player-settings-row">
        <span>Sound</span><output>{muted ? 'Muted' : `${Math.round(sound * 100)}%`}</output>
        <input type="range" aria-label="Sound" min={0} max={100} step={1} value={Math.round(sound * 100)} aria-valuetext={`${Math.round(sound * 100)}%`}
          onChange={e => setPlayerSettings({ sound: Number(e.target.value) / 100, muted: false })} />
      </label>
      <label className="player-settings-mute">
        <span>Mute</span>
        <input type="checkbox" role="switch" checked={muted} onChange={e => setPlayerSettings({ muted: e.target.checked })} />
      </label>
      <label className="player-settings-row">
        <span>Look speed</span><output>{speed}</output>
        <input type="range" aria-label="Look speed" min={LOOK_MIN} max={LOOK_MAX} step={0.05} value={look} aria-valuetext={speed}
          onChange={e => setPlayerSettings({ look: Number(e.target.value) })} />
      </label>
      <button type="button" className="player-settings-reset" aria-label="Reset look speed" onClick={() => setPlayerSettings({ look: 1 })}>Reset</button>
    </div>
  </span>;
}
