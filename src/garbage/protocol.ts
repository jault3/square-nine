/** What a browser is told about a game of Garbage. */
import type { Card, Source } from "../cards.ts";
import type { Phase, Wild } from "./engine.ts";

/** One thing that happened, for the browser to animate. */
export type Event =
  | { t: "deal" }
  | { t: "take"; p: number; src: Source; c: Card; auto?: true }
  /** `c` went into slot `i`, and `up` came out of it. */
  | { t: "place"; p: number; i: number; c: Card; up: Card; auto?: true }
  | { t: "toss"; p: number; c: Card };

/** The game as anyone may see it: a face-up card, or 0 for face down. */
export interface View {
  phase: Phase;
  wild: Wild;
  round: number;
  turn: number;
  /** Who won the round that just ended, and whether that won them the whole game. */
  won: number | null;
  champion: boolean;
  /** `size` is how many cards the player gets in the next deal. */
  players: { name: string; bot: boolean; g: (Card | 0)[]; size: number }[];
  draw: number;
  disc: Card | null;
  /** Whether the player whose turn it is could use the top discard. */
  usable: boolean;
  held: Card | null;
  /** Where the held card may go. */
  spots: number[];
}

export interface Step { e: Event; v: View }
