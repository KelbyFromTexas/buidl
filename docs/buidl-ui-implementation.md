# BUIDL creator workspace upgrade

This implementation is based on upstream master `10fb5ff12c7d58e79fe951fdf94d5846e9a84e20` (the previously merged seamless draft handoff). It adds a game-centric creator workspace without replacing the existing engine, authentication, ledger, marketplace, room server or publish pipeline. No new runtime npm dependencies. Run Node 24+, `npm ci`, `npm run typecheck`, `npm run build`, then `npm run dev` against a **disposable test data directory**. For browser tests use a real Chrome-compatible browser (`GENIE_CHROME_PATH`). Never copy fixture data over a production data directory.

## What changed (30-point implementation map)

| # | Delivery | Scope / boundary |
|---:|---|---|
| 1 | Creator navigation, project breadcrumbs, contextual palette | Preserves existing routes and permissions. |
| 2 | Owned/shared project dashboard, explicit draft/live changes, recent projects, saved filters | Recent-open metadata is browser/account scoped. |
| 3 | Genie, tested template and blank-manual launch options | Unsent prompt retained locally; no automatic paid model work. |
| 4 | Optional dismissible quick-start guide | Progress based on preview acknowledgement, actual saved revision and passing test receipt. |
| 5 | Owner-declared genre/mode/style metadata, linked/narrowable public filters | Existing games remain unclassified until owner specifies; listing filters run server-side. |
| 6 | Separate revision-pinned authoring renderer; original live room retained | Saves trigger the existing hot-handoff transaction; no additional third renderer during handoff. |
| 7 | Searchable/paged categorized scene explorer, stable IDs and local hide/lock | Ambiguous anonymous roots guarded; bounded scene reporting; no arbitrary reparenting. |
| 8 | Grouped validated, searchable properties and mixed values; override reset | Existing layout supports yaw/uniform scale; values stay in supported schema. |
| 9 | Multi-object transforms, box/shift/touch selections, snap, align/ground, atomic undo | Existing gizmo and single layout transaction. |
| 10 | Fit, orthographic views, free-look, camera bookmark, persistent snap/camera preferences | Editor camera separate from player camera. |
| 11 | Removable code, asset, diagnostic, wish board and object-context attachments | Authorized base pinned; stale context rejected; object reference is a hint, not arbitrary data access. |
| 12 | Configured provider, actual routing receipts, budgets and no-AI manual settings | No invented model availability or new billing behavior. |
| 13 | SQLite recorded run timeline, reload-safe tracking and cancel | In-flight work is marked interrupted on server restart; never restarted automatically. |
| 14 | Editable plan steps and explicit candidate apply/reject with code/settings comparison | Stale or duplicate apply fails closed; no automatic publish. |
| 15 | Manual retry, safe recovery, preserved constraints | Recurring/background scheduling intentionally not added; avoid automatic spending. |
| 16 | Project/personal library, tags, favorites, collections and saved searches | Organization metadata is browser/account/project local, not cross-device sync. |
| 17 | Batch file validation, per-file results/retry, generation quote and recorded jobs | Actual configured offers; existing server-side jobs, no promise of survival across server restart. |
| 18 | Texture tile, audio and validated interactive GLB preview; existing editor placement | Explicit placement/undo, no duplicate ghost scene. |
| 19 | Searchable starter/template/marketplace/prefab catalogs | Arbitrary multi-prop serialization into custom packs not yet implemented. |
| 20 | Unique-byte library metrics, static reference evidence, credits | Dynamic references/licensing and payout enforcement are not inferred. |
| 21 | Revision-pinned playtest lab, seed/mode/viewport, cancel, evidence | Simulated multiplayer test and viewport profile, not physical-device certification. |
| 22 | Diagnostics, measured renderer stats, filterable console/things, redacted report | No fabricated network latency. |
| 23 | Team presence, editor permissions vs public player sharing, actual room activity | Separate private-draft playtester invitations deferred; require authenticated per-account grant design and clear sharing authorization. |
| 24 | Revision search/compare, code and known layout/ref differences, restore-as-new | Test gate binds actual pinned source digest. |
| 25 | Release & share controls, explicit reviewed test gate, rollback via tested checkpoint | Gate applies to Studio path; legacy API compatible. Receipts currently process-local. Existing public rooms pinned to numeric releases, no automatic migration. |
| 26 | Shared BUIDL design tokens, consistent surfaces, controls and states | Dark navy/turquoise brand preserved. |
| 27 | Native dialog focus, Escape/return, visible keyboard focus, contrast, reduced motion | Manual assistive-technology review still required. |
| 28 | Adaptive viewport/rails/tray, mobile stack, safe-area and coarse input targets | Browser emulation, not native handset certification. |
| 29 | Lazy routes and static bundle budget | Initial entry+preload gzip from 132,684 to 94,156 bytes (~29.0% less); lab observations, not field p75. |
| 30 | Reproducible local unit/API/browser fixtures and screenshots | Fake model, no paid/wallet calls; production roll-out and real-device checks remain. |

The platform-generated game code still executes in its isolated browser frame. Tracked review candidates and run receipts are stored within the game server's data directory. Keep that directory backed up/private. Startup migration is additive; no automatic server restarts or release publication. Old versions remain intact.

## Suggested manual review
1. Create an offline blank world, open Projects and check its draft label, then open Studio.
2. Play, switch Simple/Maker, open/close Inspector and Library; the same active iframe should stay running. Open Edit world, add an object, save: the existing active room is retained through handoff.
3. In a configured test environment ask a small wish, attach a selection, inspect real provider/result, then reject or explicitly apply. Reload during a tracked run; never start duplicate paid work.
4. Import a picture/model plus a deliberately invalid file; retry the failed row, tag/search the valid assets, open a model preview, close it. No charge until explicitly requesting available paid generation.
5. Run a pinned playtest, inspect result, compare history and restore as a new draft. Publish only after confirming the passing exact digest and visualization. Never test against a live revenue-generating game first.
