# Square Nine

Multiplayer card game on Cloudflare Workers. One Durable Object per room. See `README.md` for the game rules and an overview.

## Commands

- `npm test`: all tests, using only Node. Run after every change.
- `npm run check`: tests, type check and a trial build. Run before committing.
- `npm run dev`: local server.

## Layout

- `src/engine.ts`: rules. Pure, with no I/O. Illegal moves return false and change nothing.
- `src/bot.ts`: computer player.
- `src/table.ts`: applies actions, runs computer turns, and redacts state for players.
- `src/protocol.ts`: message types and input parsing. Shared with the browser through JSDoc types.
- `src/room.ts`: the Durable Object: seats, sockets, timers and storage.
- `src/index.ts`: HTTP routes.
- `src/security.ts`: tokens, cookies, origin checks and name cleaning.
- `public/`: browser code, as plain ES modules. No build step.
- `test/support/runtime.ts`: stand-in for the Workers runtime.

## Must stay true

- Game state reaches browsers only through `view()` in `src/table.ts`. Never send `Game` or `State`.
- `src/bot.ts` never reads a face-down card or the draw pile.
- Seats come from the socket's token, never from a message.
- Parse every message in `parseMessage`. Unknown fields are dropped.
- No `innerHTML`, inline scripts, `style` attributes or third-party requests. The policy in `public/_headers` blocks them, so don't loosen it.
- Don't log room codes, tokens or names.
- No runtime dependencies. Pin development ones exactly, and pin GitHub Actions to commit SHAs.
- Durable Object classes can't be renamed or removed without a new entry in `migrations`.

## Rules that are easy to get wrong

- The player who goes out never gets another turn. Everyone else gets exactly one.
- Going out without the lowest score adds 5. A tie for lowest is safe.
- Three jokers clear to 0 like any other column.
- One deck for two players, two decks for three or four.
- A card taken from the discard must be swapped in. It can be put back first, but not refused.
- Speed changes how fast cards move, never the pauses in between.
