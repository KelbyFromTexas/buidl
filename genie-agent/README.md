# genie-agent

The genie as a chat character on Discord, Telegram and X: elizaOS with `plugin-genie`.

    bun install && cp .env.example .env    # then fill it in
    npm start

- `src/character.ts`: who she is, and who may do what. `src/about.ts`: what anybody hears. `src/main.ts`: starts her.
- **Admins** (`GENIE_ADMINS`) build and publish by chatting, with your key. The owner of the Discord application counts as one.
  Everybody else gets a guide to the public games. Adding her to your own server or group gives you no rights.
- On X she only talks, whoever writes.

## Not tried yet

The real Discord, Telegram and X plugins (`src/main.ts`). The tests play their messages on a real agent.
