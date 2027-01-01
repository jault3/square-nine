import assert from "node:assert/strict";
import { test } from "node:test";
import { deck, randomInt, shuffle } from "../src/cards.ts";

test("a deck has 52 different cards, and shuffling keeps them all", () => {
  const d = deck();
  assert.equal(new Set(d).size, 52);
  assert.deepEqual(shuffle(deck()).sort(), d.sort());
});

test("random numbers stay in range and hit every value", () => {
  const seen = new Set(Array.from({ length: 2000 }, () => randomInt(9)));
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});
