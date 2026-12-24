// What every panel of the studio shares: the model, what is picked, and one job at a time with its progress shown.
import { createContext, useContext, type ReactNode } from 'react';
import type { Asset, Game, Library } from '../api.ts';
import type { Clip, Doc, Mat, Node, Stats, Store } from './doc.ts';
import type { Fault } from './motion.ts';
import type { Say } from './work.ts';
import type { Look, Selection, Viewport } from './viewport.ts';
import type { Card } from './running.ts';

export type Tab = 'create' | 'concept' | 'shape' | 'paint' | 'rig' | 'animate' | 'behave';
export type Mode = 'object' | 'face' | 'edge' | 'vertex';
export type Tool = 'translate' | 'rotate' | 'scale' | 'none';
export type Brush = { what: 'weight'; how: 'add' | 'take' | 'even' } | { what: 'color'; color: string } | null;
export type Studio = {
  store: Store; doc: Doc; view: Viewport | null; origin: string; lib: Library | null; games: Game[]; game: string; setGame(id: string): void;
  sel: Selection; select(s: Partial<Selection>): void; mode: Mode; setMode(m: Mode): void; tool: Tool; setTool(t: Tool): void; soft: number; setSoft(v: number): void;
  joint: string | null; setJoint(j: string | null): void; clip: Clip | null; setClip(id: string | null): void; time: number; seek(t: number): void; playing: boolean; setPlaying(on: boolean): void;
  brush: Brush; setBrush(b: Brush): void; radius: number; setRadius(v: number): void; strength: number; setStrength(v: number): void; look: Look; setLook(l: Look): void; ik: boolean; setIk(on: boolean): void;
  busy: string; run(name: string, work: (say: Say, stopped: () => boolean) => Promise<void | string>): void; tell(note: string, bad?: boolean): void; reload(): Promise<Library | null>; sheet: Sheet; setSheet(f: (s: Sheet) => Sheet): void; tab: Tab; setTab(t: Tab): void;
  /** Jobs from before the page was loaded, and why that keeps the make buttons off. */
  returned: { cards: Card[]; dismiss(id: string): void }; making: string;
  /** Puts a model in the studio in place of the one there. Undo brings the old one back. */
  open(d: Doc): void; /** how: see Store.set. */
  setNode(id: string, change: Partial<Node>, how?: boolean | string): Promise<void>; setMat(id: string, change: Partial<Mat>, how?: boolean | string): void; faults: Fault[] | null; setFaults(f: Fault[] | null): void; stats: Stats; trial(): void;
};
export type SheetView = { asset: string; approved: boolean };
export type Sheet = { prompt: string; views: Record<string, SheetView>; refs: string[]; quality: string };
export const Ctx = createContext<Studio>(null!);
export const useForge = () => useContext(Ctx);

export function Slide({ label, value, min, max, step = 0.01, onChange, unit = '' }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange(v: number): void }) {
  return <label className="forge-slide"><span>{label}</span><input type="range" aria-label={label || undefined} min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} /><output>{+value.toFixed(step < 0.01 ? 3 : step < 1 ? 2 : 0)}{unit}</output></label>;
}
export function Num({ label, value, step = 0.01, onChange }: { label: string; value: number; step?: number; onChange(v: number): void }) {
  return <label className="forge-num"><span>{label}</span><input key={value} type="number" step={step} defaultValue={+value.toFixed(4)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={(e) => { const v = +e.target.value; if (Number.isFinite(v) && e.target.value !== '' && Math.abs(v - value) > 1e-6) onChange(v); }} /></label>;
}
export function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange(v: T): void }) {
  return <label className="forge-pick"><span>{label}</span><select value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
}
export function Tick({ label, on, onChange }: { label: string; on: boolean; onChange(v: boolean): void }) { return <label className="forge-tick"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>; }
export function Box({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) { return <details className="forge-box" open={open}><summary>{title}</summary><div>{children}</div></details>; }
export function Faults({ list, none, onPick }: { list: Fault[] | null; none: string; onPick?(f: Fault): void }) {
  if (!list) return null; if (!list.length) return <p className="forge-good" role="status">{none}</p>;
  return <ul className="forge-faults">{list.slice(0, 14).map((f, i) => <li key={i}><button className="quiet" onClick={() => onPick?.(f)}><strong>{f.where}</strong> {f.what}{f.at !== undefined && <small> at {f.at.toFixed(2)} s</small>}</button></li>)}</ul>;
}
export const pictures = (lib: Library | null): Asset[] => (lib?.assets ?? []).filter((a) => a.kind === 'picture');
export const cents = (v: number) => (v <= 0 ? 'free' : v < 0.995 ? `about ${Math.max(1, Math.round(v * 100))}¢` : `about $${v.toFixed(2)}`);
