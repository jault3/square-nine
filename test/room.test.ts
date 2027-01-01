import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { fakeLimit, fakeRooms, type FakeSocket, idle } from "./support/runtime.ts";
import type { GameId, ServerMessage } from "../src/protocol.ts";

// Loaded late so that the stand-in runtime is in place first.
const { default: worker, Room } = await import("../src/index.ts");
const { ROOM_TTL, TURN_OFFLINE, TURN_ONLINE } = await import("../src/room.ts");

const HOST = "https://nine.example";
type Env = Parameters<typeof worker.fetch>[1];
let rooms: ReturnType<typeof fakeRooms>;
let env: Env;

beforeEach(() => {
  rooms = fakeRooms(Room);
  env = { CREATE_LIMIT: fakeLimit(100), ROOM_LIMIT: fakeLimit(1000) } as unknown as Env;
});

interface Options { method?: string; body?: unknown; cookie?: string; origin?: string | null; headers?: Record<string, string> }
function call(path: string, o: Options = {}): Promise<Response & { webSocket?: FakeSocket }> {
  const headers = new Headers(o.headers);
  if (o.origin !== null) headers.set("Origin", o.origin ?? HOST);
  if (o.cookie) headers.set("Cookie", o.cookie);
  if (o.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const init: RequestInit = { method: o.method ?? (o.body === undefined ? "GET" : "POST"), headers };
  if (o.body !== undefined) init.body = typeof o.body === "string" ? o.body : JSON.stringify(o.body);
  return worker.fetch(new Request(HOST + path, init) as never, env, { exports: { Room: rooms } } as never) as never;
}
const cookieOf = (r: Response) => r.headers.get("Set-Cookie")!.split(";")[0]!;

async function create(name = "Ann", kind: GameId = "square-nine") {
  const r = await call("/api/rooms", { body: { kind, name } });
  assert.equal(r.status, 201);
  return { code: ((await r.json()) as { code: string }).code, cookie: cookieOf(r) };
}
async function join(code: string, name = "Bob") {
  const r = await call(`/api/rooms/${code}/join`, { body: { name } });
  return { status: r.status, cookie: r.status === 201 ? cookieOf(r) : "" };
}
async function connect(code: string, cookie: string) {
  const r = await call(`/api/rooms/${code}/ws`, { cookie, headers: { Upgrade: "websocket" } });
  assert.equal(r.status, 101);
  const ws = r.webSocket!;
  await idle();
  return {
    ws,
    all: () => ws.received.map((x) => JSON.parse(x) as ServerMessage),
    last: () => JSON.parse(ws.received.at(-1)!) as ServerMessage,
    sync: () => ws.received.map((x) => JSON.parse(x) as ServerMessage).findLast((m) => m.t === "sync")!,
    async say(m: unknown) {
      ws.send(typeof m === "string" ? m : JSON.stringify(m));
      await idle();
    },
  };
}
/** Ann (host) and Bob, connected and playing. */
async function table(kind?: GameId) {
  const a = await create("Ann", kind);
  const b = await join(a.code);
  const ann = await connect(a.code, a.cookie);
  const bob = await connect(a.code, b.cookie);
  await ann.say({ t: "start" });
  return { ...a, bobCookie: b.cookie, ann, bob };
}
const stored = (code: string) => rooms.live.get(code)!.ctx.storage;
const state = (code: string) => stored(code).data.get("room") as {
  kind?: GameId;
  wild?: string;
  seats: { name: string; bot: boolean; hash?: string }[];
  game: { turn: number; phase: string; draw: string[]; players: { bot: boolean; g: { c: string; up: boolean }[] }[] } | null;
};

test("creating a game sets a locked-down cookie and stores only a hash", async () => {
  const r = await call("/api/rooms", { body: { kind: "square-nine", name: "Ann" } });
  const cookie = r.headers.get("Set-Cookie")!;
  assert.match(cookie, /^__Host-sq9-[2-9A-Z]{8}=[\w-]{43}; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/);
  const { code } = (await r.json()) as { code: string };
  const token = cookie.split("=")[1]!.split(";")[0]!;
  assert.ok(!JSON.stringify(state(code)).includes(token));
  assert.match(state(code).seats[0]!.hash!, /^[0-9a-f]{64}$/);
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
});

test("other sites can't create, join or open a socket", async () => {
  const { code, cookie } = await create();
  for (const origin of ["https://evil.example", "null", null]) {
    assert.equal((await call("/api/rooms", { body: { name: "x" }, origin })).status, 403);
    assert.equal((await call(`/api/rooms/${code}/join`, { body: { name: "x" }, origin })).status, 403);
    assert.equal((await call(`/api/rooms/${code}/ws`, { cookie, origin, headers: { Upgrade: "websocket" } })).status, 403);
  }
});

test("a socket needs this room's own token", async () => {
  const { code } = await create();
  const other = await create();
  const up = { headers: { Upgrade: "websocket" } };
  assert.equal((await call(`/api/rooms/${code}/ws`, up)).status, 401);
  assert.equal((await call(`/api/rooms/${code}/ws`, { ...up, cookie: other.cookie })).status, 401);
  const forged = `__Host-sq9-${code}=${"A".repeat(43)}`;
  assert.equal((await call(`/api/rooms/${code}/ws`, { ...up, cookie: forged })).status, 401);
});

test("bad requests are turned away", async () => {
  const { code } = await create();
  assert.equal((await call("/api/rooms", { body: "{" })).status, 400);
  assert.equal((await call("/api/rooms", { body: { name: "x".repeat(600) } })).status, 400);
  assert.equal((await call("/api/rooms", { body: { kind: "garbage", name: " \u200b\u202e " } })).status, 400);
  for (const kind of [undefined, null, "poker", "toString", ["garbage"]]) {
    assert.equal((await call("/api/rooms", { body: { kind, name: "x" } })).status, 400, String(kind));
  }
  assert.equal((await call("/api/rooms", { body: '{"name":"x"}', headers: { "Content-Type": "text/plain" } })).status, 400);
  assert.equal((await call("/api/rooms")).status, 405);
  assert.equal((await call(`/api/rooms/${code}`, { body: {} })).status, 405);
  assert.equal((await call("/api/rooms/../../etc")).status, 404);
  assert.equal((await call("/api/rooms/ABCD2345")).status, 404);
  assert.equal((await call(`/api/rooms/${code}/nope`)).status, 404);
});

test("looking up a code that doesn't exist stores nothing", async () => {
  await call("/api/rooms/ABCD2345");
  assert.equal(stored("ABCD2345").data.size, 0);
  assert.equal(stored("ABCD2345").alarm, null);
});

test("rate limits apply", async () => {
  Object.assign(env, { CREATE_LIMIT: fakeLimit(1), ROOM_LIMIT: fakeLimit(1) });
  const { code } = await create();
  assert.equal((await call("/api/rooms", { body: { name: "x" } })).status, 429);
  assert.equal((await call(`/api/rooms/${code}`)).status, 200);
  assert.equal((await call(`/api/rooms/${code}`)).status, 429);
});

test("room info shows names but no secrets", async () => {
  const { code, cookie } = await create();
  const mine = await (await call(`/api/rooms/${code}`, { cookie })).json();
  assert.deepEqual(mine, { kind: "square-nine", you: true, playing: false, open: true, names: ["Ann"] });
  const theirs = await (await call(`/api/rooms/${code}`)).json();
  assert.deepEqual(theirs, { kind: "square-nine", you: false, playing: false, open: true, names: ["Ann"] });
});

test("a room holds four, names stay distinct, and nobody joins mid-game", async () => {
  const { code, cookie } = await create("Ann");
  assert.equal((await join(code, "ann")).status, 201);
  const ann = await connect(code, cookie);
  await ann.say({ t: "addBot" });
  await ann.say({ t: "addBot" });
  assert.deepEqual(ann.sync().room.seats.map((s) => s.name), ["Ann", "ann 2", "Ruby", "Otis"]);
  assert.equal((await join(code)).status, 409);
  await ann.say({ t: "remove", seat: 3 });
  await ann.say({ t: "start" });
  assert.equal((await join(code)).status, 409);
});

test("only the host runs the lobby", async () => {
  const { code, cookie } = await create();
  const bobSeat = await join(code);
  await connect(code, cookie);
  const bob = await connect(code, bobSeat.cookie);
  for (const m of [{ t: "start" }, { t: "addBot" }, { t: "remove", seat: 0 }, { t: "skill", skill: "relaxed" }, { t: "wild", wild: "K" }]) {
    await bob.say(m);
    assert.equal(bob.last().t, "no", m.t);
  }
  assert.equal(state(code).seats.length, 2);
  assert.equal(state(code).game, null);
});

test("a removed player is disconnected and can't return with the old token", async () => {
  const { code, cookie } = await create();
  const b = await join(code);
  const ann = await connect(code, cookie);
  const bob = await connect(code, b.cookie);
  await ann.say({ t: "remove", seat: 1 });
  assert.equal(bob.ws.closed?.code, 4001);
  assert.equal((await call(`/api/rooms/${code}/ws`, { cookie: b.cookie, headers: { Upgrade: "websocket" } })).status, 401);
});

test("no message to any player gives away a hidden card", async () => {
  const { code, ann, bob } = await table();
  // Rename every hidden card on the server to something traceable, then play on.
  const room = rooms.live.get(code)!.room as { s: NonNullable<unknown> & ReturnType<typeof state> };
  const g = room.s.game!;
  const hidden = new Set<string>();
  g.players.forEach((p, i) => p.g.forEach((x, k) => {
    x.c = `${2 + k}${"HD"[i]}#`;
    hidden.add(x.c);
  }));
  await ann.say({ t: "flip", i: 0 });
  await ann.say({ t: "flip", i: 1 });
  await bob.say({ t: "flip", i: 0 });
  const shown = new Set(["2H#", "3H#", "2D#"]);
  for (const who of [ann, bob]) {
    const text = who.ws.received.join("\n");
    for (const c of hidden) assert.equal(text.includes(`"${c}"`), shown.has(c), c);
  }
});

test("players act only for themselves", async () => {
  const { ann, bob, code } = await table();
  await bob.say({ t: "flip", i: 0 });
  assert.deepEqual(bob.last(), { t: "no", why: "You can't do that right now." });
  await bob.say({ t: "flip", i: 0, seat: 0, p: 0 });
  assert.ok(state(code).game!.players.every((p) => p.g.every((x) => !x.up)));
  await ann.say({ t: "flip", i: 0 });
  assert.equal(bob.last().t, "steps");
});

test("malformed, oversized and flooding messages are handled", async () => {
  const { ann, bob } = await table();
  for (const m of ["", "null", "[]", '{"t":"constructor"}', '{"t":"flip","i":9}', '{"t":"flip","i":-1}', '{"t":"flip","i":"0"}', '{"t":"swap","i":1.5}']) {
    await ann.say(m);
    assert.equal(ann.last().t, "no", m);
  }
  await ann.say(JSON.stringify({ t: "flip", i: 0, pad: "x".repeat(300) }));
  assert.equal(ann.ws.closed?.code, 1008);
  for (let i = 0; i < 40 && !bob.ws.closed; i++) await bob.say({ t: "back" });
  assert.equal(bob.ws.closed?.code, 1008);
});

test("a seat keeps at most three sockets", async () => {
  const { code, cookie } = await create();
  const socks = [];
  for (let i = 0; i < 5; i++) socks.push(await connect(code, cookie));
  assert.deepEqual(socks.map((s) => s.ws.closed?.code ?? null), [4009, 4009, null, null, null]);
});

test("a game survives hibernation and reconnecting", async () => {
  const { code, cookie, ann, bob } = await table();
  await ann.say({ t: "flip", i: 0 });
  rooms.hibernate(code);
  await ann.say({ t: "flip", i: 1 });
  assert.equal(bob.last().t, "steps");
  ann.ws.close();
  await idle();
  const m = bob.last();
  assert.ok(m.t === "room" && !m.room.seats[0]!.online && m.room.host === 1, "Bob hosts while Ann is away");
  const back = await connect(code, cookie);
  assert.equal(back.sync().you, 0);
  assert.equal(typeof back.sync().game!.players[0]!.g[0], "string");
  assert.equal(bob.last().t, "room", "others aren't resynced, so their animations carry on");
});

test("an idle turn is played automatically, sooner when the player is away", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const { code, ann, bob } = await table();
  const alarm = async () => {
    await rooms.getByName(code).alarm();
    await idle();
  };
  assert.equal(stored(code).alarm, 1_000_000 + TURN_ONLINE);
  await alarm();
  assert.equal(state(code).game!.turn, 0, "an early alarm does nothing");

  ann.ws.close();
  await idle();
  assert.equal(stored(code).alarm, 1_000_000 + TURN_OFFLINE);
  mock.timers.tick(TURN_OFFLINE);
  await alarm();
  assert.equal(state(code).game!.turn, 1);
  assert.ok(bob.all().some((m) => m.t === "steps" && m.steps.some(({ e }) => "auto" in e)));

  // With nobody connected the game waits.
  bob.ws.close();
  await idle();
  mock.timers.tick(TURN_ONLINE * 2);
  await alarm();
  assert.equal(state(code).game!.turn, 1);
});

test("leaving mid-game hands the seat to the computer; the last person out closes the room", async () => {
  const { code, ann, bob } = await table();
  await ann.say({ t: "leave" });
  assert.equal(ann.ws.closed?.code, 4001);
  const s = state(code);
  assert.ok(s.seats[0]!.bot && s.game!.players[0]!.bot && !s.seats[0]!.hash);
  assert.equal(s.game!.turn, 1, "the computer finished Ann's turn");
  await bob.say({ t: "leave" });
  assert.equal(stored(code).data.size, 0);
  assert.equal(stored(code).alarm, null);
});

test("an abandoned room deletes itself", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const { code } = await create();
  assert.equal(stored(code).alarm, 1_000_000 + ROOM_TTL);
  mock.timers.tick(ROOM_TTL);
  await rooms.getByName(code).alarm();
  assert.equal(stored(code).data.size, 0);
  assert.equal((await call(`/api/rooms/${code}`)).status, 404);
});

// ---- Garbage in the same rooms ----

test("a room plays the game it was made for, with the wild card the host picked", async () => {
  const { code, cookie } = await create("Ann", "garbage");
  assert.equal(((await (await call(`/api/rooms/${code}`)).json()) as { kind: string }).kind, "garbage");
  const ann = await connect(code, cookie);
  await ann.say({ t: "addBot" });
  await ann.say({ t: "wild", wild: "Q" });
  assert.equal(ann.last().t, "no");
  await ann.say({ t: "wild", wild: "K" });
  await ann.say({ t: "start" });
  const { game, room } = ann.sync();
  assert.ok(game && "wild" in game && game.wild === "K" && room.kind === "garbage");
  assert.deepEqual(game.players.map((p) => p.g), [Array(10).fill(0), Array(10).fill(0)]);
  await ann.say({ t: "wild", wild: "J" });
  assert.equal(ann.last().t, "no", "not once the game has started");
});

test("each game refuses the other's moves", async () => {
  const nine = await table();
  await nine.ann.say({ t: "place", i: 0 });
  assert.equal(nine.ann.last().t, "no");
  const garbage = await table("garbage");
  for (const m of [{ t: "flip", i: 0 }, { t: "back" }, { t: "swap", i: 0 }, { t: "refuse", i: null }, { t: "place", i: 10 }]) {
    await garbage.ann.say(m);
    assert.equal(garbage.ann.last().t, "no", m.t);
  }
  await garbage.bob.say({ t: "take", src: "draw" });
  assert.equal(garbage.bob.last().t, "no", "out of turn");
  await garbage.ann.say({ t: "take", src: "draw" });
  assert.equal(garbage.bob.last().t, "steps");
});

test("leaving and running out of time work in Garbage too", async (t) => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const { code, ann, bob } = await table("garbage");
  mock.timers.tick(TURN_ONLINE);
  await rooms.getByName(code).alarm();
  await idle();
  assert.equal(state(code).game!.turn, 1);
  await bob.say({ t: "leave" });
  assert.ok(state(code).game!.players[1]!.bot);
  assert.equal(state(code).game!.turn, 0, "the computer finished Bob's turn");
  await ann.say({ t: "take", src: "draw" });
  assert.equal(ann.last().t, "steps");
});

test("a game saved before there was a choice of games carries on as Square Nine", async () => {
  const { code, ann } = await table();
  const old = state(code);
  delete old.kind;
  delete old.wild;
  rooms.hibernate(code);
  await ann.say({ t: "flip", i: 0 });
  assert.equal(ann.last().t, "steps");
  assert.equal(state(code).kind, "square-nine");
});
