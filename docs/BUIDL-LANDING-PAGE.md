# BUIDL public homepage refresh

Scope: the public route `/`, including its navigation shell. Keep Studio, wallet, game runtime, provider budgets, publishing permissions, API semantics and the existing account routes unchanged. This page presents the product and provides entry points; it does not execute wishes or create games.

## 30-point product and verification checklist

### 1. Brand and above-the-fold conversion
1. Keep the product headline stable independently of featured game data.
2. Explain the promise in plain language: playable 3D worlds, Genie-assisted or manual creation, sharing with friends.
3. Put a prominent creation CTA above the fold linking to the existing /create route.
4. Provide a second CTA linking to the real world explorer, without opening a modal.
5. Present original BUIDL key art as **concept art**, with the entire wordmark visible; no invented gameplay imagery.

### 2. Public navigation
6. Keep real Discover, My Games, Create, Marketplace and Docs routes.
7. Make Create the primary navigational action without changing the account state or sign-in behavior.
8. Maintain command-palette access and authenticated profile/sign-out controls.
9. Mark the current route visually and semantically.
10. Scope all shell styling to the homepage, reflowing its navigation at compact widths.

### 3. Game storefront
11. Move featured worlds below the permanent brand hero.
12. Feature only a real published, listed game with a real cover; suppress a failed image.
13. Display actual creator-supplied content and known play/like/room-capacity fields, not invented popularity statistics.
14. Offer the real Play action using the existing public play path.
15. Preserve the community grid, improving visual hierarchy and making the Play affordance visible without hover.

### 4. Creator entry and discovery controls
16. Keep signed-in resume and shared projects distinct from public worlds.
17. Give playable starting worlds a dedicated section before the large catalog.
18. Render API-returned templates only; use clearly labeled concept art and precise encoded template routes.
19. Preserve search, sorting, genre, mode, style, origin and capacity filters, including URL state and reset.
20. Distinguish pending, empty and failed catalog responses; allow a catalog retry.

### 5. Product education and confidence
21. Explain the workflow from idea to editable draft to published game.
22. Present clearly labeled example prompt and scene/release diagrams, not simulated gameplay captures.
23. Explain iteration, assets, game systems, testing and version history rather than implying instant finished games.
24. Provide working documentation and marketplace links and explain that AI assistance depends on availability.
25. Finish with an actionable creator CTA and functional footer navigation.

### 6. Quality gates
26. Keep the homepage accessible through keyboard, real anchor navigation, semantic headings and labeled controls.
27. Respect reduced motion; no autoplay, external fonts, hero animation or extra runtime dependencies.
28. Test responsive reflow at desktop, 390 CSS px touch and 320 CSS px touch, including hit targets.
29. Test actual server-backed discovery, covered and unlisted/draft games, private projects, template/create routes, and detect unexpected write/provider/external requests.
30. Run production build/typecheck, regression tests and a real local browser fixture; inspect screenshots and console before release.

## Reference principles

- [Spawn](https://www.spawn.co/), [Roblox Studio](https://create.roblox.com/docs/studio), [Fortnite Creator Portal](https://create.fortnite.com/overview), [Unity for games](https://unity.com/games): communicate a clear create/test/publish workflow, separate entry paths and show genuine product evidence. These are inspiration, not promises of equivalent engine capabilities.
- [WCAG contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum), [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html): basis for the contrast, touch and responsive quality checks.
- [Optimize LCP](https://web.dev/articles/optimize-lcp): size the key image, prioritize the primary image, lazy-load below-fold artwork, and avoid replacing the main hero when results load.

## Run

```sh
npm run typecheck
npm run build
node --test test/creator-ui.test.ts test/ux-budget.test.ts test/builders.test.ts
GENIE_CHROME_PATH=/path/to/chrome BUIDL_LANDING_ARTIFACT_DIR=/tmp/landing node --test test/landing-browser.test.ts
```

The landing test uses disposable fixtures and local servers, no live tokens, paid providers, or production data. Desktop and mobile viewport simulations do not certify actual devices or a particular production deployment.
