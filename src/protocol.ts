/** Messages between browser and room, and the checks that untrusted input must pass. */
import type { Source } from "./cards.ts";
import type { Wild } from "./garbage/engine.ts";
import type * as garbage from "./garbage/protocol.ts";
import type { Skill } from "./square-nine/engine.ts";
import type * as squareNine from "./square-nine/protocol.ts";

/** Also each game's address on the site. */
export const GAME_IDS = ["square-nine", "garbage"] as const;
export type GameId = (typeof GAME_IDS)[number];
export const isGameId = (x: unknown): x is GameId => GAME_IDS.includes(x as GameId);

export const MAX_SEATS = 4;

/** What the host can set in the lobby. Each game uses its own and ignores the rest. */
export interface Options {
  /** Square Nine: how well the computer plays. */
  skill: Skill;
  /** Garbage: which rank goes anywhere. */
  wild: Wild;
}

/** What one player asks for. Each game accepts only its own. Seats are never named here: the server knows who is asking. */
export type Action =
  | { t: "flip"; i: number }
  | { t: "take"; src: Source }
  | { t: "back" }
  | { t: "swap"; i: number }
  | { t: "refuse"; i: number | null }
  | { t: "place"; i: number }
  | { t: "again" };

export type Command =
  | { t: "addBot" }
  | { t: "remove"; seat: number }
  | { t: "skill"; skill: Skill }
  | { t: "wild"; wild: Wild }
  | { t: "start" }
  | { t: "lobby" }
  | { t: "leave" };

export type ClientMessage = Action | Command;

export const MAX_MESSAGE = 256;
const isIndex = (i: unknown, size: number): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < size;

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
      return isIndex(m.i, 9) ? { t: m.t, i: m.i } : null;
    case "refuse":
      return m.i === null || isIndex(m.i, 9) ? { t: "refuse", i: m.i } : null;
    case "place":
      return isIndex(m.i, 10) ? { t: "place", i: m.i } : null;
    case "take":
      return m.src === "draw" || m.src === "disc" ? { t: "take", src: m.src } : null;
    case "skill":
      return m.skill === "relaxed" || m.skill === "sharp" ? { t: "skill", skill: m.skill } : null;
    case "wild":
      return m.wild === "J" || m.wild === "K" || m.wild === "none" ? { t: "wild", wild: m.wild } : null;
    case "remove":
      return isIndex(m.seat, MAX_SEATS) ? { t: "remove", seat: m.seat } : null;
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

export type GameView = squareNine.View | garbage.View;
export type GameStep = squareNine.Step | garbage.Step;

export interface RoomView extends Options {
  code: string;
  kind: GameId;
  playing: boolean;
  host: number;
  seats: { name: string; bot: boolean; online: boolean }[];
}

/** `left` is milliseconds until the turn is played automatically, or null. */
export type ServerMessage =
  | { t: "sync"; you: number; room: RoomView; game: GameView | null; left: number | null }
  | { t: "room"; you: number; room: RoomView; left: number | null }
  | { t: "steps"; steps: GameStep[]; left: number | null }
  | { t: "no"; why: string };
