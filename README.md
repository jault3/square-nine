# Card games

Card games for two to four players, played in the browser. Pick a game, start a table and share the link. Empty seats can be filled with computer players.

- **[Square Nine](#square-nine)**: swap your nine cards and finish with the lowest score.
- **[Garbage](#garbage)**, also known as Trash: race to line up ace to 10.

It runs on Cloudflare Workers, with one Durable Object per game room. There are no accounts, no database to set up and no runtime dependencies.

## Square Nine

Each player has a 3×3 grid of face-down cards and turns over two. On your turn, draw a card or take the top discard, then swap it for any of your nine. If you don't want a card you drew, discard it and turn over one of your face-down cards.

- Three matching cards in a column count as zero, and the whole column is discarded.
- When a player's cards are all face up, every other player gets one more turn. The player who went out doesn't.
- Lowest score wins. If you go out and someone beats you, 5 points are added to your score.

| Card | Points |
| --- | --- |
| Joker | −5 |
| King | 0 |
| Ace | 1 |
| 2–10 | Face value |
| Jack | 10 |
| Queen | 20 |

Two players use one 54-card deck. Three or four use two.

## Garbage

Each player has ten face-down cards in two rows of five. The spots count up from ace to 10. On your turn, draw a card, or take the top discard if you can play it.

- Put the card in its own spot and pick up the card that was hidden there. Keep going until you turn up a card you can't use. Discard it, and your turn is over.
- Jacks are wild and go in any open spot. If you get the real card for that spot later, swap it in and play the jack again. Queens and kings have no spot.
- The first player to fill every spot wins the round at once, and plays the next round with one card fewer.
- Win a round with only one card, and you win the game.

House rules differ, so the host can make kings wild instead, or play with no wild cards. Two players use one 52-card deck. Three or four use two.

## Run it

You need Node 22.19 or later. `npm install` brings in everything else, including [`cf`](https://developers.cloudflare.com/cf/), the Cloudflare CLI.

```sh
npm install
npm run dev
```

Open the address it prints. To play against yourself, open the room link in a private window. Use Chrome, Edge or Firefox for local play: Safari doesn't keep secure cookies on `http://localhost`.

| Command | What it does |
| --- | --- |
| `npm test` | Tests the rules, rooms and security checks. Works before `npm install`. |
| `npm run typecheck` | Generates Cloudflare's types, then checks the server and browser code |
| `npm run build` | Builds and validates without deploying. No Cloudflare account needed |
| `npm run smoke` | Starts the real local server and plays the first turns of each game |
| `npm run check` | Tests, type check and build |
| `npm run deploy` | Runs every check, then deploys |

## Deploy your own

In `cloudflare.config.ts`, change `domains` to a domain in your Cloudflare account. If you don't have one, remove `domains` and set `workersDev` to `true` to get a free `workers.dev` address. Then:

```sh
npx cf auth login
npm run deploy
```

No secrets or environment variables are needed. Durable Objects with SQLite storage are included in the Workers free plan, within its [daily limits](https://developers.cloudflare.com/durable-objects/platform/pricing/).

If your account already uses rate limit namespaces `9001` or `9002`, change them in `cloudflare.config.ts`. If you use more than one Cloudflare account, set `CLOUDFLARE_ACCOUNT_ID` to choose one.

## How it works

```
browser ── /, /garbage, /r/CODE ▶ static files (public/)
        ── /api/rooms/... ──────▶ Worker (src/index.ts): origin, rate limit and input checks
        ── WebSocket ───────────▶ Room, a Durable Object (src/room.ts)
                                    └─ games.ts ─ square-nine/, garbage/
```

- **The server runs the game.** Browsers send moves such as `{"t":"swap","i":4}` and get back steps to animate. `view()` in each game's `table.ts` is the only thing that turns game state into something a player may see.
- **Rooms are shared.** Seats, connections, timers and computer turns work the same for every game. Each game adds only its rules and how its table looks.
- **Moves can't race.** A Durable Object handles one event at a time.
- **Computer turns are played at once** on the server. Each browser then shows them at the speed its player picked.
- **Dropped connections** reconnect to the same seat. Each turn has 90 seconds, or 30 if its player is away, and then the computer plays it.
- **Rooms clean up after themselves** 24 hours after the last move, or when the last person leaves.

## Security

- Face-down cards and the draw pile never leave the server, not even for the player who owns them. Tests check every message for leaks.
- The deck is shuffled with a cryptographic random generator, without bias.
- Your seat is held by a 256-bit token in a `__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict` cookie. The room stores only its SHA-256 hash.
- Requests that change anything, and every WebSocket, must come from the site's own origin.
- Messages are size-limited, rate-limited and checked field by field.
- The page has a strict content security policy: no inline code, no third-party files, and no HTML built from strings.

**What it doesn't do:** anyone with a room link can take an open seat until the game starts, so share it only with people you want to play with. Rate limits are per address and approximate, so they slow down abuse but won't stop a determined attack.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). The bundled [Caprasimo](public/fonts/caprasimo-OFL.txt) and [Figtree](public/fonts/figtree-OFL.txt) fonts use the SIL Open Font License 1.1.
