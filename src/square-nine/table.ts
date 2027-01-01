/** Plays actions on a game of Square Nine and reports what each player may see after every step. */
import type { Action } from "../protocol.ts";
import { turns } from "../turns.ts";
import { chooseSource, choosePlay, chooseStart } from "./bot.ts";
import { deal, downs, type Game, putBack, refuse, settle, setupNext, swap, take, turnUp } from "./engine.ts";
import type { Event, Step, View } from "./protocol.ts";

/**
 * The only way game state leaves the server. Face-down cards become 0 and the draw pile
 * becomes a count, for everyone: players may not see their own face-down cards either.
 * Fields are listed one by one so that a new secret field can't leak by accident.
 */
export function view(g: Game): View {
  return {
    phase: g.phase,
    round: g.round,
    turn: g.turn,
    out: g.out,
    players: g.players.map((p) => ({
      name: p.name,
      bot: p.bot,
      g: p.g.map((x) => (x === null ? null : x.up ? x.c : 0)),
      score: p.score,
      pen: p.pen,
      total: p.total,
    })),
    draw: g.draw.length,
    disc: g.disc.at(-1) ?? null,
    held: g.held && { c: g.held.c, src: g.held.src },
  };
}

function step(g: Game, steps: Step[], e: Event): void {
  steps.push({ e, v: view(g) });
}

function endTurn(g: Game, steps: Step[]): void {
  const p = g.turn;
  const cards = () => g.players[p]!.g.filter((x) => x === null).length;
  const before = cards();
  settle(g);
  step(g, steps, { t: "next", p, cleared: (cards() - before) / 3 });
}

/** Apply one legal action, or return false and change nothing. */
function apply(g: Game, a: Action, steps: Step[], auto?: true): boolean {
  const p = g.turn;
  const mark = auto ? { auto } : {};
  switch (a.t) {
    case "flip":
      if (!turnUp(g, a.i)) return false;
      step(g, steps, { t: "flip", p, i: a.i, ...mark });
      if (downs(g.players[p]!).length <= 7) {
        setupNext(g);
        step(g, steps, { t: "next", p, cleared: 0 });
      }
      return true;
    case "take":
      if (!take(g, a.src)) return false;
      step(g, steps, { t: "take", p, src: a.src, ...mark });
      return true;
    case "back":
      if (!putBack(g)) return false;
      step(g, steps, { t: "back", p });
      return true;
    case "swap": {
      const held = g.held;
      if (!held || !swap(g, a.i)) return false;
      step(g, steps, { t: "swap", p, i: a.i, src: held.src, c: held.c, old: g.disc.at(-1)!, ...mark });
      endTurn(g, steps);
      return true;
    }
    case "refuse": {
      const held = g.held;
      if (!held || !refuse(g, a.i)) return false;
      const up = a.i === null ? null : g.players[p]!.g[a.i]!.c;
      step(g, steps, { t: "refuse", p, i: a.i, c: held.c, up, ...mark });
      endTurn(g, steps);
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

function choose(g: Game): Action {
  if (g.phase === "setup") return { t: "flip", i: chooseStart(g) };
  if (g.phase === "choose") {
    // The discard is always there to take, so this can't get stuck on an empty pile.
    const stuck = !g.draw.length && g.disc.length < 2;
    return { t: "take", src: stuck ? "disc" : chooseSource(g) };
  }
  const m = choosePlay(g);
  return m.refuse ? { t: "refuse", i: m.i } : { t: "swap", i: m.i };
}

export const { act, runBots, timeout } = turns<Game, Step>({ apply, choose });
