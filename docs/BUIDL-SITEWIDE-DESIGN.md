# BUIDL sitewide visual refresh

This extends the public landing page's visual identity across the existing user-facing application. It is not a rewrite of the game engine or the creation, publishing, authentication or wallet workflows.

## Design system

Use the existing Geist and Space Grotesk fonts, black/charcoal/navy surfaces, turquoise primary actions, gold accents, semantic status colors and control/focus tokens. Page introductions use a concise editorial kicker, clear headline, useful supporting text and existing actions. Workspaces use more compact, functional variants and live state rather than oversized promotional banners. Real images, counts and status are used; illustrative starting-world artwork is not represented as gameplay.

The shared shell uses the home page's navigation treatment on each route and a compact variant in Studio and Play. Browser loading, missing-page and recoverable error views share an intentional state card. Modal and command palette appearance follows the same tokens without changing focus, keyboard or security behavior.

## Route coverage

| Existing route | Treatment |
| --- | --- |
| `/` | Previously redesigned public home, preserved and validated against the new shared shell |
| `/create` | Guided project setup, explicit starting modes, composer and starting-world previews |
| `/games` | Creator project dashboard, project status and filters, grid/list and resume actions |
| `/packs` | Marketplace discovery, asset/add-on contribution and acquisition actions |
| `/docs` | Documentation hierarchy and navigation, readable articles, code and tables |
| `/tools` | Outside tools and access-key management, clear credential and scope boundaries |
| `/dev` | Metrics dashboard and unavailable state; existing server gating unchanged |
| `/me` | Account, character, connections, friends and achievements |
| `/join/:id` | Builder invitation, making the existing permission scope legible |
| `/g/:id` | Full-screen game, one typing line, a tools menu, and existing editing, Genie, inspector and panel surfaces |
| `/p/:id`, `/play/:slug` | Player chrome, game view, controls and existing room/availability states |
| Missing route, route loader, connection/error boundary | Branded, accessible, actionable feedback |

Shared sign-in/wallet dialogs and the command palette are included. Machine-facing API endpoints, raw engine reference/SDK, hidden networking iframe, third-party wallet surfaces and creator-owned game canvas content remain unchanged.

## Invariants

- No new runtime dependencies or remote fonts. Existing API endpoints, data/auth flows, provider budgets and transaction confirmations stay intact.
- Keep the active game iframe and editor mounted; preserve input, hot handoff, version history, undo and playback.
- Desktop and narrow screens use real layout reflow rather than scaling a desktop screenshot; focus and reduced motion are supported.
- Do not add fake game metrics, sample testimonials, fabricated screenshots or automatic account/key/transaction/game writes.

## Verification

```sh
npm run typecheck
npm run build
node --test test/creator-ui.test.ts test/ux-budget.test.ts
GENIE_CHROME_PATH=/path/to/chrome BUIDL_SITEWIDE_ARTIFACT_DIR=/tmp/sitewide node --test test/sitewide-visual-browser.test.ts
GENIE_CHROME_PATH=/path/to/chrome BUIDL_UX_PROFILE=desktop node --test test/ux-browser.test.ts
GENIE_CHROME_PATH=/path/to/chrome BUIDL_UX_PROFILE=phone node --test test/ux-browser.test.ts
```

The sitewide fixture covers application navigation with synthetic account and game data, enabled local-only metrics, and no paid provider, external network, key creation or transaction calls. The UX fixture additionally runs the actual game frames and exercises Studio view controls. Browser viewport simulation is not physical device certification; production still needs pulling and rebuilding the merged release.
