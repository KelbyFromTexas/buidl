# Release hardening and verification

This release reconciles the PC-tested integration with the security and privacy findings. Do not deploy directly from a dirty working copy. Back up the production state while writes are stopped or use a supported consistent backup of the SQLite databases and their WAL files; verify the backup and test a restore in a separate data directory first. Never use real wallets, provider credentials or production data in a test fixture.

## Dependencies and clean installation

Use Node 24 and npm 11.21.3 (see `packageManager` and `engines` in package.json). If the installed npm is older, use `npx --yes npm@11.21.3 ci`. Keep the generated package lock intact; do not force an audit fix or bypass package validation. The repository's `.npmrc` deliberately disables dependency lifecycle scripts; explicit application scripts such as `npm run build` and `npm run dev` still run.

The dependency update pins the corrected es-toolkit and semver releases; upgrades viem in its existing major (including its websocket dependency); scopes the jayson upgrade to the Solana SDK, the TOML parser update to Anchor, and the zod update to the wallet schema consumer. New compatibility checks exercise local JSON-RPC, synthetic transaction signing and parsing, and the actual wallet package's request schemas. These checks are not a substitute for an isolated test validator and a real hosted-login test.

The remaining upstream advisory is [GHSA-3gc7-fjrx-p6mg](https://github.com/advisories/GHSA-3gc7-fjrx-p6mg) (CVE-2025-3194). The required legacy Solana SDK chain includes bigint-buffer 1.1.5, and the advisory lists no patched release. A clean install with scripts disabled prevents its optional native binding from compiling. Protected startup checks that the native binding cannot resolve, without loading the binary for the check; the existing pure-JavaScript fallback remains available. Do not override the install setting. This is a mitigation, not an upstream patch or a claim that the package has no remaining advisories. Track a supported parent replacement and rerun tests/audit before changing this safeguard.

Run:

```sh
npm ci
npm run typecheck
npm run build
node --test test/dependency-safety.test.ts test/dependency-compat.test.ts
npm audit --package-lock-only --omit=dev
```

An audit can remain nonzero because of that upstream advisory and dependency paths. Inspect all findings and never suppress unexpected new advisories. Test authentication, wallet and settlement using only a private test network and generated test credentials. No actual tokens or provider charges are required for the local compatibility tests.

## Paid and public deployment gates

Use the protected startup settings described in [operations](PLATFORM-OPERATIONS.md). Explicitly disable test credits and enable verified login for public paid deployments. Keep daily project and site-wide spending limits and provider caps in effect. Review the effective configuration, not credential values. Approved roadmaps reserve only the project's funded daily allowance, not the free-wish pool, and ordinary jobs retain their per-job limits.

Verify the PC test suite against the exact merged commit and locally rebuilt web frontend before deployment. Confirm actual browser playback, handoff, remix, consent-based collaboration, Academy, community and Forge flows. Do not claim a full pass when a test was skipped or timed out. Keep any future independent agent-loop release separate from this hardening candidate.
