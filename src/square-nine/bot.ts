/**
 * Computer player. It weighs every possible swap using only cards that anyone at the
 * table can see; it never reads a face-down card or the draw pile.
 */
import { type Card, randomInt, rank, shuffle, type Source } from "../cards.ts";
import { type Cell, downs, fullDeck, type Game, PENALTY, val } from "./engine.ts";

interface Odds {
  /** Unseen cards left, by rank. */
  n: Map<string, number>;
  total: number;
  mean: number;
}

type Plan = { gain: number; refuse: false; i: number } | { gain: number; refuse: true; i: number | null };

function odds(g: Game): Odds {
  const n = new Map<string, number>();
  let total = 0;
  const count = (c: Card, by: number) => {
    n.set(rank(c), (n.get(rank(c)) ?? 0) + by);
    total += by;
  };
  for (const c of fullDeck(g.players.length)) count(c, 1);
  for (const c of g.disc) count(c, -1);
  if (g.held) count(g.held.c, -1);
  for (const p of g.players) for (const x of p.g) if (x?.up) count(x.c, -1);
  let sum = 0;
  for (const [r, k] of n) sum += k * val(r + "H");
  return { n, total: Math.max(total, 1), mean: total > 0 ? sum / total : 6 };
}

/** Expected score of a grid, with credit for columns that are one card from clearing. */
function worth(g: Game, grid: Cell[], o: Odds): number {
  const hopeful = g.skill === "sharp" && g.out === null;
  let t = 0;
  for (let c = 0; c < 3; c++) {
    const col = [grid[c], grid[c + 3], grid[c + 6]].filter((x) => x != null);
    if (!col.length) continue;
    const up = col.filter((x) => x.up).map((x) => x.c);
    if (up.length === 3 && up.every((x) => rank(x) === rank(up[0]!))) continue;
    const sum = up.reduce((a, x) => a + val(x), 0) + (3 - up.length) * o.mean;
    t += sum;
    if (!hopeful) continue;
    for (const r of new Set(up.map(rank))) {
      if (up.filter((x) => rank(x) === r).length === 2 && val(r + "H") > 0) {
        t -= sum * Math.min(0.6, (o.n.get(r) ?? 0) * 0.14);
      }
    }
  }
  return t;
}

/** Bonus or malus for a move that turns up the last card. */
function goingOut(g: Game, grid: Cell[], t: number, o: Odds): number {
  if (g.out !== null || g.skill !== "sharp" || grid.some((x) => x && !x.up)) return 0;
  const best = Math.min(...g.players.filter((_, i) => i !== g.turn).map((p) => worth(g, p.g, o)));
  return t < best - 3 ? 6 : -5 - PENALTY;
}

function plan(g: Game, c: Card, canRefuse: boolean, o: Odds): Plan {
  const p = g.players[g.turn]!;
  const now = worth(g, p.g, o);
  const fuzz = () => (g.skill === "sharp" ? 0 : (randomInt(1000) / 1000 - 0.5) * 7);
  let best: Plan = { gain: -Infinity, refuse: false, i: 0 };
  p.g.forEach((x, i) => {
    if (!x) return;
    const grid = p.g.slice();
    grid[i] = { c, up: true };
    const t = worth(g, grid, o);
    const gain = now - t + (x.up ? 0 : 0.3) + goingOut(g, grid, t, o) + fuzz();
    if (gain > best.gain) best = { gain, refuse: false, i };
  });
  if (!canRefuse) return best;
  const d = downs(p);
  let gain = d.length ? 0.6 : 0;
  if (d.length === 1) gain += goingOut(g, p.g.map((x) => x && { c: x.c, up: true }), now, o);
  if (gain < best.gain) return best;
  // Prefer to leave alone a face-down card that sits under a pair.
  const loose = d.filter((i) => {
    const k = [i % 3, (i % 3) + 3, (i % 3) + 6].flatMap((j) => (p.g[j]?.up ? [rank(p.g[j].c)] : []));
    return !(k.length === 2 && k[0] === k[1]);
  });
  const pool = loose.length ? loose : d;
  return { gain, refuse: true, i: pool.length ? pool[randomInt(pool.length)]! : null };
}

export function chooseSource(g: Game): Source {
  const o = odds(g);
  const known = plan(g, g.disc.at(-1)!, false, o).gain;
  let blind = 0;
  for (const [r, k] of o.n) if (k > 0) blind += (k / o.total) * plan(g, r + "H", true, o).gain;
  return known > blind ? "disc" : "draw";
}

export function choosePlay(g: Game): Plan {
  return plan(g, g.held!.c, g.held!.src === "draw", odds(g));
}

export function chooseStart(g: Game): number {
  return shuffle(downs(g.players[g.turn]!))[0]!;
}
