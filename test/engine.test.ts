import assert from "node:assert/strict";
import { test } from "node:test";
import * as e from "../src/engine.ts";

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, bot: false }));
const up = (cards: (string | null)[]): e.Cell[] => cards.map((c) => (c ? { c, up: true } : null));
const EMPTY = Array<null>(8).fill(null);

/** A two-player game in play, with grids set by hand. */
function game(a: e.Cell[], b: e.Cell[]): e.Game {
  const g = e.newGame(people(2), "sharp");
  g.players[0]!.g = a;
  g.players[1]!.g = b;
  g.phase = "choose";
  g.turn = 0;
  g.disc = ["2C"];
  return g;
}

test("card values", () => {
  const want = { AH: 1, "2C": 2, "10S": 10, JD: 10, QH: 20, KS: 0, XH: -5 };
  for (const [c, v] of Object.entries(want)) assert.equal(e.val(c), v, c);
});

test("two players share one deck; three or four use two", () => {
  assert.equal(e.fullDeck(2).length, 54);
  assert.equal(e.fullDeck(2).filter((c) => e.rank(c) === "X").length, 2);
  assert.equal(e.fullDeck(3).length, 108);
  assert.equal(e.fullDeck(4).length, 108);
});

test("everyone turns up two cards before the first discard", () => {
  const g = e.newGame(people(2), "sharp");
  assert.equal(g.disc.length, 0);
  assert.equal(e.take(g, "draw"), false);
  for (const seat of [0, 1]) {
    assert.equal(g.turn, seat);
    assert.ok(e.turnUp(g, 0));
    assert.equal(e.turnUp(g, 0), false, "same card twice");
    assert.ok(e.turnUp(g, 4));
    assert.equal(e.turnUp(g, 5), false, "a third card");
    e.setupNext(g);
  }
  assert.equal(g.phase, "choose");
  assert.equal(g.disc.length, 1);
});

test("the discard must be swapped in, but can be put back first", () => {
  const g = e.newGame(people(2), "sharp");
  g.phase = "choose";
  g.disc = ["5H"];
  assert.ok(e.take(g, "disc"));
  assert.equal(e.refuse(g, 0), false);
  assert.ok(e.putBack(g));
  assert.deepEqual(g.disc, ["5H"]);
  assert.ok(e.take(g, "draw"));
  assert.equal(e.putBack(g), false);
});

test("refusing a drawn card turns one over, unless everything is face up", () => {
  const g = game(up(["5H", ...EMPTY]), up(["6H", ...EMPTY]));
  e.take(g, "draw");
  assert.equal(e.refuse(g, 0), false, "already face up");
  assert.ok(e.refuse(g, null));

  const h = e.newGame(people(2), "sharp");
  h.phase = "choose";
  e.take(h, "draw");
  assert.equal(e.refuse(h, null), false, "a card must be turned over");
  assert.ok(e.refuse(h, 3));
  assert.ok(h.players[0]!.g[3]!.up);
});

test("a matching column clears, and other columns don't", () => {
  const g = game(up(["7H", "2S", "3S", "7C", "2D", "4S", "9S", "5C", "6C"]), up(["6H", ...EMPTY]));
  g.held = { c: "7D", src: "draw" };
  g.phase = "place";
  assert.ok(e.swap(g, 6));
  assert.deepEqual(e.matched(g.players[0]!), [0]);
  e.settle(g);
  assert.deepEqual([0, 3, 6].map((i) => g.players[0]!.g[i]), [null, null, null]);
  assert.equal(e.showing(g.players[0]!), 2 + 3 + 2 + 4 + 5 + 6);
});

test("three jokers clear like any column, giving up their -15", () => {
  const g = game(up(["XH", "2S", null, "XS", null, null, "9S", null, null]), up(["6H", ...EMPTY]));
  g.held = { c: "XH", src: "draw" };
  g.phase = "place";
  e.swap(g, 6);
  e.settle(g);
  assert.equal(e.showing(g.players[0]!), 2);
});

test("whoever goes out never gets another turn; everyone else gets exactly one", () => {
  const g = e.newGame(people(4), "sharp");
  g.phase = "choose";
  g.turn = 1;
  g.disc = ["2C"];
  g.players[1]!.g = [{ c: "4H", up: false }, ...EMPTY];
  const order: number[] = [];
  while (g.phase !== "over") {
    order.push(g.turn);
    e.take(g, "draw");
    e.refuse(g, e.downs(g.players[g.turn]!)[0] ?? null);
    e.settle(g);
  }
  assert.deepEqual(order, [1, 2, 3, 0]);
});

/** Player 0 goes out holding `a`; player 1 ends on `b`. */
function finish(a: string, b: string) {
  const g = game([{ c: a, up: false }, ...EMPTY], up([b, ...EMPTY]));
  for (let k = 0; k < 2; k++) {
    g.draw.push("KH");
    e.take(g, "draw");
    e.refuse(g, e.downs(g.players[g.turn]!)[0] ?? null);
    e.settle(g);
  }
  assert.equal(g.phase, "over");
  return g.players.map((p) => [p.score, p.pen]);
}

test("going out without the lowest score adds 5; a tie is safe", () => {
  assert.deepEqual(finish("9H", "4H"), [[14, 5], [4, 0]]);
  assert.deepEqual(finish("4S", "4H"), [[4, 0], [4, 0]]);
  assert.deepEqual(finish("2S", "4H"), [[2, 0], [4, 0]]);
  assert.deepEqual(finish("KS", "XH"), [[5, 5], [-5, 0]]);
});

test("the discards are shuffled back in when the draw pile runs out", () => {
  const g = e.newGame(people(2), "sharp");
  g.phase = "choose";
  g.disc = [...g.draw.splice(0), "5H"];
  const n = g.disc.length;
  assert.ok(e.take(g, "draw"));
  assert.deepEqual(g.disc, ["5H"]);
  assert.equal(g.draw.length, n - 2);
});

test("random numbers stay in range and hit every value", () => {
  const seen = new Set(Array.from({ length: 2000 }, () => e.randomInt(9)));
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});
