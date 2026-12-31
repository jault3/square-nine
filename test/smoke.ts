/**
 * Starts the real local server (`cf dev`) and plays the first turns of a game over HTTP and
 * WebSockets. The other tests use a stand-in runtime; this one checks that Cloudflare's agrees.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { ServerMessage } from "../src/protocol.ts";

const PORT = 8799;
const HOST = `http://localhost:${PORT}`;
const server = spawn("npx", ["cf", "dev", "--port", String(PORT)], {
  detached: true,
  stdio: ["ignore", "inherit", "inherit"],
});

async function until<T>(what: string, f: () => T | Promise<T>, ms = 15_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
    assert.equal(server.exitCode, null, "the server stopped");
    await new Promise((r) => setTimeout(r, 50));
  }
}

const post = (path: string, name: string, origin = HOST) =>
  fetch(HOST + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({ name }),
  });
const cookieOf = (r: Response) => r.headers.get("Set-Cookie")!.split(";")[0]!;

async function connect(code: string, cookie: string) {
  const got: ServerMessage[] = [];
  // Node's WebSocket accepts headers, which browsers don't allow.
  const ws = new WebSocket(`${HOST.replace("http", "ws")}/api/rooms/${code}/ws`, {
    headers: { Cookie: cookie, Origin: HOST },
  } as never);
  ws.addEventListener("message", (e) => got.push(JSON.parse(String(e.data)) as ServerMessage));
  await once(ws, "open");
  const game = () => {
    for (const m of got.toReversed()) {
      if (m.t === "sync" && m.game) return m.game;
      if (m.t === "steps") return m.steps.at(-1)!.v;
    }
    return null;
  };
  return { ws, game, say: (m: object) => ws.send(JSON.stringify(m)) };
}

async function play() {
  await until("the server", () => fetch(HOST).then((r) => r.ok, () => false), 90_000);

  const page = await fetch(`${HOST}/r/ABCD2345`);
  assert.match(await page.text(), /<title>Square Nine<\/title>/);
  assert.match(page.headers.get("Content-Security-Policy") ?? "", /default-src 'none'/);
  for (const file of ["/app.js", "/table.js", "/dom.js", "/styles.css", "/fonts/figtree.woff"]) {
    assert.equal((await fetch(HOST + file)).status, 200, file);
  }

  assert.equal((await fetch(`${HOST}/api/rooms/ABCD2345`)).status, 404);
  assert.equal((await post("/api/rooms", "Eve", "https://evil.example")).status, 403);

  const made = await post("/api/rooms", "Ann");
  assert.equal(made.status, 201);
  const { code } = (await made.json()) as { code: string };
  const joined = await post(`/api/rooms/${code}/join`, "Bob");
  assert.equal(joined.status, 201);

  const ann = await connect(code, cookieOf(made));
  const bob = await connect(code, cookieOf(joined));
  ann.say({ t: "start" });
  await until("the deal", () => ann.game() && bob.game());
  assert.deepEqual(ann.game()!.players.flatMap((p) => p.g), Array(18).fill(0), "every card starts hidden");

  for (const [who, seat] of [[ann, 0], [bob, 1]] as const) {
    await until(`seat ${seat}'s turn`, () => who.game()!.turn === seat);
    who.say({ t: "flip", i: 0 });
    who.say({ t: "flip", i: 4 });
    await until("two cards up", () => who.game()!.players[seat]!.g.filter(Boolean).length === 2);
  }
  await until("the first turn", () => ann.game()!.phase === "choose" && ann.game()!.turn === 0);

  bob.say({ t: "take", src: "draw" });
  ann.say({ t: "take", src: "draw" });
  await until("a drawn card", () => ann.game()!.held);
  ann.say({ t: "swap", i: 8 });
  await until("the turn to pass", () => bob.game()!.turn === 1 && typeof bob.game()!.players[0]!.g[8] === "string");
  assert.deepEqual(ann.game(), bob.game(), "both players see the same table");

  // Dropping out and coming back keeps the seat and the game.
  ann.ws.close();
  const back = await connect(code, cookieOf(made));
  await until("the game after reconnecting", () => back.game());
  assert.deepEqual(back.game(), bob.game());
}

let failed: unknown;
try {
  await play();
  console.log("Smoke test passed.");
} catch (e) {
  failed = e;
  console.error(e);
}
try { process.kill(-server.pid!, "SIGTERM"); } catch {}
process.exit(failed ? 1 : 0);
