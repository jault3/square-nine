/**
 * Square Nine rules engine. No I/O and no Cloudflare APIs, so it can be tested on its own.
 *
 * A card is rank + suit, such as "10H". Jokers are "XH" and "XS".
 * Every mutating function returns false, and changes nothing, when the move is illegal.
 */
export type Card = string;
export type Cell = { c: Card; up: boolean } | null;
export type Skill = "relaxed" | "sharp";
export type Source = "draw" | "disc";
export type Phase = "setup" | "choose" | "place" | "settle" | "over";

export interface Player {
  name: string;
  bot: boolean;
  /** 3x3 grid, row by row. null is a cleared slot. */
  g: Cell[];
  total: number;
  score: number;
  /** Penalty already included in `score`. */
  pen: number;
}

export interface Game {
  players: Player[];
  skill: Skill;
  round: number;
  starter: number;
  turn: number;
  /** Goes up every time the turn passes, so timers can tell turns apart. */
  tick: number;
  phase: Phase;
  draw: Card[];
  disc: Card[];
  held: { c: Card; src: Source } | null;
  /** Who turned up all their cards first, or null. They never get another turn. */
  out: number | null;
  /** Turns left once someone is out. */
  left: number;
}

/** Added when the player who goes out isn't lowest. A tie for lowest is safe. */
export const PENALTY = 5;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const FACES: Record<string, number> = { X: -5, K: 0, A: 1, J: 10, Q: 20 };

export const rank = (c: Card): string => c.slice(0, -1);
export const val = (c: Card): number => FACES[rank(c)] ?? Number(rank(c));

/** Unbiased integer in [0, max), from the platform's cryptographic generator. */
export function randomInt(max: number): number {
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % max);
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return buf[0]! % max;
}

/** Fisher-Yates, in place. */
export function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Two players share one 54-card deck. Three or four use two. */
export const decksFor = (players: number): number => (players > 2 ? 2 : 1);

export function fullDeck(players: number): Card[] {
  const d: Card[] = [];
  for (let k = 0; k < decksFor(players); k++) {
    for (const s of "HDSC") for (const r of RANKS) d.push(r + s);
    d.push("XH", "XS");
  }
  return d;
}

export const downs = (p: Player): number[] => p.g.flatMap((x, i) => (x && !x.up ? [i] : []));
export const showing = (p: Player): number => p.g.reduce((t, x) => t + (x?.up ? val(x.c) : 0), 0);

/** Columns whose three cards are face up and share a rank. */
export function matched(p: Player): number[] {
  return [0, 1, 2].filter((c) => {
    const k = [p.g[c], p.g[c + 3], p.g[c + 6]];
    return k.every((x) => x?.up && rank(x.c) === rank(k[0]!.c));
  });
}

const current = (g: Game): Player => g.players[g.turn]!;

export function newGame(seats: { name: string; bot: boolean }[], skill: Skill): Game {
  if (seats.length < MIN_PLAYERS || seats.length > MAX_PLAYERS) throw new RangeError("Square Nine needs 2 to 4 players");
  const g: Game = {
    players: seats.map((s) => ({ name: s.name, bot: s.bot, g: [], total: 0, score: 0, pen: 0 })),
    skill, round: 0, starter: 0, turn: 0, tick: 0, phase: "over",
    draw: [], disc: [], held: null, out: null, left: 0,
  };
  deal(g);
  return g;
}

/** Start the next round, keeping totals. */
export function deal(g: Game): boolean {
  if (g.phase !== "over") return false;
  const n = g.players.length;
  g.round++;
  g.starter = (g.round - 1) % n;
  g.draw = shuffle(fullDeck(n));
  g.disc = [];
  g.held = null;
  g.out = null;
  g.left = 0;
  for (const p of g.players) {
    p.g = Array.from({ length: 9 }, () => ({ c: g.draw.pop()!, up: false }));
    p.score = 0;
    p.pen = 0;
    if (p.bot) for (const i of shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8]).slice(0, 2)) p.g[i]!.up = true;
  }
  g.phase = "setup";
  setupNext(g);
  return true;
}

/** Pass to the next player who still has starting cards to turn over, or begin play. */
export function setupNext(g: Game): boolean {
  if (g.phase !== "setup") return false;
  const n = g.players.length;
  g.tick++;
  for (let k = 0; k < n; k++) {
    const i = (g.starter + k) % n;
    if (downs(g.players[i]!).length > 7) {
      g.turn = i;
      return true;
    }
  }
  g.turn = g.starter;
  g.phase = "choose";
  g.disc.push(g.draw.pop()!);
  return true;
}

export function turnUp(g: Game, i: number): boolean {
  const x = current(g).g[i];
  if (g.phase !== "setup" || !x || x.up || downs(current(g)).length <= 7) return false;
  x.up = true;
  return true;
}

export function take(g: Game, src: Source): boolean {
  if (g.phase !== "choose") return false;
  if (src === "draw" && !g.draw.length) {
    if (g.disc.length < 2) return false;
    const top = g.disc.pop()!;
    g.draw = shuffle(g.disc);
    g.disc = [top];
  }
  const c = g[src].pop();
  if (!c) return false;
  g.held = { c, src };
  g.phase = "place";
  return true;
}

/** Change your mind about the discard. Never allowed for a drawn card. */
export function putBack(g: Game): boolean {
  if (g.phase !== "place" || g.held?.src !== "disc") return false;
  g.disc.push(g.held.c);
  g.held = null;
  g.phase = "choose";
  return true;
}

export function swap(g: Game, i: number): boolean {
  const x = current(g).g[i];
  if (g.phase !== "place" || !g.held || !x) return false;
  g.disc.push(x.c);
  current(g).g[i] = { c: g.held.c, up: true };
  g.held = null;
  g.phase = "settle";
  return true;
}

/** Throw away a drawn card and turn one over. `i` is null only when nothing is face down. */
export function refuse(g: Game, i: number | null): boolean {
  if (g.phase !== "place" || g.held?.src !== "draw") return false;
  const p = current(g);
  const d = downs(p);
  if (d.length ? i === null || !d.includes(i) : i !== null) return false;
  g.disc.push(g.held.c);
  g.held = null;
  if (i !== null) p.g[i]!.up = true;
  g.phase = "settle";
  return true;
}

function clearColumns(g: Game, p: Player): number {
  const m = matched(p);
  for (const c of m) {
    for (const i of [c, c + 3, c + 6]) {
      g.disc.push(p.g[i]!.c);
      p.g[i] = null;
    }
  }
  return m.length;
}

/** Clear matching columns, then pass the turn or end the round. */
export function settle(g: Game): boolean {
  if (g.phase !== "settle") return false;
  const n = g.players.length;
  clearColumns(g, current(g));
  g.tick++;
  if (g.out !== null) g.left--;
  else if (!downs(current(g)).length) {
    g.out = g.turn;
    g.left = n - 1;
  }
  if (g.out !== null && g.left <= 0) finish(g);
  else {
    g.turn = (g.turn + 1) % n;
    g.phase = "choose";
  }
  return true;
}

function finish(g: Game): void {
  for (const p of g.players) {
    for (const x of p.g) if (x) x.up = true;
    clearColumns(g, p);
    p.score = showing(p);
    p.pen = 0;
  }
  const o = g.out === null ? undefined : g.players[g.out];
  if (o && g.players.some((p) => p.score < o.score)) {
    o.pen = PENALTY;
    o.score += PENALTY;
  }
  for (const p of g.players) p.total += p.score;
  g.phase = "over";
}
