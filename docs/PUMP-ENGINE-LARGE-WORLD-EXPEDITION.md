# Far Meridian: large-world gameplay benchmark

In Create, select **Far Meridian — Large World Expedition**. The game requests the 1,000-square-mile maximum; the terrain reports its slightly smaller grid-snapped realized area on the HUD. It is an original procedural high-country survey route, not a claim that the complete area was handcrafted or physically playtested.

- **WASD / touch stick**: walk on seeded analytic terrain with local collision.
- **F / Travel button**: travel to the next survey waypoint. The game checks actual arrival inside the objective radius and at the seeded terrain height before incrementing the survey.
- **M / Map button**: show/hide the overview map and route dots.
- **R / Retry button**: restart when the two-stop survey is complete.
- Progress uses a versioned compact per-player save; it is not a trusted server economy.

| Route waypoint | Absolute x (m) | Absolute z (m) |
|---|---:|---:|
| Meridian Camp | 0 | 0 |
| Highland Relay | -8,400 | -6,200 |
| Border Ridge | 24,600 | -24,600 |

The first leg is about 10.44 km and the second 37.78 km. The last station lies within approximately one kilometre of each corresponding world border. The game uses the same global coordinates and terrain data for arrivals, collision, maps and regional scenery. Only nearby chunks/props stream. Survey stations use stable authored IDs, bounded regional scatter of rocks/trees, and existing reviewed curated props. No paid services or external requests are required.

## Verification

```sh
node --test test/large-world-guidance.test.ts test/expedition-world.test.ts
GENIE_CHROME_PATH=/path/to/chromium PUMP_EXPEDITION_SCREENSHOTS=/tmp/expedition \
  node --test test/expedition-world-browser.test.ts
```

The browser test uses the actual game sandbox and keyboard inputs, verifies all four start/progress/finish/retry stages and opening/progress PNG evidence. The headless test checks both travel distances, safe destination heights, movement, world bounds, retry and save restoration. Software rendering is not mobile/desktop performance certification, and these checks do not certify gameplay or art quality across the entire geographic area.
