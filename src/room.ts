import { DurableObject } from "cloudflare:workers";
import { type AnyGame, GAMES } from "./games.ts";
import {
  type Command, type GameId, type GameStep, MAX_MESSAGE, MAX_SEATS, type Options, parseMessage,
  type RoomView, type ServerMessage,
} from "./protocol.ts";
import { hashToken, newToken, readToken } from "./security.ts";

interface Seat {
  id: string;
  name: string;
  bot: boolean;
  /** SHA-256 of the player's token. Computer players have none. */
  hash?: string;
}

interface State extends Options {
  v: 1;
  code: string;
  kind: GameId;
  seats: Seat[];
  /** Seat order never changes while a game exists, so seat index = player index. */
  game: AnyGame | null;
  /** The turn being timed, and whether its player is connected. Null while the room is empty. */
  clock: { tick: number; start: number; end: number; here: boolean } | null;
  touched: number;
}

export type Entry = { ok: true; token: string } | { ok: false; why: "missing" | "full" | "started" };
export interface RoomInfo {
  kind: GameId;
  you: boolean;
  playing: boolean;
  open: boolean;
  names: string[];
}

const SECOND = 1000;
/** A room nobody has touched for this long is deleted. */
export const ROOM_TTL = 24 * 60 * 60 * SECOND;
export const TURN_ONLINE = 90 * SECOND;
export const TURN_OFFLINE = 30 * SECOND;
/** Reconnecting can extend a turn, but never past this. */
const TURN_LIMIT = 180 * SECOND;
const MIN_SEATS = 2;
const SOCKETS_PER_SEAT = 3;
/** Each connection may burst this many messages, then this many a second. */
const BURST = 20;
const REFILL = 5;
const BOT_NAMES = ["Ruby", "Otis", "Mabel", "Hugo"];
const OPEN = 1;

/** WebSocket close codes the browser understands. */
export const CLOSE = { removed: 4001, gone: 4004, replaced: 4009, abuse: 1008 } as const;

/**
 * One game room. A Durable Object handles one event at a time, so moves can't race, and it
 * is the only place that ever holds the shuffled deck.
 */
export class Room extends DurableObject<Env> {
  private s: State | null = null;
  private readonly budgets = new WeakMap<WebSocket, { n: number; at: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<State>("room");
      // Rooms saved before there was a choice of games are all Square Nine.
      this.s = saved ? { ...saved, kind: saved.kind ?? "square-nine", wild: saved.wild ?? "J" } : null;
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // ---- Called by the Worker ----

  /** Returns null if the code is taken. */
  async create(code: string, kind: GameId, name: string): Promise<string | null> {
    const token = newToken();
    const hash = await hashToken(token);
    if (this.s) return null;
    this.s = {
      v: 1, code, kind, skill: "sharp", wild: "J", game: null, clock: null, touched: Date.now(),
      seats: [{ id: crypto.randomUUID(), name, bot: false, hash }],
    };
    await this.save();
    return token;
  }

  async info(token: string | null): Promise<RoomInfo | null> {
    const s = this.s;
    if (!s) return null;
    return {
      kind: s.kind,
      you: (await this.seatFor(token)) !== null,
      playing: s.game !== null,
      open: s.game === null && s.seats.length < MAX_SEATS,
      names: s.seats.map((x) => x.name),
    };
  }

  async join(name: string): Promise<Entry> {
    const token = newToken();
    const hash = await hashToken(token);
    const s = this.s;
    if (!s) return { ok: false, why: "missing" };
    if (s.game) return { ok: false, why: "started" };
    if (s.seats.length >= MAX_SEATS) return { ok: false, why: "full" };
    s.seats.push({ id: crypto.randomUUID(), name: this.freeName(name), bot: false, hash });
    await this.save();
    this.syncAll();
    return { ok: true, token };
  }

  /** WebSocket upgrade. The Worker has already checked the origin. */
  override async fetch(request: Request): Promise<Response> {
    const s = this.s;
    if (!s) return new Response(null, { status: 404 });
    const seat = await this.seatFor(readToken(request, s.code));
    if (!seat) return new Response(null, { status: 401 });

    const mine = this.open(seat.id);
    for (const old of mine.slice(0, Math.max(0, mine.length - SOCKETS_PER_SEAT + 1))) {
      old.close(CLOSE.replaced, "Opened somewhere else");
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [seat.id]);
    server.serializeAttachment({ seat: seat.id });
    this.windClock();
    await this.save();
    // The newcomer gets everything. Others only hear who's here, so their animations play on.
    this.tell([server], true);
    this.tell(this.open().filter((ws) => ws !== server), false);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---- WebSocket events ----

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (!this.spend(ws) || typeof raw !== "string" || raw.length > MAX_MESSAGE) {
      ws.close(CLOSE.abuse, "Too many or too large messages");
      return;
    }
    const s = this.s;
    const at = s ? s.seats.findIndex((x) => x.id === seatId(ws)) : -1;
    if (!s || at < 0) {
      ws.close(CLOSE.removed, "Not in this room");
      return;
    }
    const m = parseMessage(raw);
    if (!m) return this.refuse(ws, "That message wasn't understood.");

    switch (m.t) {
      case "flip":
      case "take":
      case "back":
      case "swap":
      case "refuse":
      case "place":
      case "again": {
        const steps = s.game && GAMES[s.kind].act(s.game, at, m);
        if (!steps) return this.refuse(ws, "You can't do that right now.");
        return this.played(steps);
      }
      default:
        if (!(await this.command(s, at, m))) this.refuse(ws, "You can't do that right now.");
    }
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.departed(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.departed(ws);
  }

  // ---- Alarm: turn timer and clean-up. May fire twice or late, so it only trusts the clock. ----

  override async alarm(): Promise<void> {
    const s = this.s;
    if (!s) return;
    const now = Date.now();
    if (now >= s.touched + ROOM_TTL) return this.destroy();
    if (s.game && s.clock && now >= s.clock.end && this.anyoneHere()) {
      return this.played(GAMES[s.kind].timeout(s.game), false);
    }
    this.windClock();
    await this.save(false);
  }

  // ---- Room commands ----

  private async command(s: State, at: number, m: Command): Promise<boolean> {
    if (m.t === "leave") {
      await this.leave(s, at);
      return true;
    }
    if (at !== this.host(s)) return false;

    if (m.t === "lobby") {
      if (s.game?.phase !== "over") return false;
      s.game = null;
      s.clock = null;
    } else {
      if (s.game) return false;
      switch (m.t) {
        case "addBot":
          if (s.seats.length >= MAX_SEATS) return false;
          s.seats.push({ id: crypto.randomUUID(), name: this.botName(s), bot: true });
          break;
        case "remove": {
          const gone = s.seats[m.seat];
          if (!gone || m.seat === at) return false;
          s.seats.splice(m.seat, 1);
          this.dismiss(gone.id);
          break;
        }
        case "skill":
          s.skill = m.skill;
          break;
        case "wild":
          s.wild = m.wild;
          break;
        case "start":
          if (s.seats.length < MIN_SEATS) return false;
          s.game = GAMES[s.kind].start(s.seats, s);
          GAMES[s.kind].runBots(s.game);
          this.windClock();
          break;
      }
    }
    await this.save();
    this.syncAll();
    return true;
  }

  /** In the lobby the seat goes. Mid-game a computer player takes it over. */
  private async leave(s: State, at: number): Promise<void> {
    const seat = s.seats[at]!;
    const id = seat.id;
    if (s.game) {
      seat.id = crypto.randomUUID();
      seat.bot = true;
      delete seat.hash;
      s.game.players[at]!.bot = true;
    } else s.seats.splice(at, 1);
    this.dismiss(id);
    if (!s.seats.some((x) => !x.bot)) return this.destroy();

    const steps = s.game ? GAMES[s.kind].runBots(s.game) : [];
    this.windClock();
    await this.save();
    if (steps.length) this.broadcast({ t: "steps", steps, left: this.left() });
    this.tell(this.open(), steps.length === 0);
  }

  // ---- Plumbing ----

  private async played(steps: GameStep[], byPerson = true): Promise<void> {
    this.windClock();
    await this.save(byPerson);
    this.broadcast({ t: "steps", steps, left: this.left() });
  }

  private async departed(ws: WebSocket): Promise<void> {
    if (!this.s) return;
    this.windClock(ws);
    await this.save(false);
    this.tell(this.open(undefined, ws), false, ws);
  }

  /** Decide how long the current turn has left. Someone who is away gets less time. */
  private windClock(leaving?: WebSocket): void {
    const s = this.s;
    if (!s) return;
    const g = s.game;
    if (!g || g.phase === "over" || !this.anyoneHere(leaving)) {
      s.clock = null;
      return;
    }
    const now = Date.now();
    const here = this.open(s.seats[g.turn]!.id, leaving).length > 0;
    const allowed = now + (here ? TURN_ONLINE : TURN_OFFLINE);
    if (s.clock?.tick !== g.tick) {
      s.clock = { tick: g.tick, start: now, end: allowed, here };
      return;
    }
    // Same turn: only a change in who's connected moves the deadline.
    if (here === s.clock.here) return;
    s.clock.here = here;
    s.clock.end = Math.min(allowed, s.clock.start + TURN_LIMIT);
  }

  private left(): number | null {
    return this.s?.clock ? Math.max(0, this.s.clock.end - Date.now()) : null;
  }

  private async save(touch = true): Promise<void> {
    const s = this.s;
    if (!s) return;
    if (touch) s.touched = Date.now();
    // Issued together, so nothing can run between them.
    await Promise.all([
      this.ctx.storage.put("room", s),
      this.ctx.storage.setAlarm(Math.min(s.touched + ROOM_TTL, s.clock?.end ?? Infinity)),
    ]);
  }

  private async destroy(): Promise<void> {
    this.s = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(CLOSE.gone, "Room closed");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  private async seatFor(token: string | null): Promise<Seat | null> {
    if (!token) return null;
    // Tokens are 256 random bits and compared as hashes, so timing reveals nothing useful.
    const hash = await hashToken(token);
    return this.s?.seats.find((x) => x.hash === hash) ?? null;
  }

  private open(tag?: string, except?: WebSocket): WebSocket[] {
    return this.ctx.getWebSockets(tag).filter((ws) => ws !== except && ws.readyState === OPEN);
  }

  private anyoneHere(except?: WebSocket): boolean {
    return this.open(undefined, except).length > 0;
  }

  /** The first person still connected, so a game is never stuck behind an absent host. */
  private host(s: State, except?: WebSocket): number {
    const online = s.seats.findIndex((x) => !x.bot && this.open(x.id, except).length > 0);
    return online >= 0 ? online : s.seats.findIndex((x) => !x.bot);
  }

  private freeName(name: string): string {
    const used = new Set(this.s?.seats.map((x) => x.name.toLowerCase()));
    let n = name;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${name} ${i}`;
    return n;
  }

  private botName(s: State): string {
    const used = new Set(s.seats.map((x) => x.name.toLowerCase()));
    return BOT_NAMES.find((n) => !used.has(n.toLowerCase())) ?? this.freeName("Computer");
  }

  private roomView(s: State, except?: WebSocket): RoomView {
    return {
      code: s.code,
      kind: s.kind,
      playing: s.game !== null,
      skill: s.skill,
      wild: s.wild,
      host: this.host(s, except),
      seats: s.seats.map((x) => ({ name: x.name, bot: x.bot, online: x.bot || this.open(x.id, except).length > 0 })),
    };
  }

  private syncAll(): void {
    this.tell(this.open(), true);
  }

  /** Send the room to some sockets, with or without a fresh copy of the game. */
  private tell(to: WebSocket[], withGame: boolean, leaving?: WebSocket): void {
    const s = this.s;
    if (!s) return;
    const room = this.roomView(s, leaving);
    const left = this.left();
    for (const ws of to) {
      const you = s.seats.findIndex((x) => x.id === seatId(ws));
      send(ws, withGame ? { t: "sync", you, room, game: s.game && GAMES[s.kind].view(s.game), left } : { t: "room", you, room, left });
    }
  }

  private broadcast(m: ServerMessage): void {
    for (const ws of this.open()) send(ws, m);
  }

  private refuse(ws: WebSocket, why: string): void {
    send(ws, { t: "no", why });
  }

  private dismiss(id: string): void {
    for (const ws of this.open(id)) ws.close(CLOSE.removed, "You left the room");
  }

  /** Token bucket. It lives in memory: a room busy enough to need it doesn't hibernate. */
  private spend(ws: WebSocket): boolean {
    const now = Date.now();
    const b = this.budgets.get(ws) ?? { n: BURST, at: now };
    b.n = Math.min(BURST, b.n + ((now - b.at) / SECOND) * REFILL) - 1;
    b.at = now;
    this.budgets.set(ws, b);
    return b.n >= 0;
  }
}

function seatId(ws: WebSocket): string | null {
  const a = ws.deserializeAttachment() as { seat?: string } | null;
  return a?.seat ?? null;
}

function send(ws: WebSocket, m: ServerMessage): void {
  try {
    ws.send(JSON.stringify(m));
  } catch {
    // The socket closed first. Its close event tidies up.
  }
}
