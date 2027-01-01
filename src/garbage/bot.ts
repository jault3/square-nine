/**
 * Computer player. It uses only cards that anyone at the table can see; it never reads a
 * face-down card or the draw pile.
 *
 * There is one real decision in Garbage: a discard that fits always beats an unknown card.
 * Where a wild goes makes no difference, because the real card for that spot can still be
 * played later and hands the wild back.
 */
import { randomInt } from "../cards.ts";
import type { Action } from "../protocol.ts";
import { type Game, spots, usable } from "./engine.ts";

export function choose(g: Game): Action {
  if (g.phase === "choose") return { t: "take", src: usable(g) ? "disc" : "draw" };
  const open = spots(g, g.held!);
  return { t: "place", i: open[randomInt(open.length)]! };
}
