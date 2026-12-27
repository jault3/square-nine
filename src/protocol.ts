/** Messages between browser and room, and the checks that untrusted input must pass. */
import type { Card, Phase, Skill, Source } from "./engine.ts";

/** What one player asks for. Seats are never named here: the server knows who is asking. */
export type Action =
  | { t: "flip"; i: number }
  | { t: "take"; src: Source }
  | { t: "back" }
  | { t: "swap"; i: number }
  | { t: "refuse"; i: number | null }
  | { t: "again" };

export type Command =
  | { t: "addBot" }
  | { t: "remove"; seat: number }
  | { t: "skill"; skill: Skill }
  | { t: "start" }
  | { t: "lobby" }
  | { t: "leave" };

export type ClientMessage = Action | Command;

export const MAX_MESSAGE = 256;
const isSlot = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < 9;

/** Returns a clean copy holding only known fields, or null when the message isn't valid. */
export function parseMessage(raw: unknown): ClientMessage | null {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return null;
  let m: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    m = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (m.t) {
    case "flip":
    case "swap":
      return isSlot(m.i) ? { t: m.t, i: m.i } : null;
    case "refuse":
      return m.i === null || isSlot(m.i) ? { t: "refuse", i: m.i } : null;
    case "take":
      return m.src === "draw" || m.src === "disc" ? { t: "take", src: m.src } : null;
    case "skill":
      return m.skill === "relaxed" || m.skill === "sharp" ? { t: "skill", skill: m.skill } : null;
    case "remove":
      return Number.isInteger(m.seat) && (m.seat as number) >= 0 && (m.seat as number) < 4
        ? { t: "remove", seat: m.seat as number } : null;
    case "back":
    case "again":
    case "addBot":
    case "start":
    case "lobby":
    case "leave":
      return { t: m.t };
    default:
      return null;
  }
}

/** One thing that happened, for the browser to animate. */
export type GameEvent =
  | { t: "deal" }
  | { t: "flip"; p: number; i: number; auto?: true }
  | { t: "take"; p: number; src: Source; auto?: true }
  | { t: "back"; p: number }
  | { t: "swap"; p: number; i: number; src: Source; c: Card; old: Card; auto?: true }
  | { t: "refuse"; p: number; i: number | null; c: Card; up: Card | null; auto?: true }
  | { t: "next"; p: number; cleared: number };

/** The game as anyone may see it: a face-up card, 0 for face down, null for a cleared slot. */
export interface GameView {
  phase: Phase;
  round: number;
  turn: number;
  out: number | null;
  players: { name: string; bot: boolean; g: (Card | 0 | null)[]; score: number; pen: number; total: number }[];
  draw: number;
  disc: Card | null;
  held: { c: Card; src: Source } | null;
}

export interface Step { e: GameEvent; v: GameView }

export interface RoomView {
  code: string;
  playing: boolean;
  skill: Skill;
  host: number;
  seats: { name: string; bot: boolean; online: boolean }[];
}

/** `left` is milliseconds until the turn is played automatically, or null. */
export type ServerMessage =
  | { t: "sync"; you: number; room: RoomView; game: GameView | null; left: number | null }
  | { t: "room"; you: number; room: RoomView; left: number | null }
  | { t: "steps"; steps: Step[]; left: number | null }
  | { t: "no"; why: string };
