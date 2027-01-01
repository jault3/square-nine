/** Every game a room can host. To add one, see "Adding a game" in AGENTS.md. */
import { type Game as Garbage, newGame as newGarbage } from "./garbage/engine.ts";
import * as garbage from "./garbage/table.ts";
import type { Action, GameId, GameStep, GameView, Options } from "./protocol.ts";
import { type Game as SquareNine, newGame as newSquareNine } from "./square-nine/engine.ts";
import * as squareNine from "./square-nine/table.ts";

export type AnyGame = SquareNine | Garbage;

/** A room only ever passes a game back to the rules that made it. */
interface Rules {
  start(seats: { name: string; bot: boolean }[], o: Options): AnyGame;
  /** The only way game state leaves the server. */
  view(g: AnyGame): GameView;
  act(g: AnyGame, seat: number, a: Action): GameStep[] | null;
  runBots(g: AnyGame): GameStep[];
  timeout(g: AnyGame): GameStep[];
}

export const GAMES: Record<GameId, Rules> = {
  "square-nine": { ...squareNine, start: (seats, o) => newSquareNine(seats, o.skill) },
  garbage: { ...garbage, start: (seats, o) => newGarbage(seats, o.wild) },
};
