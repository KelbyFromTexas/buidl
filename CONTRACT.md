# Pump Engine — build contract

A browser platform: a player wishes for a change, the Genie (an AI agent) rewrites their
three.js game, friends join by link. Original work only: do not copy code, documentation, names or assets from unrelated projects. Keep unrelated workspaces private and use only authorized resources; preserve all required third-party credits.

Node 24 runs the `.ts` files directly (type stripping): ESM, `import x from './y.ts'` with the
extension, `import type` for types, no enums/namespaces/parameter properties. No new npm
dependencies (everything needed is installed). Windows machine; use `node:path`.

## Ownership (write only your own files)
| Area | Files |
|---|---|
| Engine | `engine/**`, `games-templates/**` |
| Server | `server/**` |
| Genie | `genie/**` |
| Web | `web/**` |

## Origins (security boundary)
- App origin `http://localhost:8787` (env `PORT`): web app, API, WebSocket. Holds login and wallet.
- Game origin `http://127.0.0.1:8788` (env `GAME_PORT`, public URL `GAME_ORIGIN`): only the sandbox
  page, engine files and game code. A different origin on purpose.
- The app embeds `<iframe sandbox="allow-scripts allow-pointer-lock" src="{GAME_ORIGIN}/frame?g={gameId}&v={draft|live|<n>}">`
  (no allow-same-origin). Game code is untrusted.
- Game origin sends CSP (`server/csp.ts`, also used by the genie's tester): `default-src 'none'; script-src {GAME_ORIGIN} 'wasm-unsafe-eval'
  'sha256-<import map>'; style-src 'unsafe-inline'; img-src {GAME_ORIGIN} data: blob:; connect-src 'none'; base-uri 'none';
  form-action 'none'; frame-src 'none';
  frame-ancestors {APP_ORIGIN}; require-trusted-types-for 'script'; trusted-types 'none'; sandbox allow-scripts allow-pointer-lock` plus `Access-Control-Allow-Origin: *` on scripts (opaque origin needs CORS
  for modules). No nonce: it would pass to everything a nonced module imports. The inline import map maps `three` and `three/addons/`.
- Only the published version is public. The draft and other versions (frame, game.js and WebSocket) need `&k=<key>`,
  which the owner gets from `GET /api/games/:id/key`.
- CSP does not stop WebRTC or self-navigation, so also: `engine/early.js` (and the tester's init script) removes the
  WebRTC constructors and `XSLTProcessor`; Trusted Types stops game code writing a srcdoc frame that would get them
  back; the app page sends `frame-src {GAME_ORIGIN}` (plus Privy's hosts when enabled) so the game frame cannot
  navigate away; `/frame` refuses a `Sec-Fetch-Dest` other than `iframe`.
- Text from a frame error goes to the Genie only after the owner has read it in the composer, inside
  `<error_output>`. The claude-cli provider runs with `CLAUDE_CODE_DISABLE_ATTACHMENTS=1` (otherwise an `@path`
  in a wish reads that file) and is `off` when `HOST` or `APP_ORIGIN` is not loopback.
- Limits are also per network address (wishes per day and at once, sockets, sockets per room, API reads).

## Frame routes (served by server on the game origin)
- `GET /frame?g=&v=` HTML from `engine/frame.html`, placeholders `__APP_ORIGIN__`, `__GAME_URL__`.
- `GET /engine/<file>` from `engine/`.
- `GET /vendor/three/<path>` from `node_modules/three/` (only `build/` and `examples/jsm/`).
- `GET /game/<id>/<draft|live|n>/game.js`

## postMessage protocol (frame <-> app). All messages are `{genie:1, type, ...}`
Both sides must check `event.source` (and the app must treat every frame message as untrusted: validate
type and size, never touch wallet/auth in response to one).
- frame->app: `ready` | `net` `{msg}` (relayed verbatim to the socket, max 8 KB) | `error` `{message, stack}` | `hud` not needed
- app->frame: `init` `{player:{id,name}}` | `net` `{msg}` | `pause` `{paused}`

## Net messages (`msg`), relayed through the WebSocket `/ws?g=<id>&v=<v>`
Client->server: `{t:'hello', name}`, `{t:'state', s}` (own player state, <=15/s), `{t:'shared', s}` (host only),
`{t:'event', name, data, to?}`.
Server->client: `{t:'welcome', id, hostId, players:[{id,name,state}], shared}`, `{t:'join', player}`,
`{t:'leave', id}`, `{t:'host', hostId}`, `{t:'state', id, s}`, `{t:'shared', s}`, `{t:'event', name, data, from}`.
Room = game id + version. Server drops non-host `shared`, caps message size at 8 KB, rate limits
(40 msg/s per socket), caps room at 24. Host = earliest connected.

## Game module API (what the Genie writes: one file, `game.js`)
```js
import * as THREE from 'three';
export default {
  title: 'My game',
  setup(world) {},          // build the scene, once
  update(world, dt) {},     // every frame, dt in seconds (<= 0.05)
};
```
`world`: `THREE, scene, camera, renderer(may be null when testing)`,
`me {id,name,pos:Vector3,vel:Vector3,yaw,pitch,onGround,data:{}}`, `players: Map<id,{id,name,pos,yaw,data}>` (others),
`isHost: boolean`, `shared: object` (host mutates; engine replicates ~10/s; others read-only),
`send(name, data, to?)`, `on(name, (data, fromId)=>{})` (`send` is delivered to others and also locally),
`input {down(code), pressed(code), mouse:{dx,dy,down,clicked}, move:{x,z}}` (WASD/arrows + touch stick),
`controller {mode:'first'|'third'|'top'|'none', speed, jump, gravity}` built-in movement/camera,
`addSolid(mesh)` (axis-aligned box collision), `removeSolid(mesh)`, `ground(y|fn(x,z))`,
`add(obj)` / `remove(obj)`, `hud.text(key, text, pos?)`, `hud.bar(key, 0..1, label)`, `hud.toast(text)`, `hud.clear(key)`,
`sound(name)` (synth: hit, jump, coin, boom, win, lose), `rand()` seeded, `time`, `player avatars are drawn by the engine`
(`world.avatar(id)` returns the Object3D; `world.avatarFactory = (player)=>Object3D` to override).
Engine also exports `createWorld({THREE, headless, player})` and `step(world, game, dt)` from `engine/runtime.js`
so tests can drive a game without a GPU (no DOM access when `headless`).
The frame page sets `window.__genie = { status:'loading'|'running'|'error', errors:[], frames, ready }`
and, when URL has `&test=1`, runs without a parent: fake player, host, and exposes `__genie.world`.
`engine/API.md` documents the above for the model (this is the Genie's reference; keep it accurate).

Templates: `games-templates/<name>/game.js` + `meta.json {title, blurb}`: `field` (the default, see ENGINE.md), `blank` (flat arena) and
`colossus` (a giant boss with attacks and weak point, shared health run by the host, players fight together).

## Server modules (server/)
`server/main.ts` entry: starts both listeners. `server/store.ts` (files under `data/`, env `DATA_DIR`):
```ts
type Game = { id:string; title:string; ownerId:string; remixOf?:string; createdAt:number; draft:number; live:number|null }
createGame({ownerId,title,template?,remixOf?}): Promise<Game>
getGame(id): Promise<Game|null>;  listGames({ownerId?, published?}): Promise<Game[]>
readCode(id, v:'draft'|'live'|number): Promise<string>
saveVersion(id, code, note): Promise<number>   // new version, becomes draft
listVersions(id): Promise<{n,note,at}[]>;  setDraft(id,n);  publish(id)   // live = draft
```
Ids are server-generated `[a-z0-9]{10}`; validate every id/version before touching the filesystem.

### HTTP API (app origin, JSON)
- `GET /api/config` -> `{gameOrigin, privyAppId|null, genie:'api'|'claude-cli'|'off'}`
- Auth: `Authorization: Bearer <token>`. `POST /api/guest {name}` -> `{token,user:{id,name}}` (HMAC token, secret in data/).
  If `PRIVY_APP_ID` + `PRIVY_VERIFICATION_KEY` (PEM) set, a Privy access token (ES256 JWT; iss `privy.io`,
  aud = app id, check exp; verify with node:crypto, dsaEncoding 'ieee-p1363') is also accepted. The user id is the account the
  `sub` was added to, else the `sub` itself. `POST /api/email {token: <Privy token>}` -> `{user}` signs in, or adds the
  email to the account in the Authorization header (409 when either has one already). `GET /api/email` -> `{linked}`.
- `GET /api/templates`, `GET /api/games?mine=1`, `GET /api/games/:id`, `POST /api/games {title, template}`
- `POST /api/games/:id/remix`, `GET /api/games/:id/versions`, `POST /api/games/:id/undo {version}`, `POST /api/games/:id/publish`
- `POST /api/games/:id/wish {text}` (owner; <=2000 chars) -> `text/event-stream` of GenieEvent (`data: <json>\n\n`)
- Wish board (community pitch+vote, per game): `GET /api/games/:id/wishes`, `POST /api/games/:id/wishes {text}` (any signed-in
  user), `POST /api/wishes/:wid/vote` (one per user), `POST /api/wishes/:wid/grant` (owner; same SSE as wish).
- Non-owners cannot edit, undo, publish or read draft code of another's game.
- Limits: one genie run per game at a time, `GENIE_DAILY_LIMIT` (default 50) runs per user per day AND
  `GENIE_GLOBAL_DAILY_LIMIT` (default 200) overall, since guests are free to create.
- Reject cross-origin state-changing requests (check `Origin`), cap bodies at 64 KB.
- Serves built web app from `web/dist` (SPA fallback). Listens on 127.0.0.1 unless `HOST` set.

## Genie (genie/index.ts)
```ts
export function genieMode(): 'api'|'claude-cli'|'off'
export async function grantWish(o:{gameId:string, code:string, wish:string, history:{wish:string,summary:string}[],
  onEvent:(e:GenieEvent)=>void, signal?:AbortSignal}): Promise<{code:string, summary:string}>   // throws on failure
type GenieEvent = {type:'status',text} | {type:'say',text} | {type:'test',ok:boolean,errors:string[]}
  | {type:'done',version?,summary} | {type:'error',message}
```
The server saves the version and emits `done`; genie only returns the code. It never returns code that fails testing.
- `genie/test-game.ts`: `testGame(code): Promise<{ok, errors:string[], screenshot?:Buffer}>` runs the code **only inside
  headless Chrome** (playwright-core, `channel:'chrome'`, Chromium sandbox on) with all network requests blocked except
  those it fulfils itself (frame, engine, three, game.js, from disk, same CSP as above). Never `import()` game code in Node.
  Runs a few seconds of frames with scripted input, collects page errors, enforces a timeout (an infinite loop must not hang).
- Provider `api` (when `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_PROFILE` set): official
  `@anthropic-ai/sdk`, model `GENIE_MODEL` default `claude-opus-5-6`, manual tool loop (write_game, edit_game, test_game
  returning errors + screenshot image).
- With `GENIE_X402` the `api` provider's client buys each call over x402 (`genie/compute.ts`); `genieMode()` is `api`, or `off` when its settings are wrong.
- Provider `claude-cli` (only when `GENIE_LOCAL_CLI=1`; for one developer's machine, never a public server): spawn
  `claude -p` with `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`, `--disable-slash-commands`, a system prompt,
  input on stdin, no shell; model returns a full game.js in one fenced block; test, feed errors back, up to 3 tries.
- Otherwise `off`.

## Web (web/)
Vite + React + TypeScript, `web/index.html`, `web/vite.config.ts` (dev proxy `/api`, `/ws` to 8787), build to `web/dist`.
Pages: home (published games, my games, new from template), studio (`/g/:id`: game iframe, Genie chat with streamed
events, undo/versions, publish, share link, wish board), play (`/p/:id`: live version full screen, remix).
Studio loads `draft` and reloads the iframe on `done`; frame `error` messages are shown with a "fix this" button.
Login: guest name by default; Privy login (Solana embedded wallet) lazily loaded only when `privyAppId` is set.
Signing happens only in the app's wallet window (`web/src/wallet.ts`), never in or near the game frame; a game sends
`{type:'wallet', id, ask}` and gets `{type:'wallet', id, answer}`. Render all user/game/model strings as text, never HTML.
The look: original, dark, a lamp/genie motif, usable on a phone.

## Rooms (added)
`/ws` also takes `room=<4-12 of a-z0-9>` (private room), `watch=1` (spectator: receives, is never heard) and
`r=<resume token>`. Public rooms of the published version overflow into further instances. `welcome` carries
`resume` (kept by the app, not passed to the frame) and `watching`. `{t:'ping',c}` is answered with `{t:'pong',c}`.

## Building together (added)
Several people can build one game. `server/builders.ts` holds the list (`data/builders.json`), `engine/merge.js` the merging.
- The owner makes an invite link, `/join/<game>#<secret>`: 7 days, up to 10 builders, only its hash is stored. A builder may read and
  save code, layout and settings, undo, playtest and see the draft. Everything else stays `owned()` in `server/api.ts`: publishing,
  details, deleting, budget, tokens, launch, shares, files, the list itself. Access keys get no builder rights.
- A builder's draft key names their membership and is checked against the list, so removing someone ends it at once. Removing also
  changes the live room and closes the invite.
- Wishes and plans by builders are closed until the owner sets a daily limit for each of them (`PUT games/:id/builders { wishLimit }`, null
  closes it). They are paid from the game's budget only, by a ledger `Spender` named after the account, so rejoining starts no new day.
  `GENIE_WISHERS` and the site's own limits still apply. Removing a builder stops the wish they have under way. Granting stays the owner's.
- Layout saves are merged item by item against version `base` (last change to one thing wins; a change outlives a delete). Code saves
  still fail with 409 when `base` is old. `GET games/:id/builders/news?from=<version>` tells a studio what others saved.
- Live layer (who is here, selections, chat, "I saved"): Multiplayer Agent, in the hidden frame `/live` on the game origin
  (`server/live.ts`). Its policy reaches the room server only. It is given a room name and a random member id, never a name, account
  or wallet, and nothing it says grants or saves anything. Off unless `MPA_KEY` (a `pk_` key) is set; building works without it.
