import assert from "node:assert/strict";
import { test } from "node:test";
import * as e from "../../src/garbage/engine.ts";

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, bot: false }));

/** Cards for a layout. A leading "-" means face down. */
const layout = (cards: string) => cards.split(" ").map((c) => ({ c: c.replace("-", ""), up: !c.startsWith("-") }));

/** A two-player game where player 0 is about to draw `next`, with player 0's layout set by hand. */
function game(mine: string, next: string, wild: e.Wild = "J"): e.Game {
  const g = e.newGame(people(2), wild);
  g.players[0]!.g = layout(mine);
  g.players[0]!.size = g.players[0]!.g.length;
  g.draw.push(next);
  return g;
}
const shown = (g: e.Game) => g.players[0]!.g.map((x) => (x.up ? x.c : "-")).join(" ");

test("everyone gets ten cards face down, and the first player has to draw", () => {
  for (const [n, cards] of [[2, 52], [3, 104], [4, 104]] as const) {
    const g = e.newGame(people(n), "J");
    assert.equal(e.fullDeck(n).length, cards);
    assert.ok(g.players.every((p) => p.g.length === 10 && p.g.every((x) => !x.up)));
    assert.equal(g.draw.length, cards - 10 * n);
    assert.equal(g.turn, 0);
    assert.equal(e.take(g, "disc"), false);
    assert.ok(e.take(g, "draw"));
  }
});

test("a card goes only in its own spot, and the card there is picked up", () => {
  const g = game("-5H -KH -9H", "2C");
  e.take(g, "draw");
  assert.deepEqual(e.spots(g, "2C"), [1]);
  assert.equal(e.place(g, 0), false);
  assert.ok(e.place(g, 1));
  assert.equal(shown(g), "- 2C -");
  assert.equal(g.held, "KH");
  assert.equal(g.turn, 0, "the turn goes on");
  assert.equal(e.place(g, 0), false, "a king isn't wild here");
  assert.ok(e.toss(g));
  assert.deepEqual(g.disc, ["KH"]);
  assert.equal(g.turn, 1);
});

test("a card that fits can't be thrown away", () => {
  const g = game("-5H -KH", "AC");
  e.take(g, "draw");
  assert.equal(e.toss(g), false);
});

test("filled spots, high cards and court cards are garbage", () => {
  const g = game("AH -KH -9H", "4C");
  for (const c of ["AS", "4C", "10D", "QH", "KS"]) assert.deepEqual(e.spots(g, c), [], c);
});

test("a wild fits any face-down spot, and comes back when the real card turns up", () => {
  const g = game("AH -5H -2C", "JC");
  e.take(g, "draw");
  assert.deepEqual(e.spots(g, g.held!), [1, 2]);
  e.place(g, 1);
  assert.equal(shown(g), "AH JC -");
  assert.ok(e.toss(g), "the 5 that came out is too high");
  g.turn = 0;
  g.draw.push("2D");
  e.take(g, "draw");
  assert.ok(e.place(g, 1));
  assert.equal(g.held, "JC");
  assert.deepEqual(e.spots(g, "JC"), [2]);
});

test("the host's choice decides what is wild", () => {
  const wild = (w: e.Wild) => ["J", "Q", "K"].filter((r) => e.spots(game("-5H -KH", "AC", w), `${r}H`).length);
  assert.deepEqual(wild("J"), ["J"]);
  assert.deepEqual(wild("K"), ["K"]);
  assert.deepEqual(wild("none"), []);
});

test("the discard can be taken only when it fits", () => {
  const g = game("AH -5H -2C", "QC");
  g.disc = ["AS"];
  assert.equal(e.take(g, "disc"), false);
  g.disc = ["AS", "3S"];
  assert.ok(e.take(g, "disc"));
  assert.equal(g.held, "3S");
});

test("filling the last spot ends the round at once, and only the winner loses a card", () => {
  const g = game("AH 2S -5H", "3C");
  e.take(g, "draw");
  e.place(g, 2);
  assert.equal(g.phase, "over");
  assert.equal(g.won, 0);
  assert.equal(e.champion(g), false);
  assert.equal(e.take(g, "draw"), false, "no extra turns");
  assert.ok(e.deal(g));
  assert.deepEqual(g.players.map((p) => p.g.length), [2, 10]);
  assert.equal(g.turn, 1, "the next player starts");
});

test("winning with one card wins the game, and the next one starts afresh", () => {
  const g = game("-5H", "JC");
  g.round = 12;
  e.take(g, "draw");
  e.place(g, 0);
  assert.ok(e.champion(g));
  e.deal(g);
  assert.equal(g.round, 1);
  assert.deepEqual(g.players.map((p) => p.g.length), [10, 10]);
});

test("the discards are shuffled back in when the draw pile runs out", () => {
  const g = e.newGame(people(2), "J");
  g.disc = [...g.draw.splice(0), "KH"];
  const n = g.disc.length;
  assert.ok(e.take(g, "draw"));
  assert.deepEqual(g.disc, ["KH"]);
  assert.equal(g.draw.length, n - 2);
});
