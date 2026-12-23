# BUIDL UI system and release evidence

The shell and editor share the same brand vocabulary. Use the CSS custom properties in `web/src/buidl.css`; old Studio aliases are intentionally retained so an existing game or panel does not need a visual rewrite.

| Purpose | Shared tokens / pattern |
| --- | --- |
| Surfaces | `--background-deep`, `--background-primary`, `--background-secondary`, `--background-elevated`, `--background-interactive` |
| Typography | Space Grotesk for headings, Geist for body, `--text-primary`, `--text-secondary`, `--text-tertiary`; avoid dim text as an action cue |
| Main action | `--brand-primary` + `--on-brand`; `.primary` is the one prominent action in a group |
| Secondary / quiet | Base `button` / `.button`; `.quiet` for subordinate actions; do not rely on hover to expose a necessary action |
| State | `--success`, `--warning`, `--danger`, `--information` with readable text; gold/`--brand-gold` for achievement or revision attention, not destructive actions |
| Boundaries | `--border-subtle` decorative only; `--border-control` for interactive control edges; `--border-active` active control; `--focus-ring` keyboard focus |
| Layout | `--space-1`, `--space-2`, `--space-3`, `--space-4`, `--space-6`, `--space-8` (4/8/12/16/24/32 px) |
| Shape / overlays | `--radius-sm`, `--radius-md`, `--radius-lg`, `--surface-scrim`, `--surface-shadow`, `--surface-error` |
| Target size | `--control-min` 40px normal and 44px for touch/coarse; `--control-compact` 32px desktop and 44px touch. Label targets can extend beyond their visual controls. |
| Motion | `--motion-fast`, `--motion-medium`; `prefers-reduced-motion` removes decorative CSS motion and parallax transforms |

Component states: primary/secondary/quiet actions, selected via `aria-pressed` or native radio/checkbox, disabled, focused, loading, empty, error and success. Use text to explain an unavailable action. A destructive action must be separately identified even if its adjacent action is the cyan primary button. `Notice` announces errors as alerts and ordinary progress as status. Keep alerts stable rather than replacing every frame. `Modal` wraps the browser's native modal dialog, providing inert background, safe initial focus, explicit Tab/Shift+Tab wrap and Escape dismissal. An email provider portal is deliberately handed off rather than hidden beneath our dialog; no live provider behavior is assumed by local QA.

## Reproduce evidence (no live AI, wallet or payments)

```sh
npm run typecheck
npm run build
GENIE_CHROME_PATH=/path/to/chromium BUIDL_UX_ARTIFACT_DIR=/tmp/buidl-ux-evidence \
  node --test test/ux-budget.test.ts test/ux-browser.test.ts
```

PowerShell: set `$env:GENIE_CHROME_PATH = 'C:\path\to\chrome.exe'` and `$env:BUIDL_UX_ARTIFACT_DIR = 'C:\temp\buidl-ux-evidence'` before running `node --test ...`. `GENIE_CHROME_PATH` is optional when Chrome is installed in the usual location. The browser regression uses only an ephemeral loopback server and test guest/project; it blocks other requests and never invokes a live model. An explicitly selected executable that cannot launch is a failure, not a skip. An absent build or unspecified absent browser is explicitly skipped; release evidence requires a real run.

Coverage: token contrast ≥4.5:1 for text and ≥3:1 for control/focus boundaries on intended solid surfaces; production entry/preload gzip budget; sign-in modality and focus, command palette keyboard navigation, reduced-motion creation, shell reflow and coarse control sizes across Discover/Create/Projects/Marketplace/Studio/Play; 1280×800 desktop, 768×1024 tablet, 390×844 touch, 844×390 landscape and 320 CSS px reflow. Optional screenshots include component-state gallery in a test-only page. No shell-level horizontal overflow is permitted. Canvas and code regions may scroll intentionally.

Baseline static JS gzip count at commit `10fb5ff` (entry + modulepreload URLs in generated `web/dist/index.html`, Node gzip): **132,684 bytes**. Target is ≤106,147 bytes, 20% smaller. The initial static budget and actual requested Discover route JS are measured separately; shrinking static entry alone does not demonstrate total transfer performance. Browser diagnostics report lab LCP and cumulative layout-shift observations. Set production field p75 goals of LCP ≤2.5 seconds, INP ≤200ms, CLS ≤0.1, segmented separately for mobile and desktop. Lab results do not establish field p75; native devices and assistive technologies still need manual testing.

Manual release checks: keyboard only with visible focus through creation/editing/preview/publish and back to project; native keyboard escape from preview; 200% browser zoom and 320 CSS px reflow; operating-system screen reader (NVDA on Windows, VoiceOver on Apple); touch device with on-screen keyboard; visually compare screenshots in loading/empty/ready/error states without relying on pixel difference as a quality guarantee. Test five representative creators where practical and record independent completion and errors. Do not label the editor WCAG-certified based on token checks or automated browser assertions alone. Visual comparison baseline and external usability testing are separate release sign-offs.

References: [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [Fluent design tokens](https://learn.microsoft.com/en-us/fluent-ui/web-components/design-system/design-tokens), [Apple accessibility HIG](https://developer.apple.com/design/human-interface-guidelines/accessibility), [Godot editor interface](https://docs.godotengine.org/en/stable/getting_started/introduction/first_look_at_the_editor.html), [Core Web Vitals](https://web.dev/articles/vitals).
