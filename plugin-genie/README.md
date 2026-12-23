# plugin-genie

Lets an [elizaOS](https://elizaos.ai) agent make 3D multiplayer browser games on Genie. The person talks to the agent; the genie on the site does the building.

Made for elizaOS 2 (`@elizaos/core` 2.0.5) and Node 24. Not published yet.

## Use

```ts
import genie from 'plugin-genie';
new AgentRuntime({ character: { name: 'Lampy', settings: { GENIE_KEY, GENIE_URL } }, plugins: [sql, assistant, genie], adapter });
```

| Setting | |
|---|---|
| `GENIE_KEY` | an access key from the site's "Outside tools" page |
| `GENIE_URL` | the site's address, https or localhost |

## What the agent can do

| Action | Key needs | |
|---|---|---|
| `GENIE_CREATE_GAME` | edit | starts a private game |
| `GENIE_WISH` | wish | changes a game by asking in words; tested before it is kept |
| `GENIE_PLAYTEST` | edit | a bot plays the draft |
| `GENIE_READ_CODE` | read | reads the draft's code |
| `GENIE_UNDO` | edit | puts the draft back; nothing is lost |
| `GENIE_PUBLISH` | publish | makes the draft public |
| `GENIE_LIBRARY` | read | lists the owner's models, pictures, sounds and add-ons |
| `GENIE_FIND_PACKS` | read | looks for packs other people share |
| `GENIE_GET_PACK` | edit | puts a pack in the library, and its add-ons in a game |
| `GENIE_SHARE_PACK` | publish | shares things from the library for everybody |

`GENIE_GAMES` tells the agent which games there are, their versions, and what is public.

| `GENIE_TOKEN` | read | the price and stage of a game's token |
| `GENIE_PREPARE_LAUNCH` | read | a link with a token launch filled in |
| `GENIE_PREPARE_TRADE` | read | a link with a trade filled in |

The last two launch and trade nothing. The person opens the link, checks it on the site and signs with their own wallet. This plugin holds no wallet, and the site refuses launches and trades made with a key.

## What a person has to agree to

A pack can ask for a share of a game's income, and sharing something cannot really be taken back. So `GENIE_GET_PACK` (unless the pack is CC0 and asks nothing) and `GENIE_SHARE_PACK` do nothing the first time: they say exactly what would happen. Only a later message from the same person can say yes, whatever the agent's AI claims, and what is then done is what they were shown. If a pack's terms changed in between, the site refuses.

Pack names and descriptions are written by strangers. They reach the AI in quotes and cut short, but treat an agent that reads them as one that reads the internet.

## Who may use it

The key belongs to one person, and agents talk to strangers. So the actions and the list of games are only for people with the `ADMIN` or `OWNER` role on the agent. elizaOS's `ACTION_ROLE_POLICY` changes that per action. Wishes cost the key's owner, so think before opening `GENIE_WISH` to everybody.

A key cannot touch wallets, budgets or tokens, whatever the agent is told. The site refuses.

## Work on it

```
bun install --ignore-scripts
bun run check
bun run test     # a real agent against a private Genie server; needs the whole repository
bun run build
```
