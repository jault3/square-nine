/** Plays actions on a game and reports what each player may see after every step. */
import { chooseSource, choosePlay, chooseStart } from "./bot.ts";
import { deal, downs, type Game, putBack, refuse, settle, setupNext, swap, take, turnUp } from "./engine.ts";
import type { Action, GameEvent, GameView, Step } from "./protocol.ts";

/**
 * The only way game state leaves the server. Face-down cards become 0 and the draw pile
 * becomes a count, for everyone: players may not see their own face-down cards either.
 * Fields are listed one by one so that a new secret field can't leak by accident.
 */
export function view(g: Game): GameView {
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

function step(g: Game, steps: Step[], e: GameEvent): void {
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
  }
}

/** Finish whatever is left of the current turn on the player's behalf. */
function playTurn(g: Game, steps: Step[], auto?: true): void {
  const tick = g.tick;
  while (g.tick === tick && g.phase !== "over") {
    if (g.phase === "setup") apply(g, { t: "flip", i: chooseStart(g) }, steps, auto);
    else if (g.phase === "choose") {
      // The discard is always there to take, so this can't get stuck on an empty pile.
      apply(g, { t: "take", src: chooseSource(g) }, steps, auto) || apply(g, { t: "take", src: "disc" }, steps, auto);
    } else {
      const m = choosePlay(g);
      apply(g, m.refuse ? { t: "refuse", i: m.i } : { t: "swap", i: m.i }, steps, auto);
    }
  }
}

/** Play every computer turn up to the next person's turn or the end of the round. */
export function runBots(g: Game, steps: Step[] = []): Step[] {
  if (g.players.every((p) => p.bot)) return steps;
  while (g.phase !== "over" && g.players[g.turn]!.bot) playTurn(g, steps);
  return steps;
}

/** A person's move. Returns null if it isn't their turn or the move is illegal. */
export function act(g: Game, seat: number, a: Action): Step[] | null {
  if (a.t !== "again" && g.turn !== seat) return null;
  const steps: Step[] = [];
  return apply(g, a, steps) ? runBots(g, steps) : null;
}

/** The turn timer ran out: play this turn for the person, then carry on. */
export function timeout(g: Game): Step[] {
  const steps: Step[] = [];
  if (g.phase !== "over") playTurn(g, steps, true);
  return runBots(g, steps);
}
