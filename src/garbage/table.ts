/** Plays actions on a game of Garbage and reports what each player may see after every step. */
import type { Action } from "../protocol.ts";
import { turns } from "../turns.ts";
import { choose } from "./bot.ts";
import { champion, deal, type Game, place, spots, take, toss, usable } from "./engine.ts";
import type { Event, Step, View } from "./protocol.ts";

/**
 * The only way game state leaves the server. Face-down cards become 0 and the draw pile
 * becomes a count, for everyone. Fields are listed one by one so that a new secret field
 * can't leak by accident.
 */
export function view(g: Game): View {
  return {
    phase: g.phase,
    wild: g.wild,
    round: g.round,
    turn: g.turn,
    won: g.won,
    champion: champion(g),
    players: g.players.map((p) => ({
      name: p.name,
      bot: p.bot,
      g: p.g.map((x) => (x.up ? x.c : 0)),
      size: p.size,
    })),
    draw: g.draw.length,
    disc: g.disc.at(-1) ?? null,
    usable: usable(g),
    held: g.held,
    spots: g.held ? spots(g, g.held) : [],
  };
}

function step(g: Game, steps: Step[], e: Event): void {
  steps.push({ e, v: view(g) });
}

/** A card with nowhere to go ends the turn. There's nothing to decide, so nobody has to ask. */
function tossIfStuck(g: Game, steps: Step[]): void {
  const p = g.turn;
  const c = g.held;
  if (c && toss(g)) step(g, steps, { t: "toss", p, c });
}

function apply(g: Game, a: Action, steps: Step[], auto?: true): boolean {
  const p = g.turn;
  const mark = auto ? { auto } : {};
  switch (a.t) {
    case "take":
      if (!take(g, a.src)) return false;
      step(g, steps, { t: "take", p, src: a.src, c: g.held!, ...mark });
      tossIfStuck(g, steps);
      return true;
    case "place": {
      const c = g.held;
      if (!c || !place(g, a.i)) return false;
      // The card that came out is in hand, or on the discard pile if that won the round.
      step(g, steps, { t: "place", p, i: a.i, c, up: g.held ?? g.disc.at(-1)!, ...mark });
      tossIfStuck(g, steps);
      return true;
    }
    case "again":
      if (!deal(g)) return false;
      step(g, steps, { t: "deal" });
      return true;
    default:
      return false;
  }
}

export const { act, runBots, timeout } = turns<Game, Step>({ apply, choose });
