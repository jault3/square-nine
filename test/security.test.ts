import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, isCode, MAX_NAME, newCode, newToken, readToken } from "../src/security.ts";

test("codes and tokens have the right shape and don't repeat", () => {
  const codes = Array.from({ length: 500 }, newCode);
  assert.ok(codes.every(isCode));
  assert.equal(new Set(codes).size, 500);
  assert.match(newToken(), /^[\w-]{43}$/);
  for (const bad of ["", "ABCD234", "ABCD23456", "abcd2345", "ABCD2340", "ABCD234\n"]) assert.ok(!isCode(bad), bad);
});

test("names are tidied, and tricks removed", () => {
  assert.equal(cleanName("  Ann   Lee "), "Ann Lee");
  assert.equal(cleanName("a\u202eb\u200bc\u0000d"), "abcd");
  assert.equal(cleanName("Zoë"), "Zoë");
  assert.equal(cleanName("李小龙"), "李小龙");
  assert.equal(cleanName("<b>x</b>"), "<b>x</b>", "kept as typed; the page shows it as text");
  assert.equal(Array.from(cleanName("x".repeat(100))!).length, MAX_NAME);
  assert.ok(cleanName("x" + "\u0315".repeat(50))!.length <= 3);
  for (const bad of ["", "   ", "\u200b", null, 5, {}, "x".repeat(201)]) assert.equal(cleanName(bad), null);
});

test("only a well-formed cookie for this room is read", () => {
  const t = newToken();
  const read = (cookie: string) => readToken(new Request("https://x.example", { headers: { Cookie: cookie } }), "ABCD2345");
  assert.equal(read(`a=1; __Host-sq9-ABCD2345=${t}`), t);
  assert.equal(read(`__Host-sq9-ZZZZ2345=${t}`), null);
  assert.equal(read(`sq9-ABCD2345=${t}`), null);
  assert.equal(read(`__Host-sq9-ABCD2345=${t}x`), null);
});
