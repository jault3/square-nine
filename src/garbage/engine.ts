/**
 * Garbage rules engine, also known as Trash. No I/O and no Cloudflare APIs, so it can be
 * tested on its own. Every mutating function returns false, and changes nothing, when the
 * move is illegal.
 */
import { type Card, deck, rank, RANKS, shuffle, type Source } from "../cards.ts";

/** Which rank can go in any spot. Houses differ, so the host chooses. */
export type Wild = "J" | "K" | "none";
export type Phase = "choose" | "place" | "over";

export interface Player {
  name: string;
  bot: boolean;
  /** Slot 0 is for the ace, slot 9 for the 10. */
  g: { c: Card; up: boolean }[];
  /** Cards in the next deal. Goes down by one with every round won; 0 wins the game. */
  size: number;
}

export interface Game {
  players: Player[];
  wild: Wild;
  round: number;
  starter: number;
  turn: number;
  tick: number;
  phase: Phase;
  draw: Card[];
  disc: Card[];
  held: Card | null;
  /** Who won the round that just ended. */
  won: number | null;
}

export const MAX_SIZE = 10;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 4;

/** Two players share one 52-card deck. Three or four use two. No jokers. */
export const fullDeck = (players: number): Card[] => (players > 2 ? [...deck(), ...deck()] : deck());

export const isWild = (g: Game, c: Card): boolean => rank(c) === g.wild;
export const downs = (p: Player): number[] => p.g.flatMap((x, i) => (x.up ? [] : [i]));
/** The round's winner had a single card, so they've won the whole game. */
export const champion = (g: Game): boolean => g.won !== null && g.players[g.won]!.size === 0;

const current = (g: Game): Player => g.players[g.turn]!;

/** Slots where the player whose turn it is may put this card. Uses only face-up cards. */
export function spots(g: Game, c: Card): number[] {
  const p = current(g);
  if (isWild(g, c)) return downs(p);
  const i = RANKS.indexOf(rank(c));
  const x = p.g[i];
  // Jacks, queens and kings fall off the end of every layout.
  return x && (!x.up || isWild(g, x.c)) ? [i] : [];
}

/** Whether the top discard may be taken. It must have somewhere to go. */
export function usable(g: Game): boolean {
  const top = g.disc.at(-1);
  return g.phase === "choose" && top !== undefined && spots(g, top).length > 0;
}

export function newGame(seats: { name: string; bot: boolean }[], wild: Wild): Game {
  if (seats.length < MIN_PLAYERS || seats.length > MAX_PLAYERS) throw new RangeError("Garbage needs 2 to 4 players");
  const g: Game = {
    players: seats.map((s) => ({ name: s.name, bot: s.bot, g: [], size: MAX_SIZE })),
    wild, round: 0, starter: seats.length - 1, turn: 0, tick: 0, phase: "over",
    draw: [], disc: [], held: null, won: null,
  };
  deal(g);
  return g;
}

/** Start the next round, or a new game if the last one has been won. */
export function deal(g: Game): boolean {
  if (g.phase !== "over") return false;
  if (champion(g)) {
    g.round = 0;
    for (const p of g.players) p.size = MAX_SIZE;
  }
  const n = g.players.length;
  g.round++;
  g.tick++;
  g.starter = (g.starter + 1) % n;
  g.turn = g.starter;
  g.draw = shuffle(fullDeck(n));
  g.disc = [];
  g.held = null;
  g.won = null;
  for (const p of g.players) p.g = Array.from({ length: p.size }, () => ({ c: g.draw.pop()!, up: false }));
  g.phase = "choose";
  return true;
}

export function take(g: Game, src: Source): boolean {
  if (g.phase !== "choose" || (src === "disc" && !usable(g))) return false;
  if (src === "draw" && !g.draw.length) {
    if (g.disc.length < 2) return false;
    const top = g.disc.pop()!;
    g.draw = shuffle(g.disc);
    g.disc = [top];
  }
  const c = g[src].pop();
  if (!c) return false;
  g.held = c;
  g.phase = "place";
  return true;
}

/** Put the held card in a slot and pick up what was there. Filling the last slot wins the round. */
export function place(g: Game, i: number): boolean {
  if (g.phase !== "place" || !g.held || !spots(g, g.held).includes(i)) return false;
  const p = current(g);
  const old = p.g[i]!.c;
  p.g[i] = { c: g.held, up: true };
  g.held = old;
  if (!downs(p).length) {
    g.disc.push(old);
    g.held = null;
    g.won = g.turn;
    p.size--;
    g.tick++;
    g.phase = "over";
  }
  return true;
}

/** End the turn. Only allowed when the held card has nowhere to go. */
export function toss(g: Game): boolean {
  if (g.phase !== "place" || !g.held || spots(g, g.held).length) return false;
  g.disc.push(g.held);
  g.held = null;
  g.turn = (g.turn + 1) % g.players.length;
  g.tick++;
  g.phase = "choose";
  return true;
}
