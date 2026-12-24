# Complete-game visual acceptance

New games launched from the tracked Create flow or explicitly requested as complete new games use **both** the objective playtest gate and the trusted browser screenshot gate. A failed build does not replace the previous game. Ordinary targeted mechanics, UI, settings, and bug-fix wishes preserve the existing art direction and do not incur the extra two-capture visual gate.

- The existing bounded, declarative `export const playtest` must provide `start`, `progress`, `finish`, and `retry` in that order. Start can be passive. The other three use real input, with meaningful observable state/position/HUD assertions. This checks a genuine playable first encounter rather than certifying an entire large campaign.
- The browser tester captures real PNGs at opening and at the actual passed progress assertion, before the finish/retry. Requested curated assets must finish loading in a rendered frame; pinned content is hash-checked in the isolated renderer, as it is in production.
- The server records a SHA-256 digest, dimensions, bounded luminance and tile occupancy for each image. A blank/near-uniform playable area in either image blocks acceptance. An unavailable capture is **unverified**, not a pass. These measurements do not determine artistic quality, originality, accessibility, performance, or complete content.
- API model review receives the real screenshots; the CLI's optional bounded polishing look uses the progress screenshot. The Genie receives consistent, genre-appropriate artistic guidance and the small trusted curated inventory with exact IDs, not fabricated asset IDs.
- One bounded visual repair is available; the exact repaired candidate is retested. Ordinary gameplay/source repair loops remain capped. Identical failed candidates do not consume redundant render work; transient timeout or unverified evidence allows one additional same-source validation. A failed compact/extended profile remains required across a fallback model within the same wish.
- A timeout means validation was not observed within budget. It can indicate heavy code or a busy renderer host, but is **not** by itself proof of an infinite loop. A timeout never authorizes an untested game.

## Playable benchmark: Below Signal

On Create, choose the **Below Signal — Underground Facility** starter. The first-person scenario uses an original modular facility, sourced CC0 curated GLBs and PBR concrete maps, motivated fixture lighting, deterministic collision and same-identity adaptive graphics.

1. Press E (or tap the contextual prompt) near the emergency console.
2. Walk forward across the marked airlock to pass inspection.
3. Explore the additional rooms or press R (touch retry button also appears) to restart.
4. The host validates objective interactions and crossing distance. A renderer tier does not affect the objective or collision.

Verification:
```sh
node --test test/underground-facility.test.ts test/visual-review.test.ts test/genie-candidate-quality.test.ts
GENIE_CHROME_PATH=/path/to/chromium PUMP_FACILITY_SCREENSHOTS=/tmp/below-signal \
  node --test test/underground-facility-browser.test.ts
```

The browser test runs the existing sandbox and real input pipeline, captures opening/progress screenshots, and checks all four gameplay stages. Small software-rendered viewport measurements do not certify physical mobile/desktop performance; inspect the actual shots and separately test on target hardware before making a hardware claim.
