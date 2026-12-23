# Beacon Together — BUIDL portable runtime first slice

This is an original, opt-in two-player game prototype. It proves that shared game rules can run independently of the renderer, UI, network and storage. The legacy Genie editor, engine and public server are not replaced or modified by this project.

## Run it on Windows

Requires Node.js 24+. In this checkout run `Start-Portable.cmd`, or from the repo:

```sh
npm ci
npm run portable:build
npm run portable:test
npm run portable:demo
```

Open **http://127.0.0.1:8790** on your local machine (two tabs or windows). Each gets a different color. The host binds only to 127.0.0.1; it isn't accessible to remote friends. Use WASD or arrows and hold E/Space near the beacon; on touch, use the stick and Charge. Every valid contributor increments the same charge field. The server opens the gate when charge reaches 120. You can also charge it alone, but two players finish twice as fast. Reopening a tab can reclaim its local session for 45 seconds. No accounts, tokens, payments, external providers or live AI calls required.

Game saves live under the ignored `data/portable-beacon/` directory. Restarting the server restores the puzzle, including the gate state; active socket sessions themselves are process-local. To replay from scratch with no existing state, set `PORTABLE_DATA_DIR` to a new empty directory before starting. Do not delete an existing save unless you want to reset that game.

The browser host tries native WebGPU and then the Three.js adapter, with a top-down Canvas2D fallback if neither initializes. Use `?renderer=three` to prefer the Three adapter. The page reports its active renderer. No actual native GPU run, phone, console or VR certification is claimed in this environment.

## How it is wired
- `game.mjs`: portable world schemas and deterministic rules, 60 fixed ticks/second.
- `room.mjs`: validated authority input, server-only control fields, recipient projections and shared tick state.
- `server.mjs`: localhost WebSocket transport, capped messages, per-tab resume handles and atomic room checkpoint.
- `client.mjs`: browser host input/box-layout presentation and adapter selection. No gameplay logic is dependent on browser APIs.
- `../core/`, `../render/`, `../player/`, `../net/`, `../services/`, `../tooling/`: six independent subsystems.

## Verification and limits
49/49 portable tests passed, covering the six workstreams and two independent loopback WebSocket clients. Both clients contributed charge and saw one gate open, a reconnect reclaimed the same player, and the host restart restored the gate. The production browser bundle builds; original Genie build and web typecheck pass. The cloud Chromium executable is missing and its browser could not reach the shell's loopback server, so visual/browser input and WebGPU execution must be verified on your PC. This is the first vertical slice, not a claim of production-grade rendering, multiplayer authentication, distributed storage or fully native platform support. See `docs/PORTABLE_ENGINE_ROADMAP.md` and the subsystem READMEs for remaining gates.
