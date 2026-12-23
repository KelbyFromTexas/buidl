# Repository layout

One repository, npm workspaces. A folder moves into `packages/` only when a second consumer needs it;
moving code earlier is churn with no payoff.

## Today
| Folder | What it is |
|---|---|
| `web/` | The studio (Vite + React) |
| `server/` | API, rooms, storage |
| `genie/` | The AI agent and its play tester |
| `engine/` | The Game SDK and Multiplayer SDK, served to the sandboxed frame |
| `games-templates/` | Starting games |
| `test/`, `docs/` | Tests and notes |

## Target
```
apps/studio        (from web/)
apps/server        (from server/)
packages/genie     (from genie/)
packages/game-sdk  (from engine/: rendering, physics, gameplay)
packages/net-sdk   (rooms, state, matchmaking; split from engine/ and server/rooms.ts)
packages/crypto-sdk   wallets, tokens, NFTs
packages/economy-sdk  rewards, shops, marketplaces
contracts/evm, contracts/solana
templates/
```

## Rules
- Code that runs inside a game frame (`game-sdk`, the game half of `crypto-sdk` and `economy-sdk`) never
  holds a key, a login token or a network connection. It asks the studio, which shows the player the
  request and gets their approval.
- Signing and settlement live in the server or the studio, never in `engine/` or game code.
- `contracts/` holds audited templates only. The genie configures them; it does not write or deploy them.
