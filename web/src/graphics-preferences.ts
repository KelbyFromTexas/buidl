// Device-local presentation preference only. Never a game save, network command or draft revision.
import { useEffect, useState } from 'react';
export const GRAPHICS_PREF_KEY = 'pump-engine.graphics-quality';
export const GRAPHICS_QUALITIES = ['auto', 'low', 'balanced', 'high'] as const;
export type GraphicsQuality = typeof GRAPHICS_QUALITIES[number];
export function graphicsQuality(value: unknown): GraphicsQuality {
  return typeof value === 'string' && GRAPHICS_QUALITIES.includes(value as GraphicsQuality) ? value as GraphicsQuality : 'auto';
}
export function readGraphicsQuality(storage: Pick<Storage, 'getItem'>): GraphicsQuality {
  try { return graphicsQuality(storage.getItem(GRAPHICS_PREF_KEY)); } catch { return 'auto'; }
}
export function saveGraphicsQuality(storage: Pick<Storage,'setItem'>, value: unknown): GraphicsQuality {
  const valid = graphicsQuality(value);
  try { storage.setItem(GRAPHICS_PREF_KEY, valid); } catch { /* preference remains in memory */ }
  return valid;
}
export function useGraphicsQuality() {
  const [quality, setQuality] = useState<GraphicsQuality>(() => {
    try { return readGraphicsQuality(window.localStorage); } catch { return 'auto'; }
  });
  useEffect(() => {
    const listener = (event: StorageEvent) => {
      if (event.key === GRAPHICS_PREF_KEY || event.key === null) setQuality(graphicsQuality(event.newValue));
    };
    window.addEventListener('storage', listener);
    return () => window.removeEventListener('storage', listener);
  }, []);
  return [quality, (value: GraphicsQuality) => {
    const valid = graphicsQuality(value);
    setQuality(valid);
    try { saveGraphicsQuality(window.localStorage, valid); } catch { /* privacy mode */ }
  }] as const;
}
