/** What a browser is told about a game of Square Nine. */
import type { Card, Source } from "../cards.ts";
import type { Phase } from "./engine.ts";

/** One thing that happened, for the browser to animate. */
export type Event =
  | { t: "deal" }
  | { t: "flip"; p: number; i: number; auto?: true }
  | { t: "take"; p: number; src: Source; auto?: true }
  | { t: "back"; p: number }
  | { t: "swap"; p: number; i: number; src: Source; c: Card; old: Card; auto?: true }
  | { t: "refuse"; p: number; i: number | null; c: Card; up: Card | null; auto?: true }
  | { t: "next"; p: number; cleared: number };

/** The game as anyone may see it: a face-up card, 0 for face down, null for a cleared slot. */
export interface View {
  phase: Phase;
  round: number;
  turn: number;
  out: number | null;
  players: { name: string; bot: boolean; g: (Card | 0 | null)[]; score: number; pen: number; total: number }[];
  draw: number;
  disc: Card | null;
  held: { c: Card; src: Source } | null;
}

export interface Step { e: Event; v: View }
