# Card games

Multiplayer card games on Cloudflare Workers: Square Nine and Garbage. One Durable Object per room, and each room plays one game. See `README.md` for the rules and an overview.

## Commands

- `npm test`: all tests, using only Node. Run after every change.
- `npm run check`: tests, type check and a trial build. Run before committing.
- `npm run smoke`: plays the first turns on the real local runtime. Run after changing `src/room.ts`, `src/index.ts` or the config.
- `npm run dev`: local server.

This project uses `cf`, not Wrangler. Don't add Wrangler or a `wrangler.jsonc`.

## Layout

- `src/games.ts`: the list of games a room can host.
- `src/square-nine/`, `src/garbage/`: one folder per game, with the same files:
  - `engine.ts`: rules. Pure, with no I/O. Illegal moves return false and change nothing.
  - `bot.ts`: computer player.
  - `table.ts`: applies actions and redacts state for players.
  - `protocol.ts`: the view and events sent to browsers.
- `src/cards.ts`: cards, decks and shuffling.
- `src/turns.ts`: whose turn it is, computer turns and timeouts.
- `src/protocol.ts`: message types and input parsing. Shared with the browser through JSDoc types.
- `src/room.ts`: the Durable Object: seats, sockets, timers and storage.
- `src/index.ts`: HTTP routes.
- `src/security.ts`: tokens, cookies, origin checks and name cleaning.
- `public/`: browser code, as plain ES modules. No build step.
  - `app.js`: pages, lobby and connection. `table.js`: what every game's table shares.
  - `games.js`: names and pictures of the games. `square-nine.js`, `garbage.js`: each game's table and rules.
- `test/support/runtime.ts`: stand-in for the Workers runtime.
- `cloudflare.config.ts`: the Worker's settings. `vite.config.ts` only loads the Cloudflare plugin, which builds the Worker and copies `public/` as is.

## Adding a game

1. Add a folder in `src/` with the four files above, and its tests in `test/`.
2. Add its id to `GAME_IDS` and any new actions or lobby options to `src/protocol.ts`. Handle new ones in `src/room.ts`.
3. Add it to `src/games.ts` and `public/games.js`. The type check fails until both are done.
4. Add its browser module, its rules in `public/index.html` (`data-for`), and its colours in `public/styles.css` (`data-game`, `data-look`).

## Must stay true

- Game state reaches browsers only through `view()` in that game's `table.ts`. Never send `Game` or `State`.
- A `bot.ts` never reads a face-down card or the draw pile.
- Seats come from the socket's token, never from a message.
- Parse every message in `parseMessage`. Unknown fields are dropped.
- No `innerHTML`, inline scripts, `style` attributes or third-party requests. The policy in `public/_headers` blocks them, so don't loosen it.
- Don't log room codes, tokens or names.
- `overrides` in `package.json` moves `ws`, used only by the local server, to a patched release. Remove it once `npm audit` is clean without it.
- No runtime dependencies. Pin development ones exactly, and pin GitHub Actions to commit SHAs.
- The Worker is still named `square-nine`, cookies still start with `__Host-sq9-`, and saved rooms without a `kind` are Square Nine. Changing any of these loses live games.
- Renaming or removing the `Room` class needs a `state: "renamed"` or `"deleted"` entry under `exports` in `cloudflare.config.ts`, or live games are lost.

## Rules that are easy to get wrong

Square Nine:

- The player who goes out never gets another turn. Everyone else gets exactly one.
- Going out without the lowest score adds 5. A tie for lowest is safe.
- Three jokers clear to 0 like any other column.
- One deck for two players, two decks for three or four.
- A card taken from the discard must be swapped in. It can be put back first, but not refused.

Garbage:

- The round ends at once when someone fills their last spot. Nobody gets a last turn.
- Only the round's winner gets a smaller layout. Filling a one-card layout wins the game.
- A wild can be swapped out for the real card, and goes back into the player's hand.
- A card that fits must be played. The discard can be taken only if it fits.
- The host picks the wild: jacks, kings or none.

Both:

- Speed changes how fast cards move, never the pauses in between.
