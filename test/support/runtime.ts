/**
 * A small stand-in for the Workers runtime, so the real Worker and Durable Object code can run
 * under `node --test` with nothing installed. It copies only the behaviour this project uses.
 * `npm run dev` runs the real thing.
 */
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "cloudflare:workers") return next(specifier, context);
    return {
      url: "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }",
      shortCircuit: true,
    };
  },
});

type Handler = (e: never) => void;

export class FakeSocket {
  readyState = 1;
  peer!: FakeSocket;
  tags: string[] = [];
  room: { webSocketMessage(ws: FakeSocket, m: string): Promise<void>; webSocketClose(ws: FakeSocket): Promise<void> } | null = null;
  received: string[] = [];
  closed: { code: number; reason: string } | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: ((code: number, reason: string) => void) | null = null;
  private attachment: unknown = null;

  serializeAttachment(v: unknown): void { this.attachment = structuredClone(v); }
  deserializeAttachment(): unknown { return structuredClone(this.attachment); }

  /** Called on the server's end to reach the browser, and the other way round. */
  send(data: string): void {
    if (this.readyState !== 1) throw new Error("closed");
    const to = this.peer;
    if (to.room) {
      pending.push(data === "ping" ? Promise.resolve(to.send("pong")) : to.room.webSocketMessage(to, data));
    } else {
      to.received.push(data);
      to.onmessage?.(data);
    }
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    const to = this.peer;
    to.readyState = 3;
    to.closed = { code, reason };
    to.onclose?.(code, reason);
    const server = this.room ? this : to;
    if (server.room) pending.push(server.room.webSocketClose(server));
  }
}

/** Handlers still running. `idle()` waits for them, and for any they start. */
export const pending: Promise<unknown>[] = [];
export async function idle(): Promise<void> {
  while (pending.length) await pending.shift();
}

class FakeStorage {
  data = new Map<string, unknown>();
  alarm: number | null = null;
  async get(k: string) { return structuredClone(this.data.get(k)); }
  async put(k: string, v: unknown) { this.data.set(k, structuredClone(v)); }
  async setAlarm(t: number) { this.alarm = t; }
  async deleteAlarm() { this.alarm = null; }
  async deleteAll() { this.data.clear(); }
}

class FakeState {
  storage = new FakeStorage();
  sockets: FakeSocket[] = [];
  ready: Promise<unknown> = Promise.resolve();
  room: FakeSocket["room"] = null;
  blockConcurrencyWhile(f: () => Promise<unknown>) { return (this.ready = f()); }
  setWebSocketAutoResponse() {}
  acceptWebSocket(ws: FakeSocket, tags: string[] = []) {
    ws.tags = tags;
    ws.room = this.room;
    this.sockets.push(ws);
  }
  getWebSockets(tag?: string) {
    this.sockets = this.sockets.filter((s) => s.readyState === 1);
    return this.sockets.filter((s) => tag === undefined || s.tags.includes(tag));
  }
}

class UpgradeResponse extends Response {
  webSocket: FakeSocket | null;
  private readonly code: number | undefined;
  constructor(body?: BodyInit | null, init: ResponseInit & { webSocket?: FakeSocket } = {}) {
    // Node refuses to construct a 101.
    super(body, init.status === 101 ? { ...init, status: 200 } : init);
    this.webSocket = init.webSocket ?? null;
    this.code = init.status;
  }
  override get status(): number { return this.code === 101 ? 101 : super.status; }
}

Object.assign(globalThis, {
  Response: UpgradeResponse,
  WebSocketPair: class {
    0 = new FakeSocket();
    1 = new FakeSocket();
    constructor() {
      this[0].peer = this[1];
      this[1].peer = this[0];
    }
  },
  WebSocketRequestResponsePair: class {},
});

/** A namespace of rooms, plus the state behind each one so tests can look inside. */
export function fakeRooms(Room: new (ctx: any, env: any) => any) {
  const live = new Map<string, { ctx: FakeState; room: any }>();
  const boot = (name: string, ctx: FakeState) => {
    const room = new Room(ctx, {});
    // Like the real runtime, hold events back until the constructor's loading is done.
    ctx.room = {
      webSocketMessage: async (ws, m) => (await ctx.ready, room.webSocketMessage(ws, m)),
      webSocketClose: async (ws) => (await ctx.ready, room.webSocketClose(ws)),
    };
    for (const s of ctx.sockets) s.room = ctx.room;
    live.set(name, { ctx, room });
    return live.get(name)!;
  };
  const at = (name: string) => live.get(name) ?? boot(name, new FakeState());
  return {
    live,
    /** Forget everything in memory, as hibernation does. Sockets and storage survive. */
    hibernate: (name: string) => boot(name, at(name).ctx),
    getByName(name: string) {
      const call = (method: string) => async (...args: unknown[]) => {
        const { ctx, room } = at(name);
        await ctx.ready;
        return room[method](...args);
      };
      return { create: call("create"), info: call("info"), join: call("join"), fetch: call("fetch"), alarm: call("alarm") };
    },
  };
}

/** Counts calls for each key and never resets. */
export function fakeLimit(limit: number) {
  const seen = new Map<string, number>();
  return {
    async limit({ key }: { key: string }) {
      seen.set(key, (seen.get(key) ?? 0) + 1);
      return { success: seen.get(key)! <= limit };
    },
  };
}
