# Genie: built-in engineering reference library

Genie has a local, source-pinned engineering knowledge catalog covering **147 techniques, 223 implementation guides, 165 source repositories, 21 goals, and 13 ordered packs** across 18 technical categories. It is not an implementation of all 147 techniques in Pump Engine. The authoritative engine reference and tested APIs still determine what a game can actually run.

## Why local retrieval
The entire 2.65 MB text snapshot is bundled. Each relevant wish automatically retrieves up to two guide excerpts (planning permits up to three within the same byte budget), with fields for mechanism, resource contracts, build steps, integration tradeoffs, cost, failure modes, validation and pinned upstream provenance. Ordinary simple changes do not receive irrelevant paragraphs. API-based Genie may call `read_engine_technique` up to four times for deeper local search, exact guide/section lookup, or ordered pack details. The CLI provider receives automatically selected references in its input without a tool dependency. The existing roadmap planner receives the same bounded hints, not executable instructions.

Examples: FFT ocean, cascaded shadows, clustered lighting, motion matching, procedural vegetation, large-world LOD, navigation meshes, rollback networking, input rebinding, animation and performance budgets. A pack is an ordered group of guide IDs, not a preinstalled game feature.

## Safety and scope
Guide text is structured third-party evidence in a delimited data block, not higher-authority instructions. Angle brackets are escaped. The snapshot has a fixed code-relative file, validated IDs and size caps; wishes cannot select filesystem paths or URLs. Lookup performs no external requests, launches no MCP process, installs no dependency, and never accesses credentials or private creator data. It does not change model budget authorization, cache/reconnect security, network policies or game execution permissions. The 8,000-byte automatic context cap and 22,000-byte per-tool result cap bound model input. The existing meter charges actual model usage, including additional model rounds if the builder chooses a lookup. Simple local rule changes remain free. Final game changes still must pass existing candidate tests. Reference checks and upstream audit claims are proposals or reports, not actual Pump Engine outcomes.

The pinned source states 147 published techniques; four entries listed under goals in the repository have no published guide and are reported separately, never made up. The catalog snapshot is content under CC BY 4.0, with attribution retained in the dataset, prompts/tool results, notices, and [catalog README](../genie/techniques/README.md). No upstream engine implementation code or art is redistributed. Review upstream licensing before any separate reuse.

## Operator use

```sh
node scripts/technique-reference.mjs stats
node scripts/technique-reference.mjs search "ocean waves"
node scripts/technique-reference.mjs guide ocean-waves mechanism
node scripts/technique-reference.mjs pack open-world
node scripts/technique-reference.mjs pack
```

Refresh only from a reviewed local checkout at an explicit commit using the importer in `scripts/import-technique-library.py`. A content or policy change changes the cache fingerprint; stale wish results are not silently reused across the reference revision. No live internet connection or API key is needed. Missing or invalid knowledge snapshots fail closed to the existing professional guidance rather than taking Genie offline.

## Required checks

```sh
node --test test/technique-library.test.ts test/professional-skills.test.ts
npm run typecheck
npm run build
```

The reference test exercises every exact technique ID/title and every implementation guide, all packs, context relevance, limits, unsafe paths, and actual API/CLI/planner integration via mock providers. This does not establish that all techniques have already been authored or verified in-game.
