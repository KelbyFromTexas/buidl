# Pump Engine operator reference

This is the detailed configuration and service reference for self-hosting. Keep secrets and the data directory private, use separate HTTPS origins for the app and game sandbox, and validate changes on disposable data before running publicly. Optional financial and paid-model integrations need explicit configuration and independent review; no production-readiness or financial-safety guarantee is implied.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_PROFILE` | unset | Turns the Genie on through the API |
| `GENIE_X402` | unset | `usepod` or `blockrun`: buys every model call over x402 with USDC. Comes before any key; if its settings are wrong the Genie stays off |
| `GENIE_X402_KEY_FILE` | unset | Key file of a wallet used for nothing else, made with `scripts/x402.ts wallet <file>` |
| `GENIE_X402_CALL_USD` / `_WISH_USD` / `_DAY_USD` | `0.75` / `2` / `10` | The most one call may lock up, one wish may cost, and one day may take from the wallet |
| `GENIE_OPENROUTER_KEY` | none | Buys answers from OpenRouter with this prepaid key instead of over x402. `GENIE_DAILY_BUDGET_USD` gates estimated local usage; aborted/failed responses and retries without usage reports may still be billed by the provider. Configure provider-side prepaid limits separately |
| `GENIE_X402_RESERVE_USD` | 3 | Credit kept with UsePod, filled up in the background, so that wishes do not wait for the chain. It is money UsePod holds. 0 turns it off |
| `GENIE_X402_MAX_TOKENS` | 16000 or 32000, by provider | Longest reply to ask for, 3000 to 64000 |
| `GENIE_LOCAL_CLI` | unset | `1` uses the local `claude` CLI instead (developer machine only) |
| `GENIE_SUBSCRIPTION_USER` | unset | The id of one wallet account (`w_...`), the owner's. Whatever the Genie does for it is answered by the Claude login on the owner's PC (`scripts/pc-tester.ts`) and costs no budget for direct authenticated owners on their own games; delegated keys cannot use it. Requires `TESTER_KEY` (32 characters or more), with test credits disabled and verified login required. Local execution is an explicit opt-in requiring both `GENIE_LOCAL_CLI=1` and `GENIE_SUBSCRIPTION_LOCAL_CLI=1`. With that PC away the Genie rests and no paid key is used. Never somebody else's account |
| `GENIE_CLI_PATH` | `claude` | The CLI executable (on Windows it must be an `.exe`, not a `.cmd` shim) |
| `GENIE_MODEL` | `claude-opus-5-6` | Model |
| `GENIE_OPENROUTER_MODEL` | none | One OpenRouter model for every call bought there, such as `deepseek/deepseek-v4.1-flash-1214`. Remove it to go back to the usual Claude models |
| `GENIE_EFFORT` | `low` | `low` to `max` |
| `GENIE_DAILY_LIMIT` | `50` | Wishes per user per day |
| `GENIE_GLOBAL_DAILY_LIMIT` | `200` | Wishes per day in total (guest accounts are free to make) |
| `GENIE_CONCURRENCY` | `4` | Wishes running at once |
| `GENIE_IP_DAILY_LIMIT` / `GENIE_IP_CONCURRENCY` | `50` / `1` | Wishes per day and at once, per network address |
| `GENIE_REQUIRE_LOGIN` | 1 protected, 0 local-only dev | `1` requires email or wallet verification before wishes and paid making; manual building remains available |
| `GENIE_GUEST_WISHES` | `0` | Where a login is required: how many wishes a guest gets first. Counted per account for good and per network (an IPv6 /64) per day; other paid making still needs the login |
| `GENIE_WISHERS` | unset | User ids, with commas. Only they can use the genie; everybody else can build by hand |
| `GENIE_UNLIMITED` | unset | User ids, with commas. No daily wish limit for them, and their wishes use up nobody else's |
| `MAIN_TOKEN_GAME` | unset | The id of the game whose token pays for everybody's free wishes; see "Free wishes" |
| `POOL_WISH_USD` / `POOL_USER_DAILY_USD` | `1` / `1` | The most one free wish may cost, and one person's free wishes in a day |
| `PROXY_SECRET` | unset | Lets in only the program in `cloudflare/`; see "Online through Cloudflare" |
| `TRUST_PROXY` | unset | `1` behind a reverse proxy, so limits use `X-Forwarded-For` |
| `SOCKETS_PER_IP` / `SOCKETS_PER_IP_PER_ROOM` | `16` / `6` | Multiplayer connections per network address |
| `NODE_ENV` | unset | `production` activates protected defaults; public/paid settings also activate them |
| `TEST_CREDITS` | 0 protected, 1 local-only dev | `0` disables issuing new test credits; never reuse a disposable test ledger for paid work |
| `PORT` / `GAME_PORT` | `8787` / `8788` | Listening ports |
| `HOST` | `127.0.0.1` | Listening address |
| `APP_ORIGIN` / `GAME_ORIGIN` | from the ports | Different HTTP(S) origins without credentials, path, query, or fragment; use separate HTTPS sites in production |
| `PRIVY_APP_ID` + `PRIVY_VERIFICATION_KEY` | unset | Email login with a Solana embedded wallet |
| `DATA_DIR` | `data` | Games, wishes, limits and the token secret |
| `TEMPLATES_DIR` | `games-templates` | Starting games |

## Protected startup checklist

Protected defaults apply if `NODE_ENV=production`, the bind address or any app/game/old origin is not loopback, a proxy/trusted proxy is configured, a live paid AI/asset-provider credential is configured, or real-network sends or launches are enabled by environment. A loopback-only dev install, including an injected test provider or local mock asset adapter, keeps its existing developer defaults. Explicit `0` or `1` settings take precedence for offline/manual demos and isolated test fixtures. Real paid providers, real-network transactions, or a public subscription-backed CLI refuse startup if test credits are enabled or verified login is disabled. Malformed flag values also fail startup. The local CLI remains subject to its existing local/allowlist restrictions.

Before a public/paid rollout:

- Set **`TEST_CREDITS=0` and `GENIE_REQUIRE_LOGIN=1`** explicitly. Review the startup policy line (only effective flags and counts, not keys or account identifiers). The server warns if explicit overrides enable guest wishes or test credits on a protected manual/offline demo; these overrides are rejected when real paid services are configured.
- Verify email sign-in (if configured) or wallet proof, including an ordinary guest being denied wishes/making while manual building and publishing remain available. Check the exact allowlist, unlimited accounts and free-wish pool rules: an allowlist may limit access; it does not bypass verification on a protected deployment. Unlimited accounts still bypass ordinary daily wish counts, so audit their use and keep provider-side hard spending limits.
- Test on a **separate disposable `DATA_DIR`**, without live credentials. Moving a demo balance into production is unsafe: disabling test credits prevents **new** issuance only; it does not convert or erase previously recorded test credits. Preserve the financial ledger's immutable history and reconcile any existing test-funded games explicitly before paid use.
- Validate both HTTPS origins and old origins before exposing either listener. Startup errors release listeners and initialized services, and automated roadmap dispatch/payment maintenance waits for full app initialization. If the optional PC tester is enabled, its listener is closed when the main startup fails.
- Use the pinned install's lifecycle-script policy; protected startup refuses the known optional vulnerable native bigint-buffer binding instead of using it. Treat the remaining package advisory and real wallet integrations as a separate release gate.

## Online through Cloudflare

`scripts/online.ts` puts a server on this machine online: two tunnels, and the small program in `cloudflare/` in front of
each, so the addresses stay the same. Wish progress goes over a socket (`server/relay.ts`), as these tunnels hold slow answers back. It must keep running, and so must the server. Both read one file, kept out of git:
`PROXY_SECRET` (32 letters or more), `CLOUDFLARE_ACCOUNT_ID`, `APP_WORKER`, `GAME_WORKER`, `APP_ORIGIN`, `GAME_ORIGIN`, `GENIE_WISHERS`.
With `TUNNEL_ID` it uses one permanent tunnel that only that program can reach, made once with `npx wrangler tunnel create <name>`.
`APP_DOMAINS` puts the app on your own domains too. When the address changes, set `APP_ORIGIN` to the new one and list the
former ones in `OLD_APP_ORIGINS`: they send people on to the new address, still signed in. Keep them running, as launched coins link to them.
`scripts/my-link.ts <user id>` prints a link that signs a browser at the new address in to an account that is already here.

## Model and spend controls

Ordinary validated instant settings can work without model calls. Model-generated code is checked in the isolated browser before saving; the exact assembled candidate includes saved layout/settings. New game requests require an observable input-driven gameplay scenario. Generic sampling of legacy games is not evidence that an objective is complete. Fast changes, deeper builds, failure repair, optional compact/extended profiles, tested reusable add-ons, and provider routing are budget-aware. See [gameplay testing](GENIE-GAMEPLAY-PLAYTEST.md) and [professional skills](GENIE-PROFESSIONAL-SKILLS.md).

`GENIE_DAILY_BUDGET_USD` caps admission based on estimated API-list spend; an already admitted request may run beyond the remaining budget. There is no hard per-call billing guarantee. Set vendor-side limits if needed. `GENIE_FALLBACK_MODEL` is used on supported outages. `GENIE_REVIEW=1` enables optional visual review where supported. Timings, test counts and token usage are recorded in `data/genie-metrics.jsonl` without wish text. `node bench/report.mjs` produces timing percentiles. Do not invoke model-generation benchmarks without a deliberate spend budget.

## Genie Compute: model calls over x402

With `GENIE_X402` set, wishes, plans, pictures and effects are bought call by call with USDC on Solana (`genie/compute.ts`), with no
API key or account. The provider names a price, the server checks it, signs one transfer from its own small wallet and gets the
answer. The provider pays the network fee, so the wallet holds only USDC. Prices are the *most* a call can cost, so replies are kept as short as the work needs.

| | `usepod` | `blockrun` |
|---|---|---|
| Opus 5.6 | yes | no, Opus 5.5 stands in |
| Price | list + 10% | list |
| What a call did not use | comes back as credit for later calls | is kept by the provider |
| Streaming | no, so replies are kept to 16000 tokens (about 2 minutes); use a fast `GENIE_MODEL` such as `claude-sonnet-5-6` | yes |

Every payment is a line in the `payments` table of `data/ledger.sqlite`, written before it leaves. One without a clear answer stops the wish and
goes to `review`; the server then finds it on the chain by the number in its memo, within about 15 minutes. A game pays nothing for an answer
that never came, and gets a refund line if it was charged for a payment that never landed. Only the address, coin and limits in `genie/compute.ts` are ever signed for: when a provider changes its address, calls stop until somebody checks it.

`node scripts/x402.ts quote usepod` asks prices and pays nothing. `node scripts/x402.ts try usepod <key file> --pay` makes two tiny real calls, 10 cents at most.
What is sent to the model passes through the provider, so read its terms before using it for other people's games.

## Budgets
A game can pay for its own genie (studio, Budget). `server/ledger.ts` keeps the books in `data/ledger.sqlite`: credits and charges
are lines that the database refuses to change or remove, in millionths of a dollar, and a balance is their sum. A game pays
`PRICE_MARKUP` times (2 unless set) what its work costs the site; `jobs` keeps both numbers, so the difference is what the site earned. Work holds money first, writes
down each model call's cost as it happens, and gives the rest back when it ends. No new model call starts once the held money is used; a call already
under way may run over, which the site pays, so a balance never goes below zero. After a crash, open work is charged for what it had used.
Paid making goes through one adapter per service (`server/services/`): what it can make, the most it can cost, and how to ask. That price is held,
then settled on the credits Meshy and Tripo report, or on list prices for ElevenLabs. When two services can do a job the cheaper one is used unless
one is named. A request that costs money is never sent twice. Work under way when the server stops is not picked up again.
**Test credits** are worth nothing. Keep them in disposable test data only. They do not prove payment and, when real providers are configured, making a wish can spend the site's money even if the game was funded with test credits. Protected defaults disable issuance; keep ordinary daily limits and provider-side caps in place.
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
- **Free wishes**: with `MAIN_TOKEN_GAME=<game id>` the pump.fun coin of that game is the site's main token. All of its 1% is sold for
  USDC on collection, nothing to a creator, a reward pot or the platform. The dollars go to a wallet of the pool's own, worked out from `FEE_KEY_FILE`, and the ledger writes the same
  amount into a shared pool (`*pool`), which can pay for nothing but the genie, pictures and sound effects. It is charged what the
  work costs at list price, without `PRICE_MARKUP`, and never goes below zero. With `GENIE_WISHERS` set, whoever is not in it is
  paid for by the pool only, signed in with email or a wallet, on games of their own, up to `POOL_USER_DAILY_USD` a day. Without it
  everybody may wish: the pool pays for games without a budget while it holds at least `POOL_WISH_USD`, else the site does, and
  only the site's usual limits hold. It never opens on `GENIE_LOCAL_CLI`,
  which is one person's own Claude account: there the pool fills and stays shut. The work itself is bought with
  x402 from the wallet of `GENIE_X402_KEY_FILE`; what the pool forwards does not refill that wallet unless `FEES_TO` is that wallet. What wishes have used is forwarded to `FEES_TO` with the regular fee run, once it is a dollar; what is unused stays in the
  pool's wallet. If x402 later pays straight from that wallet, this forwarding has to stop, or the work is paid for twice. Tokens that game had before keep their old terms. `GET /api/pool` shows how it is doing.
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
  The configured legacy launch curve starts at a nominal $3,000 and targets $25,000 before moving to its open market; current on-chain conditions may differ. Its liquidity stays locked there under the
  site's key, so trading, the 2.5% and its shares go on as before. Not done yet: paying anything out of the reward pot.
- **Paying with USDC** (`server/funding.ts`): the other way to pay for a game's genie, no token needed. The owner signs one
  transfer to the site's fee key that carries the deposit's own number; 1 USDC becomes $1 of budget once it has landed, and
  only once. It cannot be taken out again. From 1 to 1000 at a time, on test networks only until the review.
- `test/chain.test.ts`, `test/funding.test.ts`, `test/launch.test.ts`, `test/launch-page.test.ts`, `test/pump.test.ts`, `test/tokens.test.ts`, `test/shop.test.ts` and `test/wallet.test.ts` run on a private chain (`solana-test-validator`; on Windows through WSL). The launch tests need release 4 or newer and copies of Meteora's and pump.fun's programs; `test/validator.ts` says where they go.

## Multiplayer hosting

The production room relay remains player-hosted, with rooms of 1–24, public lobby and private invite links, spectators, host migration, and rate limits. Modern clients reserve admitted seats and room state for a 30-second reconnect window; explicit leave frees a seat. The exact published revision is pinned, and old hosts cannot overwrite new-release persisted worlds. Only replicated and saved state is recoverable; server restarts and arbitrary game-specific state migrations need additional support. See [multiplayer reliability](BUIDL-MULTIPLAYER-RELIABILITY.md).

- `GET /api/games/:id/multiplayer` — manifest, public rooms and player counts; owners also see traffic.
- `PUT /api/games/:id/multiplayer` — `{ "maxPlayers": 8, "access": "open" | "invite" }`, owner only.
