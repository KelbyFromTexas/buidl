# Genie

Wish for a change, the Genie rewrites your three.js game, friends join by link.

## Run it

Needs Node 24 or newer and Google Chrome (the Genie play-tests every change in headless Chrome).

```sh
npm install
npm run build
npm run dev          # app: http://localhost:8787   game sandbox: http://127.0.0.1:8788
```

With no model configured the Genie is off; everything else works. To turn it on, copy
`.env.example` to `.env` and set `ANTHROPIC_API_KEY`, or on your own machine `GENIE_LOCAL_CLI=1`
to use your logged-in `claude` CLI (this spends your account: never do it on a server others reach; the Genie
stays off with it if `HOST` or `APP_ORIGIN` is not a loopback address).

For web app development, set `APP_ORIGIN=http://localhost:5173`, then run `npm run dev` and
`npx vite web` side by side.

```sh
npm test             # server, genie and browser end-to-end tests; no model calls
```

The end-to-end test needs Chrome and a built web app, and skips itself without them.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_PROFILE` | unset | Turns the Genie on through the API |
| `GENIE_LOCAL_CLI` | unset | `1` uses the local `claude` CLI instead (developer machine only) |
| `GENIE_CLI_PATH` | `claude` | The CLI executable (on Windows it must be an `.exe`, not a `.cmd` shim) |
| `GENIE_MODEL` | `claude-opus-5-6` | Model |
| `GENIE_EFFORT` | `low` | `low` to `max` |
| `GENIE_DAILY_LIMIT` | `50` | Wishes per user per day |
| `GENIE_GLOBAL_DAILY_LIMIT` | `200` | Wishes per day in total (guest accounts are free to make) |
| `GENIE_CONCURRENCY` | `4` | Wishes running at once |
| `GENIE_IP_DAILY_LIMIT` / `GENIE_IP_CONCURRENCY` | `50` / `1` | Wishes per day and at once, per network address |
| `GENIE_REQUIRE_LOGIN` | unset | `1` stops guests from wishing (needs Privy); recommended on a public server |
| `GENIE_WISHERS` | unset | User ids, with commas. Only they can use the genie; everybody else can build by hand |
| `PROXY_SECRET` | unset | Lets in only the program in `cloudflare/`; see "Online through Cloudflare" |
| `TRUST_PROXY` | unset | `1` behind a reverse proxy, so limits use `X-Forwarded-For` |
| `SOCKETS_PER_IP` / `SOCKETS_PER_IP_PER_ROOM` | `16` / `6` | Multiplayer connections per network address |
| `PORT` / `GAME_PORT` | `8787` / `8788` | Listening ports |
| `HOST` | `127.0.0.1` | Listening address |
| `APP_ORIGIN` / `GAME_ORIGIN` | from the ports | Public URLs; they must be different origins |
| `PRIVY_APP_ID` + `PRIVY_VERIFICATION_KEY` | unset | Email login with a Solana embedded wallet |
| `DATA_DIR` | `data` | Games, wishes, limits and the token secret |
| `TEMPLATES_DIR` | `games-templates` | Starting games |

## Layout

`engine/` (in-frame runtime, `API.md` is what the Genie reads), `games-templates/` (open field, the default; blank arena,
colossus boss fight), `server/`, `genie/`, `web/`. `CONTRACT.md` describes how they fit.

## What is included

- Guest sign-in; new game from a template; live 3D draft in the studio.
- Wishes streamed from the Genie, play-tested before they are saved; version history and undo.
- [Professional game-development playbooks](docs/GENIE-PROFESSIONAL-SKILLS.md): built-in, task-aware design, engineering, art/audio, world, UX and QA guidance. The API provider can request compact and extended browser test profiles.
- Publish, share link, remix, and a per-game wish board (pitch, vote, owner grants).
- Multiplayer rooms (up to 24) with host-run shared state.
- Keyboard, mouse and touch controls.
- Game code runs in a sandboxed iframe on a separate origin with no network access. Drafts and
  old versions need the owner's signed key; only the published version is public.

## What is not included

- **No coin or token of its own, and no real-money sending** unless `SOLANA_MAINNET_SENDS=1` (what games ask for) or `SOLANA_MAINNET_LAUNCHES=1` (games' own tokens). See Wallets.
- No pump.fun or livestream integration.
- No uploaded art, models or audio: games are built from code and synth sounds.
- No moderation of wishes or game content beyond the model's instructions.
- No admin tools, game deletion or account recovery. Signing out as a guest loses that guest's games.
- No deployment setup, TLS, database or multi-server support.

## Before putting it on the internet

This has only been run on one Windows machine. At least these need attention:

- Cheating: each browser is trusted for its own health, position and hits, and the host browser
  runs the boss. Do not attach prizes or money to scores.
- Game code can draw anything inside its frame, including a fake login or seed-phrase prompt.
- Limits are counted per network address. Behind a reverse proxy set `TRUST_PROXY=1`, or everyone shares one
  limit (including one wish at a time). Set `GENIE_REQUIRE_LOGIN=1`, since guest accounts are free.
- A wish has no per-wish token or cost cap, only the daily run limits.
- Give the two origins separate hostnames (ideally separate domains) with HTTPS.

## Online through Cloudflare

`scripts/online.ts` puts a server on this machine online: two tunnels, and the small program in `cloudflare/` in front of
each, so the addresses stay the same. Wish progress goes over a socket (`server/relay.ts`), as these tunnels hold slow answers back. It must keep running, and so must the server. Both read one file, kept out of git:
`PROXY_SECRET` (32 letters or more), `CLOUDFLARE_ACCOUNT_ID`, `APP_WORKER`, `GAME_WORKER`, `APP_ORIGIN`, `GAME_ORIGIN`, `GENIE_WISHERS`.
With `TUNNEL_ID` it uses one permanent tunnel that only that program can reach, made once with `npx wrangler tunnel create <name>`.
`APP_DOMAINS` puts the app on your own domains too. When the address changes, set `APP_ORIGIN` to the new one and list the
former ones in `OLD_APP_ORIGINS`: they send people on to the new address, still signed in. Keep them running, as launched coins link to them.
`scripts/my-link.ts <user id>` prints a link that signs a browser at the new address in to an account that is already here.

## Never tried

A real Privy login (the window opens; no code from an inbox was ever typed in, so no real embedded wallet has signed), the `api` Genie provider against the real API, a physical phone, iOS Safari,
pointer-lock mouse look, and sound output.

## How a wish is routed
- **instant**: a setting (speed, jump, gravity, camera, sky, weather). Validated, applied to the running game,
  no code written. Common phrasings need no model; others use `GENIE_ROUTER_MODEL` (Haiku).
- **fast**: a small code change by `GENIE_FAST_MODEL` (Sonnet), falling back to deep if it fails.
- **deep**: `GENIE_MODEL` (Opus).

Timings and tokens go to `data/genie-metrics.jsonl` (no wish text). `node bench/report.mjs` prints P50/P95/P99;
`node bench/wishes.mjs <label>` reruns the benchmark wishes and spends your model account.

Instant wishes also add sheep, cows, chickens, pigs, ducks, trees, bushes, rocks and houses, and can be
joined with "and". A finished wish is reused when another game makes the same wish from identical code and
history. The developer numbers are at `/dev` (local CLI mode, or `GENIE_METRICS=1`).

| Round | settings | small code edit | new system |
|---|---|---|---|
| Original | 15-34 s | 35 s | 80 s |
| Routing and edit-only replies | under 10 ms | 19-23 s | 70 s |
| Quick play-test for small edits | under 10 ms | 17-19 s | not remeasured |

## Spending and outages
`GENIE_DAILY_BUDGET_USD` stops new building for the day once the estimate (API list price) reaches it;
settings and reused wishes keep working. If the main model is unreachable, the wish is retried once on
`GENIE_FALLBACK_MODEL` (Sonnet).

## Budgets
A game can pay for its own genie (studio, Budget). `server/ledger.ts` keeps the books in `data/ledger.sqlite`: credits and charges
are lines that the database refuses to change or remove, in millionths of a dollar, and a balance is their sum. A game pays
`PRICE_MARKUP` times (2 unless set) what its work costs the site; `jobs` keeps both numbers, so the difference is what the site earned. Work holds money first, writes
down each model call's cost as it happens, and gives the rest back when it ends. No new model call starts once the held money is used; a call already
under way may run over, which the site pays, so a balance never goes below zero. After a crash, open work is charged for what it had used.
Paid making goes through one adapter per service (`server/services/`): what it can make, the most it can cost, and how to ask. That price is held,
then settled on the credits Meshy and Tripo report, or on list prices for ElevenLabs. When two services can do a job the cheaper one is used unless
one is named. A request that costs money is never sent twice. Work under way when the server stops is not picked up again.
**Test credits only**: they are worth nothing, and no money comes in or goes out. The daily limits above still apply to everybody.
One server process per `DATA_DIR`: starting a second one would settle the first one's open work.

## Add-ons
A self-contained feature the genie builds (a race, a boss) is written as a marked block. Once it passes the
play-test on its own it joins your private library (`data/addons/`). "add a ring race" then installs it in any of
your games with no code written, and "remove the ring race" takes it out.

## Packs
Anybody can share assets and add-ons from their library as a pack (`/packs`), under CC0, CC BY or CC BY-NC, and ask for up to
30% of what a game using it earns. Terms are copied when a pack is got and never get worse afterwards. Publishing works out
which packs the version really uses; the game then credits them, also when remixed. Packs together never take more than half.
**Shares are only written down.** `recordIncome` in `server/packs.ts` has no route and nothing calls it yet.

## Outside tools and agents
`/tools` makes keys (`gk_…`, stored as hashes, one year). `server/keys.ts` lists what each permission may call; a route that is
not listed there is closed to keys. `sdk/genie.mjs` is one file without dependencies: a library, a command line and an MCP server.
The site hands it out at `/api/sdk`.

A key also has a daily limit in dollars ($2 unless its owner says otherwise), over all the owner's games together and on top
of each game's own budget. A game without a budget costs its owner daily wishes instead.

`plugin-genie/` lets [elizaOS](https://elizaos.ai) agents use the site; see its README.

## Wallets

- Any Solana browser wallet (Wallet Standard) can sign in or be added to an account on the profile page. The player signs
  a sentence that names this site; the server checks it, once, within five minutes.
- Games use `world.wallet` (see `engine/API.md`). They can only ask for five things: connect, send, start a limited play
  session, spend within it, end it. The server builds the transaction and tries it out; the app shows it outside the game's
  frame; the wallet signs; the server passes it on and the page watches until it is done, failed or expired.
- A play session is a token allowance for a throwaway key kept in the tab. The chain enforces the amount. The page keeps the
  receiver and the time; closing the tab loses the key.
- The site never holds a player's key. With `SOLANA_SPONSOR=1` it holds one key of its own (`data/sponsor.json`) that pays
  fees on test networks. That covers what other chains call account abstraction: paid-for fees and limited keys.
- Tokens with transfer fees, hooks, freezes by delegate and the like are refused.
- **A game's token** (`server/tokens.ts`): the owner picks a token or makes one (fixed supply, no freezing, fixed name) in the
  studio's Token panel, with a treasury wallet, things to buy or craft, doors and rewards. The genie and the game only see ids.
  An item is handed over when the very transaction the server built for that order has landed; each carries the order's
  number, so two orders can never share a payment. A door on the whole game is checked by the server for the page, its files
  and its rooms, against wallets the player has proved. Rewards leave the treasury through a small key per game
  (`data/tokens/<game>.key.json`), never beyond the allowance the owner signed, with limits per player and day, on test
  networks only: until outcomes are decided on a server, a player can fool a game into claiming one.
- **Launching a token on pump.fun** (`server/pump.ts`, `server/launch.ts`): what the real network uses for new tokens. The owner's
  wallet signs one transaction that makes a pump.fun coin priced in $PUMP, with a creator fee of 1%, the most pump.fun allows. The
  rate can never be changed. pump.fun takes a fee of its own on top, and decides where a coin starts and when it moves to the open market.
  pump.fun keeps fees by creator and not by coin, so each game has a fee address of its own, worked out from `FEE_KEY_FILE` and the
  game's id: a copy of that one key is a copy of them all. A collection first brings the fees to that address. Then one transaction
  pays 30% to the creator and 20% to the platform in $PUMP, sells the other half for USDC on pump.fun's own market, and pays that
  half to the site for the genie and half to the game's reward pot. The wallet of `FEE_KEY_FILE` needs a little SOL for this.
  `test/pump.test.ts` runs it on pump.fun's own programs. No independent review. The terms below stay with the tokens launched on them.
- **Launching a token with Meteora** (`server/launch.ts`): test networks, and tokens from before pump.fun. The owner's wallet signs one transaction that makes a token and its pool on a
  Meteora bonding curve, traded for USDC. Every trade pays 2.5%. Meteora keeps 0.5%. The site's fee key (`data/claimer.json`)
  collects the other 2% and, in the same transaction, pays 0.25% to the creator's wallet and 0.5% to the game's reward pot;
  1% for the genie and 0.25% for the platform stay with that key, and the ledger says how much of it is whose. A collection is
  written down before it is sent, so a crash is looked up and never repeated. Run `scripts/launch-setup.ts <network>` once for
  each network first. On the real network only with `SOLANA_MAINNET_LAUNCHES=1` and
  `FEE_KEY_FILE`, the key file of the wallet that collects every fee there; that wallet is written into the terms for good. Switching launches off again stops new ones and buying;
  holders can still sell and fees are still collected, as long as `FEE_KEY_FILE` stays. With `FEES_TO=<address>`
  the site's own part of each collection goes on to that wallet in the same transaction; it must hold a USDC account. A token's picture is
  `data/coins/<game id>.png` if there is one, or else the game's cover. This has had
  no independent review.
  A token starts at a value of $3,000 and moves to Meteora's open market at $25,000. Its liquidity stays locked there under the
  site's key, so trading, the 2.5% and its shares go on as before. Not done yet: paying anything out of the reward pot.
- **Paying with USDC** (`server/funding.ts`): the other way to pay for a game's genie, no token needed. The owner signs one
  transfer to the site's fee key that carries the deposit's own number; 1 USDC becomes $1 of budget once it has landed, and
  only once. It cannot be taken out again. From 1 to 1000 at a time, on test networks only until the review.
- `test/chain.test.ts`, `test/funding.test.ts`, `test/launch.test.ts`, `test/launch-page.test.ts`, `test/pump.test.ts`, `test/tokens.test.ts`, `test/shop.test.ts` and `test/wallet.test.ts` run on a private chain (`solana-test-validator`; on Windows through WSL). The launch tests need release 4 or newer and copies of Meteora's and pump.fun's programs; `test/validator.ts` says where they go.

## Multiplayer hosting

Every game shares the same rooms (`server/rooms.ts`): the server relays messages and never runs game code, and one
player in each room simulates. In the Studio, **Multiplayer** sets players per room (1 to 24) and whether the game
is open or invite only, and shows who is playing and what it has received since the server started (kept in memory).
On the play page, **Lobby** lists public rooms; private room codes are never listed.

- `GET /api/games/:id/multiplayer` — the game's manifest, public rooms and player count; the owner also gets traffic.
- `PUT /api/games/:id/multiplayer` — `{ "maxPlayers": 8, "access": "open" | "invite" }`, owner only.
