import assert from "node:assert/strict";
import { test } from "node:test";
import { choose } from "../../src/garbage/bot.ts";
import { champion, downs, fullDeck, type Game, newGame, type Wild } from "../../src/garbage/engine.ts";
import type { Step } from "../../src/garbage/protocol.ts";
import { act, runBots, timeout, view } from "../../src/garbage/table.ts";

const seats = (bots: boolean[]) => bots.map((bot, i) => ({ name: `P${i}`, bot }));

test("a view never holds a face-down card or the draw pile", () => {
  const g = newGame(seats([false, false, false]), "J");
  for (const p of g.players) for (const x of p.g) x.c = "SECRET";
  g.draw = g.draw.map(() => "SECRET");
  g.disc = ["SECRET", "5H"];
  const v = view(g);
  assert.ok(!JSON.stringify(v).includes("SECRET"));
  assert.equal(v.disc, "5H");
  assert.equal(v.draw, g.draw.length);
  assert.deepEqual(Object.keys(v).sort(),
    ["champion", "disc", "draw", "held", "phase", "players", "round", "spots", "turn", "usable", "wild", "won"]);
});

test("the computer never looks at a hidden card", () => {
  for (let k = 0; k < 50; k++) {
    const g = newGame(seats([false, true]), "J");
    for (let i = 0; i < k % 8; i++) timeout(g);
    if (g.phase === "over") continue;
    // Choosing must work even when reading a face-down card or the draw pile would fail.
    const trap = (o: object, key: string) => Object.defineProperty(o, key, { get: () => assert.fail("peeked") });
    for (const p of g.players) for (const x of p.g) if (!x.up) trap(x, "c");
    trap(g, "draw");
    const held = k % 2 ? "JH" : null;
    g.phase = held ? "place" : "choose";
    g.held = held;
    assert.equal(choose(g).t, held ? "place" : "take");
  }
});

test("nobody can act out of turn or illegally, and a refused move changes nothing", () => {
  const g = newGame(seats([false, false]), "J");
  const before = JSON.stringify(g);
  assert.equal(act(g, 1, { t: "take", src: "draw" }), null);
  assert.equal(act(g, 0, { t: "take", src: "disc" }), null);
  assert.equal(act(g, 0, { t: "place", i: 0 }), null);
  assert.equal(act(g, 0, { t: "swap", i: 0 }), null);
  assert.equal(act(g, 1, { t: "again" }), null);
  assert.equal(JSON.stringify(g), before);
});

test("a card with nowhere to go ends the turn by itself", () => {
  const g = newGame(seats([false, false]), "J");
  g.draw.push("QH");
  const steps = act(g, 0, { t: "take", src: "draw" })!;
  assert.deepEqual(steps.map((s) => s.e), [{ t: "take", p: 0, src: "draw", c: "QH" }, { t: "toss", p: 0, c: "QH" }]);
  assert.equal(steps[0]!.v.held, "QH");
  assert.equal(steps[1]!.v.disc, "QH");
  assert.equal(g.turn, 1);
});

function checkSteps(g: Game, steps: Step[]) {
  for (const { e, v } of steps) {
    if (e.t === "take") assert.equal(v.held, e.c);
    if (e.t === "toss") assert.equal(v.disc, e.c);
    if (e.t === "place") {
      assert.equal(v.players[e.p]!.g[e.i], e.c);
      assert.equal(v.held ?? v.disc, e.up);
    }
  }
  const cards = [...g.draw, ...g.disc, ...(g.held ? [g.held] : []), ...g.players.flatMap((p) => p.g.map((x) => x.c))];
  // Layouts get shorter, but the whole deck is dealt afresh each round.
  assert.deepEqual(cards.sort(), fullDeck(g.players.length).sort(), "no card is lost or copied");
}

test("whole games finish, at every size and with every wild", () => {
  for (const n of [2, 3, 4]) {
    for (const wild of ["J", "K", "none"] satisfies Wild[]) {
      for (let k = 0; k < 10; k++) {
        // Seat 0 is a person whose turns always time out.
        const g = newGame(seats(Array.from({ length: n }, (_, i) => i > 0)), wild);
        checkSteps(g, runBots(g));
        for (let turns = 0; ; ) {
          assert.ok(++turns < 20_000, "game never ends");
          if (g.phase !== "over") {
            checkSteps(g, timeout(g));
            continue;
          }
          assert.deepEqual(g.players.map((p) => !downs(p).length), g.players.map((_, i) => i === g.won));
          if (champion(g)) break;
          const sizes = g.players.map((p) => p.size);
          checkSteps(g, act(g, 0, { t: "again" })!);
          if (g.phase !== "over") assert.deepEqual(g.players.map((p) => p.size), sizes);
        }
        assert.equal(g.players[g.won!]!.size, 0);
        assert.ok(g.round >= 10);
      }
    }
  }
});
