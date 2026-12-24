import { graphicsQuality, type GraphicsQuality } from './graphics-preferences.ts';
import './graphics-quality.css';

/** A local quality choice, intentionally separate from the game's revision and save data. */
export function GraphicsQualitySelect({quality,onChange}:{quality:GraphicsQuality;onChange(value:GraphicsQuality):void}) {
  return <label className="graphics-quality-control" title="Visual quality on this device. Does not restart your game or change gameplay.">
    <span>Graphics</span>
    <select aria-label="Graphics quality" value={quality} onChange={e=>onChange(graphicsQuality(e.target.value))}>
      <option value="auto">Auto</option>
      <option value="low">Performance</option>
      <option value="balanced">Balanced</option>
      <option value="high">High</option>
    </select>
  </label>;
}
