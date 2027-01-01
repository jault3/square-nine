import assert from "node:assert/strict";
import { test } from "node:test";
import { fullDeck, type Game, newGame, showing, type Skill } from "../../src/square-nine/engine.ts";
import type { Step } from "../../src/square-nine/protocol.ts";
import { act, runBots, timeout, view } from "../../src/square-nine/table.ts";

const seats = (bots: boolean[]) => bots.map((bot, i) => ({ name: `P${i}`, bot }));

test("a view never holds a face-down card or the draw pile", () => {
  const g = newGame(seats([false, false, false]), "sharp");
  // Give every hidden card a marker no real card has, then look for it.
  for (const p of g.players) for (const x of p.g) x!.c = "SECRET";
  g.draw = g.draw.map(() => "SECRET");
  g.disc = ["SECRET", "5H"];
  const v = view(g);
  assert.ok(!JSON.stringify(v).includes("SECRET"));
  assert.equal(v.disc, "5H");
  assert.equal(v.draw, g.draw.length);
  assert.deepEqual(v.players[0]!.g, Array(9).fill(0));
  assert.deepEqual(Object.keys(v).sort(), ["disc", "draw", "held", "out", "phase", "players", "round", "turn"]);
});

test("nobody can act out of turn or illegally, and a refused move changes nothing", () => {
  const g = newGame(seats([false, false]), "sharp");
  const before = JSON.stringify(g);
  assert.equal(act(g, 1, { t: "flip", i: 0 }), null);
  assert.equal(act(g, 0, { t: "take", src: "draw" }), null);
  assert.equal(act(g, 0, { t: "swap", i: 0 }), null);
  assert.equal(act(g, 0, { t: "refuse", i: 0 }), null);
  assert.equal(act(g, 0, { t: "back" }), null);
  assert.equal(act(g, 1, { t: "again" }), null);
  assert.equal(JSON.stringify(g), before);
});

/** Everything a step reveals must already be face up in that step's own view. */
function checkSteps(g: Game, steps: Step[]) {
  for (const { e, v } of steps) {
    if (e.t === "swap") {
      assert.equal(v.disc, e.old);
      assert.equal(v.players[e.p]!.g[e.i], e.c);
    }
    if (e.t === "refuse") {
      assert.equal(v.disc, e.c);
      if (e.i !== null) assert.equal(v.players[e.p]!.g[e.i], e.up);
    }
  }
  const cards = g.draw.length + g.disc.length + (g.held ? 1 : 0) + g.players.reduce((t, p) => t + p.g.filter(Boolean).length, 0);
  assert.equal(cards, fullDeck(g.players.length).length, "no card is lost or copied");
}

test("complete games finish with correct scores, at every size and skill", () => {
  for (const n of [2, 3, 4]) {
    for (const skill of ["relaxed", "sharp"] satisfies Skill[]) {
      for (let k = 0; k < 60; k++) {
        // Seat 0 is a person whose turns always time out.
        const g = newGame(seats(Array.from({ length: n }, (_, i) => i > 0)), skill);
        const last: number[] = [];
        let guard = 0;
        checkSteps(g, runBots(g));
        while (g.phase !== "over") {
          assert.ok(++guard < 500, "game never ends");
          const steps = timeout(g);
          checkSteps(g, steps);
          for (const { e, v } of steps) if (e.t === "next" && v.out !== null) last.push(e.p);
        }
        // The first entry is the turn that ended on going out, then one for everybody else.
        assert.equal(last[0], g.out);
        assert.deepEqual([...last].sort(), Array.from({ length: n }, (_, i) => i));
        const raw = g.players.map(showing);
        g.players.forEach((p, i) => {
          const beaten = i === g.out && raw.some((x) => x < raw[i]!);
          assert.equal(p.pen, beaten ? 5 : 0);
          assert.equal(p.score, raw[i]! + p.pen);
          assert.equal(p.total, p.score);
        });
      }
    }
  }
});

test("sharp computers beat relaxed play over many rounds", () => {
  const average = (skill: Skill) => {
    let t = 0;
    for (let k = 0; k < 300; k++) {
      const g = newGame(seats([false, true]), skill);
      runBots(g);
      while (g.phase !== "over") timeout(g);
      t += g.players[0]!.score;
    }
    return t / 300;
  };
  assert.ok(average("sharp") < average("relaxed"));
});
