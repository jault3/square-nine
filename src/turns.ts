/** Whose turn it is and who plays it. The same for every game. */
import type { Action } from "./protocol.ts";

/** What the room and the turn loop need to know about any game. */
export interface Playable {
  /** "over" between rounds. */
  phase: string;
  turn: number;
  /** Goes up every time the turn passes, so timers can tell turns apart. */
  tick: number;
  players: { bot: boolean }[];
}

interface Moves<G, S> {
  /** Apply one legal action and report its steps, or return false and change nothing. */
  apply(g: G, a: Action, steps: S[], auto?: true): boolean;
  /** The computer's next action. Must be legal whenever the game isn't over. */
  choose(g: G): Action;
}

export function turns<G extends Playable, S>({ apply, choose }: Moves<G, S>) {
  /** Finish whatever is left of the current turn on the player's behalf. */
  function playTurn(g: G, steps: S[], auto?: true): void {
    const tick = g.tick;
    while (g.tick === tick && g.phase !== "over") {
      // Stop rather than loop for ever.
      if (!apply(g, choose(g), steps, auto)) throw new Error("The computer chose an illegal move");
    }
  }

  /** Play every computer turn up to the next person's turn or the end of the round. */
  function runBots(g: G, steps: S[] = []): S[] {
    if (g.players.every((p) => p.bot)) return steps;
    while (g.phase !== "over" && g.players[g.turn]!.bot) playTurn(g, steps);
    return steps;
  }

  return {
    runBots,

    /** A person's move. Returns null if it isn't their turn or the move is illegal. */
    act(g: G, seat: number, a: Action): S[] | null {
      if (a.t !== "again" && g.turn !== seat) return null;
      const steps: S[] = [];
      return apply(g, a, steps) ? runBots(g, steps) : null;
    },

    /** The turn timer ran out: play this turn for the person, then carry on. */
    timeout(g: G): S[] {
      const steps: S[] = [];
      if (g.phase !== "over") playTurn(g, steps, true);
      return runBots(g, steps);
    },
  };
}
